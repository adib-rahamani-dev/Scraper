param([string]$AppPath,[string]$ZipPath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($AppPath,$ZipPath,[System.IO.Compression.CompressionLevel]::Fastest,$false)
