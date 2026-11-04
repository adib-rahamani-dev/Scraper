using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using System.Web.Script.Serialization;

class Launcher : ApplicationContext {
  const string MutexName="Local\\LeadRadarDesktop";
  readonly string root=AppDomain.CurrentDomain.BaseDirectory;
  readonly List<Process> children=new List<Process>();
  readonly List<int> ownedPorts=new List<int>();
  readonly string controlToken=Guid.NewGuid().ToString("N")+Guid.NewGuid().ToString("N");
  readonly object childLock=new object();
  NotifyIcon tray;
  Mutex mutex;
  bool stopping;
  bool diagnostic;
  bool isolatedUpdateTest;
  string app, data;
  string mainUrl="http://127.0.0.1:4300/";
  int mainPort=4300, companionPort=4311;
  string runtimeId;
  System.Windows.Forms.Timer updateTimer;
  string updateSignal;
  Control dispatcher;
  [STAThread] static void Main(string[] args){
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
    Application.Run(new Launcher(args));
  }
  Launcher(string[] args){
    diagnostic=Array.IndexOf(args,"--self-test")>=0;
    isolatedUpdateTest=Environment.GetEnvironmentVariable("LEAD_RADAR_ISOLATED_UPDATE_TEST")=="1"&&File.Exists(Path.Combine(root,".update-test-root"));
    if(diagnostic||isolatedUpdateTest){mainPort=44300;companionPort=44311;mainUrl="http://127.0.0.1:44300/";}
    bool created;mutex=new Mutex(true,(diagnostic||isolatedUpdateTest)?MutexName+"Test":MutexName,out created);
    if(!created){if(!diagnostic)OpenPanel();mutex.Dispose();Environment.Exit(0);return;}
    try {
      string selected=File.ReadAllText(Path.Combine(root,"current-app.txt")).Trim();
      app=Path.GetFullPath(Path.Combine(root,"apps",selected));
      if(!app.StartsWith(Path.GetFullPath(Path.Combine(root,"apps"))+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("Invalid installed application path.");
      runtimeId=File.ReadAllText(Path.Combine(app,"runtime-id.txt")).Trim();
      data=(diagnostic||isolatedUpdateTest)?Path.Combine(root,isolatedUpdateTest?"data":"self-test-data"):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LeadRadar","data");
      Directory.CreateDirectory(data);
      tray=new NotifyIcon{Icon=System.Drawing.SystemIcons.Application,Text="Lead Radar - Local",Visible=!diagnostic&&!isolatedUpdateTest};
      var menu=new ContextMenuStrip();menu.Items.Add("بازکردن پنل",null,(s,e)=>OpenPanel());menu.Items.Add("پوشهٔ اطلاعات",null,(s,e)=>OpenFolder(data));menu.Items.Add("افزونه و راهنمای نصب",null,(s,e)=>OpenFolder(Directory.Exists(Path.Combine(root,"extension"))?Path.Combine(root,"extension"):Path.Combine(app,"extension")));menu.Items.Add(new ToolStripSeparator());menu.Items.Add("خروج و توقف سرویس‌ها",null,(s,e)=>ExitThread());tray.ContextMenuStrip=menu;tray.DoubleClick+=(s,e)=>OpenPanel();
      dispatcher=new Control();var dispatcherHandle=dispatcher.Handle;Task.Run(()=>Boot());
    }catch(Exception error){Fail(error.Message);}
  }
  async Task Boot(){
    try {
      if(!diagnostic){
        string health=Health(mainPort,"/api/health");string config=Health(mainPort,"/api/runtime");
        if(health!=null&&health.Contains("\"service\":\"lead-radar\"")&&config!=null&&config.Contains("\"local\":true")&&config.Contains("\"cloud\":false")){
          tray.ContextMenuStrip.Items[tray.ContextMenuStrip.Items.Count-1].Text="خروج (سرویس موجود حفظ می‌شود)";
          OpenPanel();tray.ShowBalloonTip(3000,"رادار آماده است","پنل قبلاً روشن بوده؛ سرویس و پویش فعلی حفظ شدند.",ToolTipIcon.Info);return;
        }
      }
      updateSignal=Path.Combine(root,"update-ready-"+controlToken+".signal");
      StartService(mainPort,"/api/health","server/src/server/index.js",false);
      StartService(companionPort,"/api/health","server/src/companion/server.js",true);
      await WaitReady(mainPort);await WaitReady(companionPort);
      if(!diagnostic){
        File.WriteAllText(Path.Combine(root,"desktop-control.json"),new JavaScriptSerializer().Serialize(new {pid=Process.GetCurrentProcess().Id,token=controlToken,runtimeId=runtimeId}));
        dispatcher.Invoke(new Action(()=>{updateTimer=new System.Windows.Forms.Timer{Interval=400};updateTimer.Tick+=(s,e)=>{try{if(File.Exists(updateSignal)&&File.ReadAllText(updateSignal)==controlToken){updateTimer.Stop();File.Delete(updateSignal);ExitThread();}}catch{}};updateTimer.Start();}));
      }
      if(diagnostic){
        string proxy=Health(mainPort,"/api/companion/state");string config=Health(mainPort,"/api/runtime");string html=Health(mainPort,"/");
        if(proxy==null||!proxy.Contains("\"runtimeId\":\""+runtimeId+"\""))throw new Exception("Companion proxy not isolated");
        if(config==null||!config.Contains("\"cloud\":false")||html==null||!html.Contains("<html"))throw new Exception("Local panel not served");
        string report=Health(mainPort,"/api/dashboard");
        if(report==null||!report.Contains("\"insights\"")||!report.Contains("\"Asia/Tehran\"")||!report.Contains("\"recentDays\""))throw new Exception("Dashboard report unavailable in packaged runtime");
        File.WriteAllText(Path.Combine(root,"self-test-result.txt"),"PASS: embedded Node served UI, local API, Tehran dashboard reports and isolated companion proxy; no browser opened.");Application.Exit();return;
      }
      if(stopping||isolatedUpdateTest)return;OpenPanel();tray.ShowBalloonTip(3000,"رادار آماده است","پنل لوکال باز شد؛ خروج از برنامه از آیکون کنار ساعت.",ToolTipIcon.Info);
    }catch(Exception error){if(diagnostic){File.WriteAllText(Path.Combine(root,"self-test-result.txt"),"FAIL: "+error.Message);Application.Exit();}else Fail(error.Message);}
  }
  string Health(int port,string path){
    try{var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:"+port+path);request.Timeout=1200;request.ReadWriteTimeout=1200;request.Proxy=null;using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd();}catch{return null;}
  }
  void StartService(int port,string path,string entry,bool companion){
    string current=Health(port,path);
    if(current!=null){
      if(current.Contains("\"runtimeId\":\""+runtimeId+"\""))return;
      throw new Exception("پورت "+port+" توسط برنامهٔ دیگری یا نسخهٔ توسعه اشغال شده است. نسخهٔ قبلی رادار را ببند و دوباره اجرا کن.");
    }
    lock(childLock){
      if(stopping)throw new Exception("Application is stopping.");
      var info=new ProcessStartInfo(Path.Combine(app,"runtime","node.exe"),"\""+Path.Combine(app,entry)+"\""){WorkingDirectory=app,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
      info.EnvironmentVariables["PORT"]=mainPort.ToString();info.EnvironmentVariables["COMPANION_PORT"]=companionPort.ToString();
      info.EnvironmentVariables["COMPANION_URL"]="http://127.0.0.1:"+companionPort;
      info.EnvironmentVariables["DATABASE_PATH"]=Path.Combine(data,"lead-radar.db");info.EnvironmentVariables["COMPANION_DATABASE_PATH"]=Path.Combine(data,"companion.db");info.EnvironmentVariables["BROWSER_PROFILE_PATH"]=Path.Combine(data,"browser-profiles");
      info.EnvironmentVariables["LEAD_RADAR_RUNTIME_ID"]=runtimeId;info.EnvironmentVariables["VERCEL"]="";
      info.EnvironmentVariables["LEAD_RADAR_CONTROL_TOKEN"]=controlToken;
      info.EnvironmentVariables["LEAD_RADAR_UPDATE_SIGNAL"]=diagnostic?"":updateSignal;
      // Developer credentials and cloud environment are never copied into the installer.
      info.EnvironmentVariables.Remove("APP_PASSWORD_SHA256");info.EnvironmentVariables.Remove("APP_SESSION_SECRET");info.EnvironmentVariables.Remove("BLOB_READ_WRITE_TOKEN");
      var process=new Process{StartInfo=info};string log=Path.Combine(data,companion?"companion.log":"panel.log");
      process.OutputDataReceived+=(s,e)=>Log(log,e.Data);process.ErrorDataReceived+=(s,e)=>Log(log,e.Data);
      process.Start();children.Add(process);ownedPorts.Add(port);process.BeginOutputReadLine();process.BeginErrorReadLine();
    }
  }
  static readonly object logLock=new object();
  static void Log(string path,string value){if(value==null)return;lock(logLock){try{if(File.Exists(path)&&new FileInfo(path).Length>2000000)File.WriteAllText(path,"");File.AppendAllText(path,DateTime.Now.ToString("s")+" "+value+Environment.NewLine);}catch{}}}
  async Task WaitReady(int port){for(int i=0;i<50;i++){if(stopping)throw new Exception("Stopping.");string value=Health(port,"/api/health");if(value!=null&&value.Contains("\"runtimeId\":\""+runtimeId+"\""))return;await Task.Delay(300);}throw new Exception("سرویس محلی آماده نشد. گزارش خطا در پوشهٔ داده‌ها ذخیره شده است.");}
  void OpenPanel(){try{
    string chrome=null;using(var key=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")){if(key!=null)chrome=key.GetValue("") as string;}
    if(chrome==null)using(var key=Registry.LocalMachine.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")){if(key!=null)chrome=key.GetValue("") as string;}
    if(chrome!=null&&File.Exists(chrome))Process.Start(new ProcessStartInfo(chrome,mainUrl){UseShellExecute=true});else Process.Start(new ProcessStartInfo(mainUrl){UseShellExecute=true});
  }catch(Exception e){MessageBox.Show("پنل آماده است: "+mainUrl+"\n"+e.Message,"رادار",MessageBoxButtons.OK,MessageBoxIcon.Information);}}
  static void OpenFolder(string path){try{Process.Start(new ProcessStartInfo("explorer.exe","\""+path+"\""){UseShellExecute=true});}catch{}}
  void Fail(string message){if(stopping)return;if(isolatedUpdateTest){File.WriteAllText(Path.Combine(root,"launcher-error.txt"),message);Application.Exit();return;}MessageBox.Show(message,"رادار · خطای اجرا",MessageBoxButtons.OK,MessageBoxIcon.Error);Application.Exit();}
  void RequestShutdown(int port){try{var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:"+port+"/api/desktop/shutdown");request.Method="POST";request.Proxy=null;request.Timeout=2500;request.Headers.Add("x-desktop-token",controlToken);request.ContentLength=0;using(var response=request.GetResponse()){};}catch{}}
  protected override void ExitThreadCore(){stopping=true;if(updateTimer!=null)updateTimer.Dispose();lock(childLock){foreach(int port in ownedPorts)RequestShutdown(port);foreach(var process in children){try{if(!process.HasExited&&!process.WaitForExit(3000))process.Kill();}catch{}process.Dispose();}children.Clear();}if(tray!=null){tray.Visible=false;tray.Dispose();}if(mutex!=null){try{mutex.ReleaseMutex();}catch{}mutex.Dispose();}base.ExitThreadCore();}
}
