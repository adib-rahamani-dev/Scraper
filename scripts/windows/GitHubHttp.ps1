$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$requestData=[Console]::In.ReadToEnd() | ConvertFrom-Json
$headers=@{Authorization=('Bearer '+$requestData.token);Accept='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28';'User-Agent'='LeadRadarRelease'}
try {
  if($requestData.upload){
    $result=Invoke-RestMethod -Uri $requestData.url -Method Post -Headers $headers -ContentType 'application/octet-stream' -InFile $requestData.upload -TimeoutSec 300
  }else{
    $parameters=@{Uri=('https://api.github.com'+$requestData.path);Method=$requestData.method;Headers=$headers;TimeoutSec=30}
    if($null -ne $requestData.body){$parameters.Body=$requestData.body;$parameters.ContentType='application/json'}
    $result=Invoke-RestMethod @parameters
  }
  ConvertTo-Json -InputObject $result -Depth 20 -Compress
}catch {
  $status=0
  if($_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode}
  ConvertTo-Json -InputObject @{errorStatus=$status} -Compress
}
