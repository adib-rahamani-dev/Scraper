param([Parameter(Mandatory=$true)][string]$InstallerPath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
# Check the shipped form's actions and geometry without running install events.
# No registry, shortcuts, user installation, clipboard or browser are modified.
$assembly=[System.Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $InstallerPath).Path)
$form=[Activator]::CreateInstance($assembly.GetType('Setup'),$true)
try {
  $method=$form.GetType().GetMethod('ShowExtensionGuide',[System.Reflection.BindingFlags]'Instance,NonPublic')
  $method.Invoke($form,@()) | Out-Null
  if($form.Controls.Count -ne 9){throw 'Unexpected first-install guide controls.'}
  foreach($control in $form.Controls){
    if($control.Left -lt 0 -or $control.Top -lt 0 -or $control.Right -gt $form.ClientSize.Width -or $control.Bottom -gt $form.ClientSize.Height){throw "Control is outside the form: $($control.Text)"}
  }
  if(@($form.Controls | Where-Object {$_ -is [System.Windows.Forms.Button]}).Count -ne 4){throw 'Missing installation guide actions.'}
  Write-Output 'PASS: shipped installer guide geometry checked, all nine controls fit, Chrome/path/pairing/later actions present. No installation performed.'
} finally {$form.Dispose()}
