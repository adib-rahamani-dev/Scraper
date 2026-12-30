using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using System.Web.Script.Serialization;
using System.Net;

class Setup : Form {
  Label status=new Label();Button install=new Button();ProgressBar progress=new ProgressBar();CheckBox desktop=new CheckBox();CheckBox launch=new CheckBox();CheckBox extension=new CheckBox();
  readonly string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LeadRadar");
  bool working;
  [STAThread] static void Main(string[] args){
    if(args.Length==2&&args[0]=="--verify-package"){
      try{string target=Path.GetFullPath(args[1]);Directory.CreateDirectory(target);string build=Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>().InformationalVersion;string app=Path.Combine(target,"apps",build);Directory.CreateDirectory(app);
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){foreach(var entry in zip.Entries){string path=Path.GetFullPath(Path.Combine(app,entry.FullName));if(!path.StartsWith(app+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("Invalid entry");if(entry.FullName.EndsWith("/")){Directory.CreateDirectory(path);continue;}Directory.CreateDirectory(Path.GetDirectoryName(path));using(var input=entry.Open())using(var output=File.Create(path))input.CopyTo(output);}}
        if(Directory.Exists(Path.Combine(app,"extension"))){CopyExtension(app,target);}
        InstallNative(app,target,false);
        File.Copy(Path.Combine(app,"LeadRadar.exe"),Path.Combine(target,"LeadRadar.exe"),true);File.WriteAllText(Path.Combine(target,"current-app.txt"),build);
        using(var process=Process.Start(new ProcessStartInfo(Path.Combine(target,"LeadRadar.exe"),"--self-test"){WorkingDirectory=target,UseShellExecute=false,CreateNoWindow=true})){if(!process.WaitForExit(45000)){process.Kill();throw new Exception("Runtime self-test timeout");}}
        if(!File.ReadAllText(Path.Combine(target,"self-test-result.txt")).StartsWith("PASS"))throw new Exception("Runtime self-test failed");Environment.Exit(0);
      }catch(Exception error){File.WriteAllText(Path.Combine(Path.GetFullPath(args[1]),"verification-error.txt"),error.ToString());Environment.Exit(1);}return;
    }
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);Application.Run(new Setup());
  }
  Setup(){
    Text="نصب رادار لید · میزکار ویندوز";Width=540;Height=435;FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;StartPosition=FormStartPosition.CenterScreen;RightToLeft=RightToLeft.Yes;RightToLeftLayout=true;Font=new System.Drawing.Font("Tahoma",10);BackColor=System.Drawing.Color.FromArgb(15,23,42);ForeColor=System.Drawing.Color.FromArgb(248,250,252);
    var heading=new Label{Text="رادار لید · اپ ویندوزی تجاری متصل به مرورگر",AutoSize=false,Left=25,Top=25,Width=475,Height=36,Font=new System.Drawing.Font("Tahoma",13.5f,System.Drawing.FontStyle.Bold),ForeColor=System.Drawing.Color.FromArgb(165,180,252)};
    var description=new Label{Text="نصب خودکار در حال شروع است؛ بدون نیاز به Node یا ترمینال.\nپس از فعال‌سازی لایسنس، نسخه اصلی دریافت و با Chrome متصل می‌شود.",Left=25,Top=70,Width=475,Height=62,ForeColor=System.Drawing.Color.FromArgb(203,213,225)};
    desktop.Text="میان‌بر روی دسکتاپ";desktop.Checked=true;desktop.SetBounds(25,145,435,28);desktop.ForeColor=System.Drawing.Color.FromArgb(226,232,240);
    launch.Text="پس از نصب، پنجرهٔ فعال‌سازی و برنامه باز شود";launch.Checked=true;launch.SetBounds(25,177,435,28);launch.ForeColor=System.Drawing.Color.FromArgb(226,232,240);
    extension.Text="راهنمای کوتاه اتصال اول افزونهٔ Chrome نمایش داده شود";extension.Checked=true;extension.SetBounds(25,209,470,28);extension.ForeColor=System.Drawing.Color.FromArgb(226,232,240);
    var detectedChrome=ChromePath();
    status.Text=detectedChrome!=null?"✓ مرورگر Google Chrome شناسایی شد؛ نصب برای کاربر فعلی (بدون دسترسی مدیر).":"⚠ Google Chrome یافت نشد — پس از نصب، مرورگر Chrome را نصب کنید.";status.SetBounds(25,251,470,30);status.ForeColor=detectedChrome!=null?System.Drawing.Color.FromArgb(52,211,153):System.Drawing.Color.FromArgb(251,191,36);
    progress.SetBounds(25,287,470,12);install.Text="نصب و آماده‌سازی";install.SetBounds(300,316,195,40);install.BackColor=System.Drawing.Color.FromArgb(99,102,241);install.ForeColor=System.Drawing.Color.White;install.FlatStyle=FlatStyle.Flat;install.FlatAppearance.BorderSize=0;install.Click+=async(s,e)=>await Install();
    Controls.AddRange(new Control[]{heading,description,desktop,launch,extension,status,progress,install});FormClosing+=(s,e)=>{if(working)e.Cancel=true;};
    Shown+=async(s,e)=>await Install();
  }
  static void CopyExtension(string app,string targetRoot){
    string source=Path.Combine(app,"extension"),destination=Path.Combine(targetRoot,"extension");
    if(!Directory.Exists(source))return;
    Directory.CreateDirectory(destination);
    foreach(string file in Directory.GetFiles(source,"*",SearchOption.AllDirectories)){
      string relative=file.Substring(source.Length+1);string target=Path.GetFullPath(Path.Combine(destination,relative));
      if(!target.StartsWith(Path.GetFullPath(destination)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("Invalid extension entry.");
      Directory.CreateDirectory(Path.GetDirectoryName(target));File.Copy(file,target,true);
    }
  }
  static void CopyDirectoryRecursive(string source,string destination){
    Directory.CreateDirectory(destination);
    foreach(string file in Directory.GetFiles(source,"*",SearchOption.AllDirectories)){
      string rel=file.Substring(source.Length+1);
      string target=Path.GetFullPath(Path.Combine(destination,rel));
      Directory.CreateDirectory(Path.GetDirectoryName(target));
      File.Copy(file,target,true);
    }
  }
  bool IsRunning(){try{using(var mutex=Mutex.OpenExisting("Local\\LeadRadarDesktop"))return true;}catch(WaitHandleCannotBeOpenedException){return false;}catch(UnauthorizedAccessException){return true;}}
  static void InstallNative(string app,string target,bool register){
    File.Copy(Path.Combine(app,"NativeHost.exe"),Path.Combine(target,"NativeHost.exe"),true);
    var config=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(Path.Combine(app,"update-public.json")));
    string manifest=Path.Combine(target,"native-host.json");
    File.WriteAllText(manifest,new JavaScriptSerializer().Serialize(new {name="ir.leadradar.updater",description="Lead Radar signed local updater",path=Path.Combine(target,"NativeHost.exe"),type="stdio",allowed_origins=new[]{"chrome-extension://"+config["extensionId"]+"/"}}));
    if(register)using(var key=Registry.CurrentUser.CreateSubKey(@"SOFTWARE\Google\Chrome\NativeMessagingHosts\ir.leadradar.updater")){key.SetValue("",manifest);}
  }
  static void CleanPreviousAppBinaries(string targetRoot){
    // Preserve user data/ (SQLite DBs, license, clock anchor, browser sessions) on upgrades and repairs!
    string[] oldDirs=new[]{"updates","server","runtime"};
    foreach(string dir in oldDirs){
      string full=Path.Combine(targetRoot,dir);
      if(Directory.Exists(full)){try{Directory.Delete(full,true);}catch{}}
    }
    string[] oldFiles=new[]{"stub-manifest.json","package.json","update-result.json","update-plan.json","update.lock","desktop-control.json"};
    foreach(string file in oldFiles){
      string full=Path.Combine(targetRoot,file);
      if(File.Exists(full)){try{File.Delete(full);}catch{}}
    }
  }
  async Task Install(){
    if(IsRunning()){MessageBox.Show("رادار را از آیکون کنار ساعت ببند؛ سپس نصب را تکرار کن.","برنامه باز است");return;}
    working=true;install.Enabled=false;desktop.Enabled=false;launch.Enabled=false;extension.Enabled=false;
    try {
      status.Text="در حال آماده‌سازی و بررسی فایل‌های نصب…";
      string build=Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>().InformationalVersion;
      string staging=Path.Combine(root,"apps","_extract_"+Guid.NewGuid().ToString("N"));
      bool isStub=false;
      await Task.Run(()=>{
        Directory.CreateDirectory(staging);
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
          int n=0;foreach(var entry in zip.Entries){
            string norm=entry.FullName.Replace('\\','/');
            string target=Path.GetFullPath(Path.Combine(staging,norm));
            if(!target.StartsWith(Path.GetFullPath(staging)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("Invalid package entry.");
            if(((entry.ExternalAttributes>>16)&0xF000)==0xA000)throw new Exception("Symlinks are not allowed in package.");
            if(norm.EndsWith("/")){Directory.CreateDirectory(target);continue;}
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            using(var input=entry.Open())using(var output=File.Create(target))input.CopyTo(output);
            n++;int percentage=(int)((long)n*85/Math.Max(1,zip.Entries.Count));BeginInvoke(new Action(()=>progress.Value=percentage));
          }
        }
      });
      // Clean stale runtime files only AFTER extraction succeeds so a failed install never bricks the app!
      await Task.Run(()=>CleanPreviousAppBinaries(root));
      isStub=File.Exists(Path.Combine(staging,"stub-manifest.json"));
      if(isStub){
        CopyDirectoryRecursive(staging,root);
        InstallNative(staging,root,true);
        File.WriteAllText(Path.Combine(root,"current-app.txt"),"STUB");
        try{Directory.Delete(staging,true);}catch{}
      }else{
        string app=Path.Combine(root,"apps",build);
        if(Directory.Exists(app))Directory.Delete(app,true);
        Directory.Move(staging,app);
        CopyExtension(app,root);
        InstallNative(app,root,true);
        File.Copy(Path.Combine(app,"LeadRadar.exe"),Path.Combine(root,"LeadRadar.exe"),true);
        File.Copy(Path.Combine(app,"license-public.json"),Path.Combine(root,"license-public.json"),true);
        File.Copy(Path.Combine(app,"update-public.json"),Path.Combine(root,"update-public.json"),true);
        File.WriteAllText(Path.Combine(root,"current-app.txt"),build);
      }
      var shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
      string menu=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"Lead Radar");Directory.CreateDirectory(menu);
      Shortcut(shell,Path.Combine(menu,"Lead Radar.lnk"));if(desktop.Checked)Shortcut(shell,Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"Lead Radar.lnk"));
      progress.Value=100;status.Text=isStub?"راه‌انداز اولیه نصب شد؛ اکنون لایسنس را فعال کنید.":"نصب تمام شد. اطلاعات قبلی پاک نشده‌اند.";working=false;
      if(launch.Checked)Process.Start(new ProcessStartInfo(Path.Combine(root,"LeadRadar.exe")){WorkingDirectory=root,UseShellExecute=true});
      if(!isStub&&extension.Checked)ShowExtensionGuide();else Close();
    }catch(Exception error){working=false;install.Enabled=true;desktop.Enabled=true;launch.Enabled=true;extension.Enabled=true;status.Text="نصب کامل نشد.";MessageBox.Show(error.Message,"خطای نصب",MessageBoxButtons.OK,MessageBoxIcon.Error);}
  }
  static string ChromePath(){
    foreach(var hive in new[]{Registry.CurrentUser,Registry.LocalMachine})using(var key=hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")){string path=key==null?null:key.GetValue("") as string;if(path!=null&&File.Exists(path))return path;}
    foreach(var location in new[]{Environment.SpecialFolder.ProgramFiles,Environment.SpecialFolder.ProgramFilesX86,Environment.SpecialFolder.LocalApplicationData}){string path=Path.Combine(Environment.GetFolderPath(location),"Google","Chrome","Application","chrome.exe");if(File.Exists(path))return path;}
    return null;
  }
  void OpenChrome(string url){string chrome=ChromePath();if(chrome==null){MessageBox.Show("برای افزونه، Google Chrome لازم است. پس از نصب Chrome، این مرحله را دوباره باز کن.","Chrome پیدا نشد");return;}Process.Start(new ProcessStartInfo(chrome,url){UseShellExecute=true});}
  void ShowExtensionGuide(){
    Controls.Clear();Height=510;Text="رادار نصب شد · فقط یک‌بار اتصال افزونه";
    var title=new Label{Text="رادار آماده است",Left=25,Top=24,Width=470,Height=36,Font=new System.Drawing.Font("Tahoma",16,System.Drawing.FontStyle.Bold),ForeColor=System.Drawing.Color.FromArgb(105,80,218)};
    var text=new Label{Text="پنل و سرویس‌ها خودکار اجرا می‌شوند. فقط نصب اول افزونه در Chrome\nبه تأیید شما نیاز دارد؛ بعداً فقط روی میان‌بر رادار دابل‌کلیک کنید.",Left=25,Top=70,Width=470,Height=56};
    var step1=new Button{Text="۱. بازکردن صفحهٔ افزونه‌های Chrome",Left=25,Top=137,Width=470,Height=40,BackColor=System.Drawing.Color.FromArgb(30,41,59),ForeColor=System.Drawing.Color.White,FlatStyle=FlatStyle.Flat};step1.Click+=(s,e)=>OpenChrome("chrome://extensions/");
    var step2=new Label{Text="۲. Developer mode را روشن کنید و Load unpacked را بزنید.\nمسیر زیر را کپی و در پنجرهٔ انتخاب پوشه وارد کنید؛ Select Folder را بزنید.",Left=25,Top=192,Width=470,Height=58,ForeColor=System.Drawing.Color.FromArgb(203,213,225)};
    var path=new TextBox{Text=Path.Combine(root,"extension"),ReadOnly=true,Left=25,Top=257,Width=360,Height=32,RightToLeft=RightToLeft.No,BackColor=System.Drawing.Color.FromArgb(15,23,42),ForeColor=System.Drawing.Color.FromArgb(226,232,240)};
    var copy=new Button{Text="کپی مسیر",Left=395,Top=254,Width=100,Height=34,BackColor=System.Drawing.Color.FromArgb(30,41,59),ForeColor=System.Drawing.Color.White,FlatStyle=FlatStyle.Flat};copy.Click+=(s,e)=>{try{Clipboard.SetText(path.Text);copy.Text="کپی شد";}catch{path.Focus();path.SelectAll();}};
    var note=new Label{Text="اگر رادار قبلاً نصب بوده، همان افزونه را Reload کنید.\nکد یا کلید اتصال لازم نیست؛ مرحلهٔ بعد اتصال را خودش انجام می‌دهد.",Left=25,Top=307,Width=470,Height=53,ForeColor=System.Drawing.Color.FromArgb(148,163,184)};
    var connect=new Button{Text="۳. نصب کردم؛ اتصال خودکار به اپ ویندوز",Left=25,Top=371,Width=470,Height=43,BackColor=System.Drawing.Color.FromArgb(99,102,241),ForeColor=System.Drawing.Color.White,FlatStyle=FlatStyle.Flat};
    connect.Click+=async(s,e)=>{
      connect.Enabled=false;connect.Text="در حال آماده‌سازی پنل…";
      try{
        if(!IsRunning())Process.Start(new ProcessStartInfo(Path.Combine(root,"LeadRadar.exe")){WorkingDirectory=root,UseShellExecute=true});
        bool ready=false;
        for(int n=0;n<60;n++){
          ready=await Task.Run(()=>{try{var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:4300/api/health");request.Timeout=800;request.Proxy=null;using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd().Contains("\"service\":\"lead-radar\"");}catch{return false;}});
          if(ready)break;await Task.Delay(400);
        }
        if(!ready)throw new Exception("پنل هنوز آماده نیست؛ گزارش اجرا را از آیکون کنار ساعت بررسی و دوباره تلاش کنید.");
        if(ChromePath()==null)throw new Exception("برای اتصال افزونه، Google Chrome باید نصب باشد.");
        OpenChrome("http://127.0.0.1:4300/?setup=guided");Close();
      }catch(Exception error){MessageBox.Show(error.Message,"اتصال کامل نشد");connect.Enabled=true;connect.Text="۳. نصب کردم؛ اتصال خودکار به پنل";}
    };
    var later=new Button{Text="بعداً؛ نصب تمام است",Left=25,Top=425,Width=470,Height=30,FlatStyle=FlatStyle.Flat,BackColor=System.Drawing.Color.FromArgb(15,23,42),ForeColor=System.Drawing.Color.FromArgb(148,163,184)};later.Click+=(s,e)=>Close();
    Controls.AddRange(new Control[]{title,text,step1,step2,path,copy,note,connect,later});
  }
  void Shortcut(object shell,string path){dynamic shortcut=shell.GetType().InvokeMember("CreateShortcut",BindingFlags.InvokeMethod,null,shell,new object[]{path});shortcut.TargetPath=Path.Combine(root,"LeadRadar.exe");shortcut.WorkingDirectory=root;shortcut.Description="Lead Radar - Local panel";shortcut.Save();}
}
