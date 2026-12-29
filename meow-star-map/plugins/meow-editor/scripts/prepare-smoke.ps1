#requires -Version 7
param([string]$HostRepo=(Join-Path $PSScriptRoot '../../../C盘清理/.work/host301'))
$ErrorActionPreference='Stop'
$client=(Resolve-Path -LiteralPath (Join-Path $HostRepo 'meow-star-map')).Path
$package=Get-Content -LiteralPath (Join-Path $client 'package.json') -Raw | ConvertFrom-Json
if($package.name -cne 'meow-star-map' -or $package.version -cne '3.0.1'){
  throw "插件验收仅支持喵星图 3.0.1。当前为 $($package.name) $($package.version)"
}
foreach($item in @('out/main/index.js','node_modules/electron/dist/electron.exe',
    'plugins/nikki-decoder-plugin/dist/background.js','scripts/sign-plugin.mjs','src/main/plugins/installer.ts')){
  if(-not (Test-Path -LiteralPath (Join-Path $client $item) -PathType Leaf)){
    throw "喵星图 3.0.1 测试宿主缺少 $item"
  }
}
$env:MEOW_HOST_CLIENT_DIR=$client
Write-Output "当前会话的喵星图 3.0.1 测试宿主为 $client"
