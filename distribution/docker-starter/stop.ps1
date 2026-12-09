$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
& docker compose stop
if ($LASTEXITCODE -ne 0) { throw '停止失败，请检查Docker是否运行。' }
Write-Host '已停止。配置与数据仍保存在Docker卷中。'
