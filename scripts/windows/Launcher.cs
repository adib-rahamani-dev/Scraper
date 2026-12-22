using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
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
  const string AppLicenseSalt = "LeadRadar::Commercial::HWID::KeyWrap::v1";
  const string ClockHmacSalt = "LeadRadar::ClockAnchor::v1";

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
  bool stubMode;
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
  Panel activationPanel;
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

    if (Debugger.IsAttached && !diagnostic && !isolatedUpdateTest) {
      MessageBox.Show("اجرای برنامه در حالت دیباگر مجاز نیست.", "رادار · امنیت لایسنس", MessageBoxButtons.OK, MessageBoxIcon.Warning);
      Environment.Exit(1);
      return;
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
      string selected = File.Exists(Path.Combine(root, "current-app.txt"))
        ? File.ReadAllText(Path.Combine(root, "current-app.txt")).Trim()
        : "STUB";
      stubMode = (selected == "STUB");
      if (stubMode) {
        app = Path.GetFullPath(root);
        runtimeId = "stub";
      } else {
        app = Path.GetFullPath(Path.Combine(root, "apps", selected));
        if (!app.StartsWith(Path.GetFullPath(Path.Combine(root, "apps")) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) {
          throw new Exception("Invalid installed application path.");
        }
        runtimeId = File.ReadAllText(Path.Combine(app, "runtime-id.txt")).Trim();
      }

      data = (diagnostic || isolatedUpdateTest)
        ? Path.Combine(root, isolatedUpdateTest ? "data" : "self-test-data")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LeadRadar", "data");
      Directory.CreateDirectory(data);

      try { SetDllDirectory(app); } catch { }
      AppDomain.CurrentDomain.AssemblyResolve += (s, ev) => {
        string simpleName = new AssemblyName(ev.Name).Name;
        string candidate = Path.Combine(app, simpleName + ".dll");
        if (!File.Exists(candidate)) candidate = Path.Combine(root, simpleName + ".dll");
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
        string licErr;
        if (stubMode || !ValidateStoredLicense(out licErr)) {
          string msg = stubMode ? "برای دریافت و فعال‌سازی نسخهٔ اصلی، کد لایسنس خود را وارد کنید." : null;
          ShowActivationGate(msg);
          return;
        }
      }

      Task.Run(() => Boot());
    } catch (Exception error) {
      Fail(error.Message);
    }
  }

  static string ReadReg64(string subKey, string valueName) {
    try {
      using (var hklm = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
      using (var key = hklm.OpenSubKey(subKey)) {
        if (key == null) return "";
        object val = key.GetValue(valueName);
        return val == null ? "" : val.ToString().Trim();
      }
    } catch {
      return "";
    }
  }

  static string Sha256Hex(string input) {
    using (var sha = SHA256.Create()) {
      byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(input));
      var sb = new StringBuilder(hash.Length * 2);
      for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
      return sb.ToString();
    }
  }

  static void GetMachineHwid(out string hwidHash, out string hwidCode) {
    string machineGuid = ReadReg64(@"SOFTWARE\Microsoft\Cryptography", "MachineGuid").ToLowerInvariant();
    string cpuId = ReadReg64(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString").ToLowerInvariant();
    string boardSerial = ReadReg64(@"HARDWARE\DESCRIPTION\System\BIOS", "BaseBoardProduct").ToLowerInvariant();
    string combined = machineGuid + "|" + cpuId + "|" + boardSerial + "|";
    string seed = combined.Replace("|", "").Length > 0 ? combined : ("fallback|" + Environment.MachineName.ToLowerInvariant());
    hwidHash = Sha256Hex(AppLicenseSalt + "::" + seed);
    string upper = hwidHash.Substring(0, 20).ToUpperInvariant();
    var parts = new List<string>();
    for (int i = 0; i < upper.Length; i += 4) parts.Add(upper.Substring(i, 4));
    hwidCode = "LR-" + string.Join("-", parts.ToArray());
  }

  static byte[] Base64UrlDecode(string input) {
    string s = input.Replace('-', '+').Replace('_', '/');
    switch (s.Length % 4) {
      case 2: s += "=="; break;
      case 3: s += "="; break;
    }
    return Convert.FromBase64String(s);
  }

  static long ReadClockAnchor(string hwidHash) {
    string anchorPath = Path.Combine(data_StaticOrCurrent(), ".lr-clock-anchor");
    if (!File.Exists(anchorPath)) return 0;
    try {
      string[] parts = File.ReadAllText(anchorPath).Trim().Split('.');
      if (parts.Length != 2) return 0;
      long ts = long.Parse(parts[0]);
      using (var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(ClockHmacSalt + "::" + hwidHash))) {
        byte[] mac = hmac.ComputeHash(Encoding.UTF8.GetBytes(parts[0]));
        var sb = new StringBuilder();
        for (int i = 0; i < mac.Length; i++) sb.Append(mac[i].ToString("x2"));
        if (sb.ToString() != parts[1]) return 0;
      }
      return ts;
    } catch { return 0; }
  }

  static string cachedDataDir;
  static string data_StaticOrCurrent() { return cachedDataDir ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LeadRadar", "data"); }

  static void WriteClockAnchor(long tsMs, string hwidHash) {
    string anchorPath = Path.Combine(data_StaticOrCurrent(), ".lr-clock-anchor");
    long existing = ReadClockAnchor(hwidHash);
    if (tsMs <= existing) return;
    string tsText = tsMs.ToString();
    using (var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(ClockHmacSalt + "::" + hwidHash))) {
      byte[] mac = hmac.ComputeHash(Encoding.UTF8.GetBytes(tsText));
      var sb = new StringBuilder();
      for (int i = 0; i < mac.Length; i++) sb.Append(mac[i].ToString("x2"));
      File.WriteAllText(anchorPath, tsText + "." + sb.ToString());
    }
  }

  string LoadLicensePublicXml() {
    string[] candidates = new string[] {
      Path.Combine(app, "license-public.json"),
      Path.Combine(root, "license-public.json")
    };
    foreach (string candidate in candidates) {
      if (!File.Exists(candidate)) continue;
      var obj = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(candidate));
      if (obj != null && obj.ContainsKey("licensePublicXml")) {
        return obj["licensePublicXml"] as string;
      }
    }
    return null;
  }

  bool ValidateLicenseToken(string token, out string errorMessage) {
    errorMessage = "";
    cachedDataDir = data;
    if (string.IsNullOrWhiteSpace(token)) { errorMessage = "کد لایسنس وارد نشده است."; return false; }
    string[] parts = token.Trim().Split('.');
    if (parts.Length != 3 || parts[0] != "LR1") { errorMessage = "فرمت کد لایسنس معتبر نیست."; return false; }

    string xml = LoadLicensePublicXml();
    if (string.IsNullOrEmpty(xml)) { errorMessage = "فایل کلید عمومی لایسنس یافت نشد."; return false; }

    try {
      byte[] sig = Base64UrlDecode(parts[2]);
      byte[] signedData = Encoding.UTF8.GetBytes("LR1." + parts[1]);
      using (var rsa = new RSACryptoServiceProvider()) {
        rsa.FromXmlString(xml);
        if (!rsa.VerifyData(signedData, CryptoConfig.MapNameToOID("SHA256"), sig)) {
          errorMessage = "امضای دیجیتال لایسنس نامعتبر یا جعلی است.";
          return false;
        }
      }
    } catch {
      errorMessage = "خطا در بررسی امضای لایسنس.";
      return false;
    }

    Dictionary<string, object> payload;
    try {
      string json = Encoding.UTF8.GetString(Base64UrlDecode(parts[1]));
      payload = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
    } catch {
      errorMessage = "ساختار داده لایسنس نامعتبر است.";
      return false;
    }

    string hwidHash, hwidCode;
    GetMachineHwid(out hwidHash, out hwidCode);
    string tokenHwid = payload.ContainsKey("hwidHash") ? (payload["hwidHash"] as string ?? "").ToLowerInvariant() : "";
    if (tokenHwid != hwidHash) {
      errorMessage = "این لایسنس متعلق به سخت‌افزار دیگری است.";
      return false;
    }

    string lid = payload.ContainsKey("lid") ? (payload["lid"] as string ?? "") : "";
    string lidHash = Sha256Hex(lid);
    string revPath = Path.Combine(data, "revoked-licenses.json");
    if (File.Exists(revPath)) {
      try {
        var revObj = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(revPath));
        var list = revObj != null && revObj.ContainsKey("revokedIds") ? revObj["revokedIds"] as System.Collections.ArrayList : null;
        if (list != null) {
          foreach (object item in list) {
            string s = item == null ? "" : item.ToString();
            if (s == lid || s == lidHash) {
              errorMessage = "این لایسنس ابطال شده است.";
              return false;
            }
          }
        }
      } catch { }
    }

    DateTime nowUtc = DateTime.UtcNow;
    long nowMs = (long)(nowUtc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    long highWater = ReadClockAnchor(hwidHash);
    if (highWater > 0 && nowMs + 6L * 3600L * 1000L < highWater) {
      errorMessage = "تغییر ساعت سیستم شناسایی شد. تاریخ ویندوز را اصلاح کنید.";
      return false;
    }

    if (payload.ContainsKey("expiresAt") && payload["expiresAt"] != null) {
      DateTime exp;
      if (!DateTime.TryParse(payload["expiresAt"].ToString(), null, System.Globalization.DateTimeStyles.RoundtripKind, out exp)) {
        errorMessage = "تاریخ انقضای لایسنس نامعتبر است.";
        return false;
      }
      if (nowUtc > exp) {
        errorMessage = "مدت اعتبار لایسنس به پایان رسیده است.";
        return false;
      }
    }

    WriteClockAnchor(nowMs, hwidHash);
    return true;
  }

  bool ValidateStoredLicense(out string errorMessage) {
    string licPath = Path.Combine(data, "license.lic");
    if (!File.Exists(licPath)) { errorMessage = "کد لایسنس فعال‌سازی نشده است."; return false; }
    return ValidateLicenseToken(File.ReadAllText(licPath), out errorMessage);
  }

  void VerifyIntegrityManifest() {
    if (stubMode || diagnostic || isolatedUpdateTest) return;
    string manifestPath = Path.Combine(app, "integrity.json");
    if (!File.Exists(manifestPath)) throw new Exception("فایل یکپارچگی برنامه (integrity.json) یافت نشد؛ لطفاً نسخه رسمی را دوباره نصب کنید.");
    var parsed = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(manifestPath));
    var files = parsed != null && parsed.ContainsKey("files") ? parsed["files"] as Dictionary<string, object> : null;
    if (files == null || files.Count == 0) throw new Exception("ساختار فایل یکپارچگی برنامه نامعتبر است.");
    foreach (var kv in files) {
      string full = Path.Combine(app, kv.Key.Replace('/', Path.DirectorySeparatorChar));
      if (!File.Exists(full)) throw new Exception("فایل سیستمی " + kv.Key + " یافت نشد؛ برنامه آسیب دیده است.");
      using (var sha = SHA256.Create())
      using (var stream = File.OpenRead(full)) {
        byte[] hash = sha.ComputeHash(stream);
        var sb = new StringBuilder(hash.Length * 2);
        for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
        if (!string.Equals(sb.ToString(), kv.Value.ToString(), StringComparison.OrdinalIgnoreCase)) {
          throw new Exception("یکپارچگی فایل " + kv.Key + " نقض شده است.");
        }
      }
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
      using (var ringPen = new Pen(Color.FromArgb(220, 255, 255, 255), 3f)) g.DrawEllipse(ringPen, 13, 13, 38, 38);
      using (var innerPen = new Pen(Color.FromArgb(170, 255, 255, 255), 2.5f)) g.DrawEllipse(innerPen, 22, 22, 20, 20);
      using (var sweepPen = new Pen(Color.White, 3.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(sweepPen, 32, 32, 46, 18);
      using (var dotBrush = new SolidBrush(Color.FromArgb(52, 211, 153))) g.FillEllipse(dotBrush, 28, 28, 8, 8);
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
      Text = "رادار لید · میزکار هوشمند دسکتاپ",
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
        if (stubMode || activationPanel != null && activationPanel.Visible) {
          ExitThread();
          return;
        }
        e.Cancel = true;
        desktopForm.Hide();
        if (!trayTipShown && tray != null) {
          trayTipShown = true;
          tray.ShowBalloonTip(2500, "رادار در پس‌زمینه فعال است", "پنجره بسته شد اما سرویس و پل مرورگر همچنان متصل هستند. برای خروج کامل از آیکون کنار ساعت استفاده کن.", ToolTipIcon.Info);
        }
      }
    };

    splashPanel = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(9, 13, 22) };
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
      Text = "در حال بررسی لایسنس، راه‌اندازی سرویس محلی و موتور نمایش…",
      ForeColor = Color.FromArgb(148, 163, 184),
      Font = new Font("Tahoma", 10f),
      AutoSize = false,
      TextAlign = ContentAlignment.MiddleCenter,
      Height = 32,
      Width = 480,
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

  void ShowActivationGate(string initialMessage) {
    string hwidHash, hwidCode;
    GetMachineHwid(out hwidHash, out hwidCode);
    string fullHwidArg = "LRHW-" + hwidHash;

    if (splashPanel != null) splashPanel.Visible = false;
    activationPanel = new Panel {
      Dock = DockStyle.Fill,
      BackColor = Color.FromArgb(9, 13, 22),
      RightToLeft = RightToLeft.Yes
    };

    var card = new Panel {
      Width = 600,
      Height = 440,
      BackColor = Color.FromArgb(16, 23, 38),
      Padding = new Padding(24)
    };

    var title = new Label {
      Text = "فعال‌سازی لایسنس تجاری رادار لید",
      ForeColor = Color.FromArgb(165, 180, 252),
      Font = new Font("Tahoma", 14.5f, FontStyle.Bold),
      Left = 28, Top = 24, Width = 544, Height = 34
    };
    var subtitle = new Label {
      Text = stubMode
        ? "برای جلوگیری از کپی‌برداری، نسخهٔ اصلی روی سرور گیت‌هاب رمزنگاری شده است.\nابتدا کد سخت‌افزاری زیر را برای دریافت لایسنس ارسال و سپس کلید را وارد کنید."
        : "برای اجرای برنامه، کلید لایسنس معتبر و متصل به این دستگاه را وارد کنید.",
      ForeColor = Color.FromArgb(203, 213, 225),
      Left = 28, Top = 64, Width = 544, Height = 44
    };
    var hwidLabel = new Label {
      Text = "کد سخت‌افزاری دستگاه شما (" + hwidCode + "):",
      ForeColor = Color.FromArgb(148, 163, 184),
      Left = 28, Top = 118, Width = 544, Height = 24
    };
    var hwidBox = new TextBox {
      Text = fullHwidArg,
      ReadOnly = true,
      RightToLeft = RightToLeft.No,
      BackColor = Color.FromArgb(9, 13, 22),
      ForeColor = Color.FromArgb(52, 211, 153),
      BorderStyle = BorderStyle.FixedSingle,
      Left = 148, Top = 146, Width = 424, Height = 28
    };
    var copyBtn = new Button {
      Text = "کپی HWID",
      Left = 28, Top = 145, Width = 110, Height = 28,
      BackColor = Color.FromArgb(30, 41, 59),
      ForeColor = Color.White,
      FlatStyle = FlatStyle.Flat
    };
    copyBtn.FlatAppearance.BorderSize = 0;
    copyBtn.Click += (s, e) => {
      try { Clipboard.SetText(fullHwidArg); copyBtn.Text = "کپی شد!"; } catch { }
    };

    var keyLabel = new Label {
      Text = "کد لایسنس (LR1....):",
      ForeColor = Color.FromArgb(148, 163, 184),
      Left = 28, Top = 188, Width = 544, Height = 24
    };
    var keyBox = new TextBox {
      Multiline = true,
      ScrollBars = ScrollBars.Vertical,
      RightToLeft = RightToLeft.No,
      BackColor = Color.FromArgb(9, 13, 22),
      ForeColor = Color.FromArgb(241, 245, 249),
      BorderStyle = BorderStyle.FixedSingle,
      Left = 28, Top = 216, Width = 544, Height = 104
    };

    var statusLabel = new Label {
      Text = initialMessage ?? "",
      ForeColor = Color.FromArgb(251, 191, 36),
      Left = 28, Top = 328, Width = 544, Height = 36
    };

    var activateBtn = new Button {
      Text = stubMode ? "تایید لایسنس و دانلود نسخه اصلی از گیت‌هاب" : "تایید لایسنس و ورود به برنامه",
      Left = 28, Top = 374, Width = 544, Height = 42,
      BackColor = Color.FromArgb(99, 102, 241),
      ForeColor = Color.White,
      Font = new Font("Tahoma", 10f, FontStyle.Bold),
      FlatStyle = FlatStyle.Flat
    };
    activateBtn.FlatAppearance.BorderSize = 0;

    activateBtn.Click += async (s, e) => {
      string token = keyBox.Text.Trim();
      string err;
      if (!ValidateLicenseToken(token, out err)) {
        statusLabel.ForeColor = Color.FromArgb(251, 113, 133);
        statusLabel.Text = err;
        return;
      }

      Directory.CreateDirectory(data);
      File.WriteAllText(Path.Combine(data, "license.lic"), token, Encoding.UTF8);
      activateBtn.Enabled = false;
      keyBox.ReadOnly = true;

      if (stubMode) {
        statusLabel.ForeColor = Color.FromArgb(52, 211, 153);
        statusLabel.Text = "لایسنس تایید شد! در حال دانلود و رمزگشایی نسخهٔ اصلی از GitHub Releases…";
        try {
          string output = await Task.Run(() => RunStubBootstrap(token));
          statusLabel.Text = "نسخهٔ اصلی نصب شد! در حال راه‌اندازی…";
          string selected = File.ReadAllText(Path.Combine(root, "current-app.txt")).Trim();
          app = Path.GetFullPath(Path.Combine(root, "apps", selected));
          runtimeId = File.ReadAllText(Path.Combine(app, "runtime-id.txt")).Trim();
          stubMode = false;
          activationPanel.Visible = false;
          if (splashPanel != null) splashPanel.Visible = true;
          Task t = Task.Run(() => Boot());
        } catch (Exception ex) {
          statusLabel.ForeColor = Color.FromArgb(251, 113, 133);
          statusLabel.Text = "خطا در دریافت نسخه اصلی: " + ex.Message;
          activateBtn.Enabled = true;
          keyBox.ReadOnly = false;
        }
      } else {
        activationPanel.Visible = false;
        if (splashPanel != null) splashPanel.Visible = true;
        Task t = Task.Run(() => Boot());
      }
    };

    card.Controls.AddRange(new Control[] { title, subtitle, hwidLabel, hwidBox, copyBtn, keyLabel, keyBox, statusLabel, activateBtn });
    activationPanel.Controls.Add(card);
    activationPanel.Resize += (s, e) => {
      card.Location = new Point(Math.Max(12, (activationPanel.Width - card.Width) / 2), Math.Max(12, (activationPanel.Height - card.Height) / 2));
    };
    desktopForm.Controls.Add(activationPanel);
    activationPanel.BringToFront();
  }

  string RunStubBootstrap(string token) {
    var start = new ProcessStartInfo(
      Path.Combine(root, "runtime", "node.exe"),
      "\"" + Path.Combine(root, "server/src/server/bootstrap-install.js") + "\""
    ) {
      WorkingDirectory = root,
      UseShellExecute = false,
      CreateNoWindow = true,
      RedirectStandardInput = true,
      RedirectStandardOutput = true,
      RedirectStandardError = true
    };
    start.EnvironmentVariables["LEAD_RADAR_INSTALL_ROOT"] = root.TrimEnd('\\');
    start.EnvironmentVariables["LEAD_RADAR_LICENSE_DIR"] = data;
    start.EnvironmentVariables["NODE_NO_WARNINGS"] = "1";
    using (var p = Process.Start(start)) {
      p.StandardInput.Write(token);
      p.StandardInput.Close();
      string stdout = p.StandardOutput.ReadToEnd();
      string stderr = p.StandardError.ReadToEnd();
      p.WaitForExit();
      if (p.ExitCode != 0) throw new Exception(string.IsNullOrWhiteSpace(stderr) ? "کد خطا: " + p.ExitCode : stderr);
      return stdout;
    }
  }

  async Task InitWebViewAsync() {
    try {
      string userDataFolder = Path.Combine(data, "webview2-data");
      Directory.CreateDirectory(userDataFolder);
      var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
      webView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(9, 13, 22) };
      desktopForm.Controls.Add(webView);
      await webView.EnsureCoreWebView2Async(env);

      var core = webView.CoreWebView2;
      core.Settings.IsStatusBarEnabled = false;
      core.Settings.AreDefaultContextMenusEnabled = true;
      core.Settings.AreDevToolsEnabled = false;
      core.Settings.IsBuiltInErrorPageEnabled = true;

      await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__LEAD_RADAR_DESKTOP__ = true;");

      core.NewWindowRequested += (s, e) => {
        try {
          var target = new Uri(e.Uri);
          bool isHttp = target.Scheme == Uri.UriSchemeHttp || target.Scheme == Uri.UriSchemeHttps;
          if (!isHttp) { e.Handled = true; return; }
          if ((target.Host == "127.0.0.1" || target.Host == "localhost") && target.Port == mainPort && target.Scheme == Uri.UriSchemeHttp) return;
          e.Handled = true;
          OpenInChrome(target.AbsoluteUri, false);
        } catch {
          e.Handled = true;
        }
      };

      core.NavigationCompleted += (s, e) => {
        if (splashPanel != null) splashPanel.Visible = false;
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
    if (desktopForm.WindowState == FormWindowState.Minimized) ShowWindow(desktopForm.Handle, 9);
    desktopForm.Activate();
    SetForegroundWindow(desktopForm.Handle);
  }

  async Task Boot() {
    try {
      VerifyIntegrityManifest();

      if (!diagnostic && !isolatedUpdateTest) {
        string licErr;
        if (!ValidateStoredLicense(out licErr)) {
          InvokeUI(() => ShowActivationGate(licErr));
          return;
        }
      }

      if (!diagnostic) {
        string health = Health(mainPort, "/api/health");
        string config = Health(mainPort, "/api/runtime");
        if (health != null && health.Contains("\"service\":\"lead-radar\"") && config != null && config.Contains("\"local\":true") && config.Contains("\"cloud\":false")) {
          InvokeUI(() => {
            tray.ContextMenuStrip.Items[tray.ContextMenuStrip.Items.Count - 1].Text = "خروج (سرویس موجود حفظ می‌شود)";
            if (desktopForm != null) { Task t = InitWebViewAsync(); }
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
        string controlFile = Path.Combine(root, "desktop-control.json");
        string controlTmp = controlFile + ".tmp";
        File.WriteAllText(controlTmp, new JavaScriptSerializer().Serialize(new {
          pid = Process.GetCurrentProcess().Id,
          token = controlToken,
          runtimeId = runtimeId
        }));
        if (File.Exists(controlFile)) File.Delete(controlFile);
        File.Move(controlTmp, controlFile);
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
        string compHealth = Health(companionPort, "/api/health");
        string config = Health(mainPort, "/api/runtime");
        string html = Health(mainPort, "/");
        string licStatus = Health(mainPort, "/api/license/status");
        if (compHealth == null || !compHealth.Contains("\"runtimeId\":\"" + runtimeId + "\"")) throw new Exception("Companion service not isolated");
        if (config == null) throw new Exception("Runtime endpoint returned null");
        if (!config.Contains("\"cloud\":false")) throw new Exception("Runtime config mismatch: " + config);
        if (html == null || !html.Contains("<html")) throw new Exception("Local panel HTML not served");
        if (licStatus == null || !licStatus.Contains("\"enforced\":true")) throw new Exception("Packaged license gate not enforced");
        int dashStatus = HttpStatus(mainPort, "/api/dashboard");
        if (dashStatus != 402) throw new Exception("Unlicensed dashboard should return 402, got " + dashStatus);
        File.WriteAllText(Path.Combine(root, "self-test-result.txt"), "PASS: embedded Node served UI, isolated companion, and enforced commercial license gate (402 without key); no browser opened.");
        ExitThread();
        return;
      }

      if (stopping || isolatedUpdateTest) return;
      InvokeUI(() => { Task t = InitWebViewAsync(); });
    } catch (Exception error) {
      if (diagnostic) {
        File.WriteAllText(Path.Combine(root, "self-test-result.txt"), "FAIL: " + error.Message);
        ExitThread();
      } else {
        Fail(error.Message);
      }
    }
  }

  int HttpStatus(int port, string path) {
    try {
      var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
      request.Timeout = 1200;
      request.Proxy = null;
      using (var response = (HttpWebResponse)request.GetResponse()) return (int)response.StatusCode;
    } catch (WebException ex) {
      var resp = ex.Response as HttpWebResponse;
      return resp != null ? (int)resp.StatusCode : 0;
    } catch { return 0; }
  }

  string Health(int port, string path) {
    try {
      var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
      request.Timeout = 4000;
      request.ReadWriteTimeout = 4000;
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
    try {
      using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")) {
        if (key != null) chrome = key.GetValue("") as string;
      }
    } catch { }
    if (chrome == null) {
      try {
        using (var key = Registry.LocalMachine.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")) {
          if (key != null) chrome = key.GetValue("") as string;
        }
      } catch { }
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
      info.EnvironmentVariables["LEAD_RADAR_INSTALL_ROOT"] = root.TrimEnd('\\');
      info.EnvironmentVariables["LEAD_RADAR_LICENSE_DIR"] = data;
      info.EnvironmentVariables["VERCEL"] = "";
      info.EnvironmentVariables["LEAD_RADAR_CONTROL_TOKEN"] = controlToken;
      info.EnvironmentVariables["LEAD_RADAR_UPDATE_SIGNAL"] = diagnostic ? "" : updateSignal;
      info.EnvironmentVariables["LEAD_RADAR_FOCUS_SIGNAL"] = diagnostic ? "" : (focusSignal ?? "");
      string chrome = ChromePath();
      if (!string.IsNullOrEmpty(chrome)) info.EnvironmentVariables["LEAD_RADAR_CHROME_PATH"] = chrome;
      info.EnvironmentVariables.Remove("APP_PASSWORD_SHA256");
      info.EnvironmentVariables.Remove("APP_SESSION_SECRET");
      info.EnvironmentVariables.Remove("BLOB_READ_WRITE_TOKEN");
      info.EnvironmentVariables.Remove("NODE_OPTIONS");
      info.EnvironmentVariables.Remove("LEAD_RADAR_REQUIRE_LICENSE");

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
      Uri validated;
      if (!Uri.TryCreate(url, UriKind.Absolute, out validated) || (validated.Scheme != Uri.UriSchemeHttp && validated.Scheme != Uri.UriSchemeHttps)) {
        return;
      }
      string safeUrl = validated.AbsoluteUri;
      if (safeUrl.IndexOf('"') >= 0 || safeUrl.IndexOf('\r') >= 0 || safeUrl.IndexOf('\n') >= 0) return;
      string chrome = ChromePath();
      if (chrome != null) {
        string args = appMode ? ("--app=\"" + safeUrl + "\"") : ("\"" + safeUrl + "\"");
        Process.Start(new ProcessStartInfo(chrome, args) { UseShellExecute = true });
      } else {
        Process.Start(new ProcessStartInfo(safeUrl) { UseShellExecute = true });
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
      ExitThread();
      return;
    }
    MessageBox.Show(message, "رادار · خطای اجرا", MessageBoxButtons.OK, MessageBoxIcon.Error);
    ExitThread();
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
