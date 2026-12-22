using System;
using System.Diagnostics;
using System.IO;
using System.Web.Script.Serialization;
class NativeHost {
  static int Main(string[] args){
    try{
      string root=AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);
      string selected=File.ReadAllText(Path.Combine(root,"current-app.txt")).Trim();
      if(selected=="STUB"||selected.Length==0)return 4;
      string app=Path.GetFullPath(Path.Combine(root,"apps",selected));
      if(!app.StartsWith(Path.GetFullPath(Path.Combine(root,"apps"))+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))return 2;
      var config=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(Path.Combine(app,"update-public.json")));
      if(args.Length==0||args[0]!="chrome-extension://"+config["extensionId"]+"/")return 3;
      var start=new ProcessStartInfo(Path.Combine(app,"runtime","node.exe"),"\""+Path.Combine(app,"server/src/server/native-updater.js")+"\""){WorkingDirectory=app,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
      start.EnvironmentVariables["LEAD_RADAR_INSTALL_ROOT"]=root;
      start.EnvironmentVariables["LEAD_RADAR_LICENSE_DIR"]=Path.Combine(root,"data");
      start.EnvironmentVariables["NODE_NO_WARNINGS"]="1";
      start.EnvironmentVariables["NODE_USE_ENV_PROXY"]="1";
      using(var process=Process.Start(start)){
        var input=System.Threading.Tasks.Task.Run(()=>{Console.OpenStandardInput().CopyTo(process.StandardInput.BaseStream);process.StandardInput.Close();});
        process.ErrorDataReceived+=(s,e)=>{};process.BeginErrorReadLine();
        process.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput());process.WaitForExit();return process.ExitCode;
      }
    }catch{return 1;}
  }
}
