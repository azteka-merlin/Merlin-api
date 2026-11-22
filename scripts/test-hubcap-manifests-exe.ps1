$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe'
$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
$directory = Join-Path $temporaryRoot ('merlin-credential-tests-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $directory | Out-Null
try {
  $source = Join-Path $PSScriptRoot 'manifest-credential-store.cs'
  $tests = Join-Path $PSScriptRoot 'tests/manifest-credential-store.test.cs'
  $output = Join-Path $directory 'CredentialTests.exe'
  & $compiler /nologo /target:exe /r:System.Security.dll "/out:$output" $source $tests
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar os testes de credenciais.' }
  & $output
  if ($LASTEXITCODE -ne 0) { throw 'Falha nos testes de credenciais.' }
  & (Join-Path $PSScriptRoot 'build-hubcap-manifests-exe.ps1') -OutputFile (Join-Path $directory 'Merlin-Manifests.exe')
} finally {
  $resolvedDirectory = [IO.Path]::GetFullPath($directory)
  if ([IO.Path]::GetDirectoryName($resolvedDirectory) -ne $temporaryRoot -or
      -not [IO.Path]::GetFileName($resolvedDirectory).StartsWith('merlin-credential-tests-')) {
    throw 'Diretório temporário inválido.'
  }
  Remove-Item -LiteralPath $resolvedDirectory -Recurse -Force
}
