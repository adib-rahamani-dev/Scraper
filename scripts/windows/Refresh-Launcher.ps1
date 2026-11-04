param([string]$ReleasePath)
$ErrorActionPreference='Stop'
$release=(Resolve-Path -LiteralPath $ReleasePath).Path
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$app=Join-Path $release 'payload'
$launcher=Join-Path $app 'LeadRadar.exe'
$launcherSource=Join-Path $repo 'scripts\windows\Launcher.cs'
$assembly=Join-Path $release 'AssemblyInfo.cs'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:Microsoft.CSharp.dll "/out:$launcher" $launcherSource $assembly
if($LASTEXITCODE -ne 0){throw 'Launcher compile failed'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$archive=[System.IO.Compression.ZipFile]::Open((Join-Path $release 'payload.zip'),[System.IO.Compression.ZipArchiveMode]::Update)
try{$entry=$archive.GetEntry('LeadRadar.exe');if($entry){$entry.Delete()};[void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,(Join-Path $app 'LeadRadar.exe'),'LeadRadar.exe',[System.IO.Compression.CompressionLevel]::Optimal)}finally{$archive.Dispose()}
$zip=Join-Path $release 'payload.zip'
$installer=Join-Path $release 'LeadRadar-Setup-3.0.0-x64.exe'
$setupSource=Join-Path $repo 'scripts\windows\Setup.cs'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:Microsoft.CSharp.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/resource:$zip,payload.zip" "/out:$installer" $setupSource $assembly
if($LASTEXITCODE -ne 0){throw 'Installer compile failed'}
