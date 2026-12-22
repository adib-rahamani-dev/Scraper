using System;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using System.Text.RegularExpressions;
class ExtractUpdate {
  static int Main(string[] args){try{
    if(args.Length!=2)return 2;
    string destination=Path.GetFullPath(args[1]);
    if(Directory.Exists(destination))throw new Exception("Target already exists");
    using(var archive=ZipFile.OpenRead(args[0])){
      long total=0;var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      if(archive.Entries.Count>50000)throw new Exception("Too many entries");
      foreach(var entry in archive.Entries){
        string name=entry.FullName.Replace('\\','/').TrimEnd('/');
        if(name.Length==0)continue;
        if(name.StartsWith("/")||name.IndexOf(':')>=0||name.IndexOf('\0')>=0)throw new Exception("Invalid name");
        foreach(string part in name.Split('/'))if(part==""||part=="."||part==".."||part.EndsWith(".")||part.EndsWith(" ")||Regex.IsMatch(part,@"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)",RegexOptions.IgnoreCase))throw new Exception("Invalid path");
        string path=Path.GetFullPath(Path.Combine(destination,name));
        if(!path.StartsWith(destination+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)||!names.Add(name))throw new Exception("Unsafe or duplicate entry");
        if(((entry.ExternalAttributes>>16)&0xF000)==0xA000)throw new Exception("Symlinks are not allowed");
        total+=entry.Length;if(total>1500000000L||entry.Length>300000000L)throw new Exception("Archive too large");
      }
      Directory.CreateDirectory(destination);
      long writtenTotal=0;
      var buffer=new byte[65536];
      foreach(var entry in archive.Entries){
        if(entry.FullName.EndsWith("/")||entry.FullName.EndsWith("\\"))continue;
        string path=Path.GetFullPath(Path.Combine(destination,entry.FullName.Replace('/',Path.DirectorySeparatorChar).Replace('\\',Path.DirectorySeparatorChar)));
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        long entryWritten=0;
        using(var input=entry.Open())using(var output=new FileStream(path,FileMode.CreateNew)){
          int count;
          while((count=input.Read(buffer,0,buffer.Length))>0){
            entryWritten+=count;writtenTotal+=count;
            if(entryWritten>300000000L||writtenTotal>1500000000L)throw new Exception("Archive uncompressed size exceeded limit");
            output.Write(buffer,0,count);
          }
        }
      }
    }return 0;
  }catch(Exception error){Console.Error.WriteLine(error.Message);return 1;}}
}
