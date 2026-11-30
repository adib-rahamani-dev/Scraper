using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Launcher : ApplicationContext {
  const string MutexName = "Local\\LeadRadarDesktop";
  const string ShowEventName = "Local\\LeadRadarDesktopShow";

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetDllDirectory(string lpPathName);

  [DllImport("dwmapi.dll")]
  static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

  [DllImport("user32.dll")]
  static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  readonly string root = AppDomain.CurrentDomain.BaseDirectory;
  readonly List<Process> children = new List<Process>();
  readonly List<int> ownedPorts = new List<int>();
  readonly string controlToken = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
  readonly object childLock = new object();

  NotifyIcon tray;
  Mutex mutex;
  EventWaitHandle showEvent;
  bool stopping;
  bool diagnostic;
  bool isolatedUpdateTest;
  bool existingInstanceMode;
  string app, data;
  string mainUrl = "http://127.0.0.1:4300/";
  int mainPort = 4300, companionPort = 4311;
  string runtimeId;
  System.Windows.Forms.Timer signalTimer;
  string updateSignal;
  string focusSignal;
  Control dispatcher;
  Form desktopForm;
  WebView2 webView;
  Panel splashPanel;
  Label splashStatus;
  Icon appIcon;
  bool trayTipShown;

  [STAThread]
  static void Main(string[] args) {
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    Application.Run(new Launcher(args));
  }

  Launcher(string[] args) {
    diagnostic = Array.IndexOf(args, "--self-test") >= 0;
    isolatedUpdateTest = Environment.GetEnvironmentVariable("LEAD_RADAR_ISOLATED_UPDATE_TEST") == "1" && File.Exists(Path.Combine(root, ".update-test-root"));
    if (diagnostic || isolatedUpdateTest) {
      mainPort = 44300;
      companionPort = 44311;
      mainUrl = "http://127.0.0.1:44300/";
    }

    bool created;
    mutex = new Mutex(true, (diagnostic || isolatedUpdateTest) ? MutexName + "Test" : MutexName, out created);
    if (!created) {
      if (!diagnostic) {
        try {
          using (var existingShow = EventWaitHandle.OpenExisting(ShowEventName)) {
            existingShow.Set();
          }
        } catch {
          OpenInChrome(mainUrl, true);
        }
      }
      mutex.Dispose();
      Environment.Exit(0);
      return;
    }

    try {
      string selected = File.ReadAllText(Path.Combine(root, "current-app.txt")).Trim();
      app = Path.GetFullPath(Path.Combine(root, "apps", selected));
      if (!app.StartsWith(Path.GetFullPath(Path.Combine(root, "apps")) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) {
        throw new Exception("Invalid installed application path.");
      }

      runtimeId = File.ReadAllText(Path.Combine(app, "runtime-id.txt")).Trim();
      data = (diagnostic || isolatedUpdateTest)
        ? Path.Combine(root, isolatedUpdateTest ? "data" : "self-test-data")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LeadRadar", "data");
      Directory.CreateDirectory(data);

      try { SetDllDirectory(app); } catch { }
      AppDomain.CurrentDomain.AssemblyResolve += (s, ev) => {
        string simpleName = new AssemblyName(ev.Name).Name;
        string candidate = Path.Combine(app, simpleName + ".dll");
        return File.Exists(candidate) ? Assembly.LoadFrom(candidate) : null;
      };

      appIcon = CreateRadarIcon();

      if (!diagnostic && !isolatedUpdateTest) {
        showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
        ThreadPool.RegisterWaitForSingleObject(showEvent, (state, timedOut) => {
          if (!stopping) InvokeUI(() => ShowDesktopWindow());
        }, null, -1, false);
      }

      tray = new NotifyIcon {
        Icon = appIcon,
        Text = "Lead Radar · میزکار دسکتاپ",
        Visible = !diagnostic && !isolatedUpdateTest
      };
      var menu = new ContextMenuStrip();
      var openAppItem = new ToolStripMenuItem("نمایش پنجرهٔ اپ رادار", null, (s, e) => OpenPanel()) { Font = new Font("Tahoma", 9, FontStyle.Bold) };
      menu.Items.Add(openAppItem);
      menu.Items.Add("بازکردن در مرورگر Chrome", null, (s, e) => OpenInChrome(mainUrl, false));
      menu.Items.Add("پوشهٔ اطلاعات", null, (s, e) => OpenFolder(data));
      menu.Items.Add("افزونه و راهنمای نصب", null, (s, e) => OpenFolder(Directory.Exists(Path.Combine(root, "extension")) ? Path.Combine(root, "extension") : Path.Combine(app, "extension")));
      menu.Items.Add(new ToolStripSeparator());
      menu.Items.Add("خروج و توقف سرویس‌ها", null, (s, e) => ExitThread());
      tray.ContextMenuStrip = menu;
      tray.DoubleClick += (s, e) => OpenPanel();

      dispatcher = new Control();
      var dispatcherHandle = dispatcher.Handle;

      if (!diagnostic && !isolatedUpdateTest) {
        CreateDesktopShell();
      }

      Task.Run(() => Boot());
    } catch (Exception error) {
      Fail(error.Message);
    }
  }

  void InvokeUI(Action action) {
    try {
      if (dispatcher != null && !dispatcher.IsDisposed && dispatcher.IsHandleCreated) {
        dispatcher.BeginInvoke(action);
      }
    } catch { }
  }

  static Icon CreateRadarIcon() {
    using (var bmp = new Bitmap(64, 64))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.Clear(Color.Transparent);
      using (var bgBrush = new LinearGradientBrush(new Rectangle(0, 0, 64, 64), Color.FromArgb(129, 140, 248), Color.FromArgb(79, 70, 229), 45f))
      using (var path = new GraphicsPath()) {
        int r = 16;
        path.AddArc(2, 2, r, r, 180, 90);
        path.AddArc(62 - r, 2, r, r, 270, 90);
        path.AddArc(62 - r, 62 - r, r, r, 0, 90);
        path.AddArc(2, 62 - r, r, r, 90, 90);
        path.CloseFigure();
        g.FillPath(bgBrush, path);
      }
      using (var ringPen = new Pen(Color.FromArgb(220, 255, 255, 255), 3f)) {
        g.DrawEllipse(ringPen, 13, 13, 38, 38);
      }
      using (var innerPen = new Pen(Color.FromArgb(170, 255, 255, 255), 2.5f)) {
        g.DrawEllipse(innerPen, 22, 22, 20, 20);
      }
      using (var sweepPen = new Pen(Color.White, 3.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round }) {
        g.DrawLine(sweepPen, 32, 32, 46, 18);
      }
      using (var dotBrush = new SolidBrush(Color.FromArgb(52, 211, 153))) {
        g.FillEllipse(dotBrush, 28, 28, 8, 8);
      }
      return Icon.FromHandle(bmp.GetHicon());
    }
  }

  static void ApplyDarkTitleBar(IntPtr handle) {
    try {
      int useDark = 1;
      if (DwmSetWindowAttribute(handle, 20, ref useDark, sizeof(int)) != 0) {
        DwmSetWindowAttribute(handle, 19, ref useDark, sizeof(int));
      }
    } catch { }
  }

  void CreateDesktopShell() {
    var area = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1440, 900);
    int w = Math.Min(1380, Math.Max(980, area.Width - 80));
    int h = Math.Min(880, Math.Max(660, area.Height - 60));

    desktopForm = new Form {
      Text = "رادار لید · میزکار دسکتاپ",
      Icon = appIcon,
      Width = w,
      Height = h,
      MinimumSize = new Size(920, 620),
      StartPosition = FormStartPosition.CenterScreen,
      BackColor = Color.FromArgb(9, 13, 22),
      ForeColor = Color.FromArgb(248, 250, 252),
      Font = new Font("Tahoma", 9.5f),
    };
    desktopForm.HandleCreated += (s, e) => ApplyDarkTitleBar(desktopForm.Handle);
    desktopForm.FormClosing += (s, e) => {
      if (!stopping && e.CloseReason == CloseReason.UserClosing) {
        e.Cancel = true;
        desktopForm.Hide();
        if (!trayTipShown && tray != null) {
          trayTipShown = true;
          tray.ShowBalloonTip(2500, "رادار در پس‌زمینه فعال است", "پنجره بسته شد اما سرویس و پل مرورگر همچنان متصل هستند. برای خروج کامل از آیکون کنار ساعت استفاده کن.", ToolTipIcon.Info);
        }
      }
    };

    splashPanel = new Panel {
      Dock = DockStyle.Fill,
      BackColor = Color.FromArgb(9, 13, 22),
    };
    var titleLbl = new Label {
      Text = "رادار لید · فضای کار ویندوز",
      ForeColor = Color.FromArgb(248, 250, 252),
      Font = new Font("Tahoma", 16f, FontStyle.Bold),
      AutoSize = false,
      TextAlign = ContentAlignment.MiddleCenter,
      Height = 40,
      Width = 420,
    };
    splashStatus = new Label {
      Text = "در حال راه‌اندازی سرویس محلی و موتور نمایش…",
      ForeColor = Color.FromArgb(148, 163, 184),
      Font = new Font("Tahoma", 10f),
      AutoSize = false,
      TextAlign = ContentAlignment.MiddleCenter,
      Height = 32,
      Width = 420,
    };
    splashPanel.Controls.Add(titleLbl);
    splashPanel.Controls.Add(splashStatus);
    splashPanel.Resize += (s, e) => {
      titleLbl.Location = new Point((splashPanel.Width - titleLbl.Width) / 2, (splashPanel.Height / 2) - 42);
      splashStatus.Location = new Point((splashPanel.Width - splashStatus.Width) / 2, (splashPanel.Height / 2) + 4);
    };

    desktopForm.Controls.Add(splashPanel);
    desktopForm.Show();
  }

  async Task InitWebViewAsync() {
    try {
      string userDataFolder = Path.Combine(data, "webview2-data");
      Directory.CreateDirectory(userDataFolder);
      var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
      webView = new WebView2 {
        Dock = DockStyle.Fill,
        DefaultBackgroundColor = Color.FromArgb(9, 13, 22),
      };
      desktopForm.Controls.Add(webView);
      await webView.EnsureCoreWebView2Async(env);

      var core = webView.CoreWebView2;
      core.Settings.IsStatusBarEnabled = false;
      core.Settings.AreDefaultContextMenusEnabled = true;
      core.Settings.AreDevToolsEnabled = true;
      core.Settings.IsBuiltInErrorPageEnabled = true;

      await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__LEAD_RADAR_DESKTOP__ = true;");

      core.NewWindowRequested += (s, e) => {
        try {
          var target = new Uri(e.Uri);
          if (target.Host == "127.0.0.1" || target.Host == "localhost") {
            return;
          }
          e.Handled = true;
          OpenInChrome(e.Uri, false);
        } catch {
          e.Handled = true;
        }
      };

      core.NavigationCompleted += (s, e) => {
        if (splashPanel != null) {
          splashPanel.Visible = false;
        }
      };

      core.Navigate(mainUrl);
    } catch {
      if (splashStatus != null) {
        splashStatus.Text = "نمایشگر WebView2 در دسترس نبود؛ پنل در پنجرهٔ اختصاصی Chrome باز شد.";
      }
      OpenInChrome(mainUrl, true);
    }
  }

  void ShowDesktopWindow() {
    if (desktopForm == null || desktopForm.IsDisposed) {
      OpenInChrome(mainUrl, true);
      return;
    }
    if (!desktopForm.Visible) desktopForm.Show();
    if (desktopForm.WindowState == FormWindowState.Minimized) {
      ShowWindow(desktopForm.Handle, 9);
    }
    desktopForm.Activate();
    SetForegroundWindow(desktopForm.Handle);
  }

  async Task Boot() {
    try {
      if (!diagnostic) {
        string health = Health(mainPort, "/api/health");
        string config = Health(mainPort, "/api/runtime");
        if (health != null && health.Contains("\"service\":\"lead-radar\"") && config != null && config.Contains("\"local\":true") && config.Contains("\"cloud\":false")) {
          existingInstanceMode = true;
          InvokeUI(() => {
            tray.ContextMenuStrip.Items[tray.ContextMenuStrip.Items.Count - 1].Text = "خروج (سرویس موجود حفظ می‌شود)";
            if (desktopForm != null) {
              Task t = InitWebViewAsync();
            }
            tray.ShowBalloonTip(2500, "رادار آماده است", "سرویس محلی از قبل روشن بود و به پنجرهٔ اپ متصل شد.", ToolTipIcon.Info);
          });
          return;
        }
      }

      updateSignal = Path.Combine(root, "update-ready-" + controlToken + ".signal");
      focusSignal = Path.Combine(root, "focus-" + controlToken + ".signal");
      StartService(mainPort, "/api/health", "server/src/server/index.js", false);
      StartService(companionPort, "/api/health", "server/src/companion/server.js", true);
      await WaitReady(mainPort);
      await WaitReady(companionPort);

      if (!diagnostic) {
        File.WriteAllText(Path.Combine(root, "desktop-control.json"), new JavaScriptSerializer().Serialize(new {
          pid = Process.GetCurrentProcess().Id,
          token = controlToken,
          runtimeId = runtimeId
        }));
        dispatcher.Invoke(new Action(() => {
          signalTimer = new System.Windows.Forms.Timer { Interval = 300 };
          signalTimer.Tick += (s, e) => {
            try {
              if (File.Exists(updateSignal) && File.ReadAllText(updateSignal) == controlToken) {
                signalTimer.Stop();
                File.Delete(updateSignal);
                ExitThread();
                return;
              }
              if (File.Exists(focusSignal) && File.ReadAllText(focusSignal) == controlToken) {
                File.Delete(focusSignal);
                ShowDesktopWindow();
              }
            } catch { }
          };
          signalTimer.Start();
        }));
      }

      if (diagnostic) {
        string proxy = Health(mainPort, "/api/companion/state");
        string config = Health(mainPort, "/api/runtime");
        string html = Health(mainPort, "/");
        if (proxy == null || !proxy.Contains("\"runtimeId\":\"" + runtimeId + "\"")) throw new Exception("Companion proxy not isolated");
        if (config == null || !config.Contains("\"cloud\":false") || html == null || !html.Contains("<html")) throw new Exception("Local panel not served");
        string report = Health(mainPort, "/api/dashboard");
        if (report == null || !report.Contains("\"insights\"") || !report.Contains("\"Asia/Tehran\"") || !report.Contains("\"recentDays\"")) throw new Exception("Dashboard report unavailable in packaged runtime");
        File.WriteAllText(Path.Combine(root, "self-test-result.txt"), "PASS: embedded Node served UI, local API, Tehran dashboard reports and isolated companion proxy; no browser opened.");
        Application.Exit();
        return;
      }

      if (stopping || isolatedUpdateTest) return;
      InvokeUI(() => { Task t = InitWebViewAsync(); });
    } catch (Exception error) {
      if (diagnostic) {
        File.WriteAllText(Path.Combine(root, "self-test-result.txt"), "FAIL: " + error.Message);
        Application.Exit();
      } else {
        Fail(error.Message);
      }
    }
  }

  string Health(int port, string path) {
    try {
      var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
      request.Timeout = 1200;
      request.ReadWriteTimeout = 1200;
      request.Proxy = null;
      using (var response = request.GetResponse())
      using (var reader = new StreamReader(response.GetResponseStream())) {
        return reader.ReadToEnd();
      }
    } catch {
      return null;
    }
  }

  static string ChromePath() {
    string chrome = null;
    using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")) {
      if (key != null) chrome = key.GetValue("") as string;
    }
    if (chrome == null) {
      using (var key = Registry.LocalMachine.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")) {
        if (key != null) chrome = key.GetValue("") as string;
      }
    }
    if (chrome != null && File.Exists(chrome)) return chrome;
    foreach (var folder in new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData }) {
      string candidate = Path.Combine(Environment.GetFolderPath(folder), "Google", "Chrome", "Application", "chrome.exe");
      if (File.Exists(candidate)) return candidate;
    }
    return null;
  }

  void StartService(int port, string path, string entry, bool companion) {
    string current = Health(port, path);
    if (current != null) {
      if (current.Contains("\"runtimeId\":\"" + runtimeId + "\"")) return;
      throw new Exception("پورت " + port + " توسط برنامهٔ دیگری یا نسخهٔ توسعه اشغال شده است. نسخهٔ قبلی رادار را ببند و دوباره اجرا کن.");
    }
    lock (childLock) {
      if (stopping) throw new Exception("Application is stopping.");
      var info = new ProcessStartInfo(Path.Combine(app, "runtime", "node.exe"), "\"" + Path.Combine(app, entry) + "\"") {
        WorkingDirectory = app,
        UseShellExecute = false,
        CreateNoWindow = true,
        RedirectStandardOutput = true,
        RedirectStandardError = true
      };
      info.EnvironmentVariables["PORT"] = mainPort.ToString();
      info.EnvironmentVariables["COMPANION_PORT"] = companionPort.ToString();
      info.EnvironmentVariables["COMPANION_URL"] = "http://127.0.0.1:" + companionPort;
      info.EnvironmentVariables["DATABASE_PATH"] = Path.Combine(data, "lead-radar.db");
      info.EnvironmentVariables["COMPANION_DATABASE_PATH"] = Path.Combine(data, "companion.db");
      info.EnvironmentVariables["BROWSER_PROFILE_PATH"] = Path.Combine(data, "browser-profiles");
      info.EnvironmentVariables["LEAD_RADAR_RUNTIME_ID"] = runtimeId;
      info.EnvironmentVariables["VERCEL"] = "";
      info.EnvironmentVariables["LEAD_RADAR_CONTROL_TOKEN"] = controlToken;
      info.EnvironmentVariables["LEAD_RADAR_UPDATE_SIGNAL"] = diagnostic ? "" : updateSignal;
      info.EnvironmentVariables["LEAD_RADAR_FOCUS_SIGNAL"] = diagnostic ? "" : (focusSignal ?? "");
      string chrome = ChromePath();
      if (!string.IsNullOrEmpty(chrome)) info.EnvironmentVariables["LEAD_RADAR_CHROME_PATH"] = chrome;
      info.EnvironmentVariables.Remove("APP_PASSWORD_SHA256");
      info.EnvironmentVariables.Remove("APP_SESSION_SECRET");
      info.EnvironmentVariables.Remove("BLOB_READ_WRITE_TOKEN");

      var process = new Process { StartInfo = info };
      string log = Path.Combine(data, companion ? "companion.log" : "panel.log");
      process.OutputDataReceived += (s, e) => Log(log, e.Data);
      process.ErrorDataReceived += (s, e) => Log(log, e.Data);
      process.Start();
      children.Add(process);
      ownedPorts.Add(port);
      process.BeginOutputReadLine();
      process.BeginErrorReadLine();
    }
  }

  static readonly object logLock = new object();
  static void Log(string path, string value) {
    if (value == null) return;
    lock (logLock) {
      try {
        if (File.Exists(path) && new FileInfo(path).Length > 2000000) File.WriteAllText(path, "");
        File.AppendAllText(path, DateTime.Now.ToString("s") + " " + value + Environment.NewLine);
      } catch { }
    }
  }

  async Task WaitReady(int port) {
    for (int i = 0; i < 50; i++) {
      if (stopping) throw new Exception("Stopping.");
      string value = Health(port, "/api/health");
      if (value != null && value.Contains("\"runtimeId\":\"" + runtimeId + "\"")) return;
      await Task.Delay(300);
    }
    throw new Exception("سرویس محلی آماده نشد. گزارش خطا در پوشهٔ داده‌ها ذخیره شده است.");
  }

  void OpenPanel() {
    if (desktopForm != null && !desktopForm.IsDisposed) {
      ShowDesktopWindow();
      return;
    }
    OpenInChrome(mainUrl, true);
  }

  static void OpenInChrome(string url, bool appMode) {
    try {
      string chrome = ChromePath();
      if (chrome != null) {
        string args = appMode ? ("--app=\"" + url + "\"") : ("\"" + url + "\"");
        Process.Start(new ProcessStartInfo(chrome, args) { UseShellExecute = true });
      } else {
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
      }
    } catch (Exception e) {
      MessageBox.Show("پنل آماده است: " + url + "\n" + e.Message, "رادار", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
  }

  static void OpenFolder(string path) {
    try { Process.Start(new ProcessStartInfo("explorer.exe", "\"" + path + "\"") { UseShellExecute = true }); } catch { }
  }

  void Fail(string message) {
    if (stopping) return;
    if (isolatedUpdateTest) {
      File.WriteAllText(Path.Combine(root, "launcher-error.txt"), message);
      Application.Exit();
      return;
    }
    MessageBox.Show(message, "رادار · خطای اجرا", MessageBoxButtons.OK, MessageBoxIcon.Error);
    Application.Exit();
  }

  void RequestShutdown(int port) {
    try {
      var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/desktop/shutdown");
      request.Method = "POST";
      request.Proxy = null;
      request.Timeout = 2500;
      request.Headers.Add("x-desktop-token", controlToken);
      request.ContentLength = 0;
      using (var response = request.GetResponse()) { }
    } catch { }
  }

  protected override void ExitThreadCore() {
    stopping = true;
    if (signalTimer != null) signalTimer.Dispose();
    if (webView != null) {
      try { webView.Dispose(); } catch { }
      webView = null;
    }
    if (desktopForm != null && !desktopForm.IsDisposed) {
      try { desktopForm.Close(); desktopForm.Dispose(); } catch { }
    }
    lock (childLock) {
      foreach (int port in ownedPorts) RequestShutdown(port);
      foreach (var process in children) {
        try { if (!process.HasExited && !process.WaitForExit(3000)) process.Kill(); } catch { }
        process.Dispose();
      }
      children.Clear();
    }
    if (tray != null) { tray.Visible = false; tray.Dispose(); }
    if (showEvent != null) { showEvent.Dispose(); }
    if (mutex != null) { try { mutex.ReleaseMutex(); } catch { } mutex.Dispose(); }
    base.ExitThreadCore();
  }
}
