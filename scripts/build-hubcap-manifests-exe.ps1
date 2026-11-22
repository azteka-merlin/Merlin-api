param(
  [string]$OutputFile = (Join-Path $PSScriptRoot '../dist/Merlin-Manifests.exe')
)

$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
  throw 'O compilador do .NET Framework 4.x não foi encontrado.'
}

$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputFile)
New-Item -ItemType Directory -Path (Split-Path -Parent $outputPath) -Force | Out-Null
$source = Join-Path $PSScriptRoot 'hubcap-manifests-app.cs'
$script = Join-Path $PSScriptRoot 'download-hubcap-manifests.ps1'
& $compiler /nologo /target:winexe /optimize+ /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Security.dll `
  "/out:$outputPath" "/resource:$script,Merlin.DownloadHubcapManifests" $source (Join-Path $PSScriptRoot 'manifest-credential-store.cs')
if ($LASTEXITCODE -ne 0) { throw "Falha na compilação (código $LASTEXITCODE)." }
Write-Output $outputPath
