using System;
using System.IO;
using System.Net;
class FetchUpdate {
  static bool Allowed(Uri uri,bool initial){return uri.Scheme=="https"&&uri.Port==443&&uri.UserInfo==""&&uri.Fragment==""&&((uri.Host=="github.com"&&uri.AbsolutePath.StartsWith("/adib-rahamani-dev/lead-radar-releases/releases/"))||(!initial&&(uri.Host=="release-assets.githubusercontent.com"||uri.Host=="objects.githubusercontent.com")));}
  static int Main(string[] args){try{
    if(args.Length!=3)return 2;Uri uri=new Uri(args[0]);if(!Allowed(uri,true))throw new Exception("Source not allowed");
    long maximum=long.Parse(args[2]);if(maximum<1||maximum>150000000)throw new Exception("Invalid size limit");
    ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
    for(int hop=0;hop<6;hop++){
      var request=(HttpWebRequest)WebRequest.Create(uri);request.AllowAutoRedirect=false;request.Timeout=90000;request.ReadWriteTimeout=90000;request.UserAgent="LeadRadarUpdater";
      using(var response=(HttpWebResponse)request.GetResponse()){
        int code=(int)response.StatusCode;
        if(code>=300&&code<400){uri=new Uri(uri,response.Headers["Location"]);if(!Allowed(uri,false))throw new Exception("Redirect not allowed");continue;}
        if(code!=200||response.ContentLength>maximum)throw new Exception("Invalid response or size");
        using(var source=response.GetResponseStream())using(var target=new FileStream(args[1],FileMode.CreateNew)){
          var buffer=new byte[65536];long bytes=0;int count;while((count=source.Read(buffer,0,buffer.Length))>0){bytes+=count;if(bytes>maximum)throw new Exception("Download too large");target.Write(buffer,0,count);}
        }return 0;
      }
    }throw new Exception("Too many redirects");
  }catch(Exception error){Console.Error.WriteLine("Download failed: "+error.GetType().Name);return 1;}}
}
