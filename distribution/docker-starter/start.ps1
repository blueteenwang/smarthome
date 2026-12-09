param([ValidateRange(1,65535)][int]$Port=8090)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw '请先安装并启动 Docker Desktop。' }
& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker尚未启动或账号无权访问。' }
& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw '需要Docker Compose v2。' }
$env:HOMESENSE_PORT=[string]$Port
Write-Host '首次启动会下载镜像并自动构建，请保持网络连接。'
& docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw '启动失败，请检查网络或端口占用；可用 -Port 18090 改端口。' }
$ready=$false
for ($attempt=0;$attempt -lt 60;$attempt++) {
  & docker compose exec -T homesense curl -fsS --max-time 2 http://127.0.0.1:8090/healthz *> $null
  if ($LASTEXITCODE -eq 0) { $ready=$true;break }
  Start-Sleep -Seconds 2
}
if (-not $ready) { throw '应用尚未就绪，请查看 docker compose logs --tail 60，分享日志前去除私有信息。' }
$entry='/'
$setupJson = & docker compose exec -T homesense curl -fsS --max-time 5 http://127.0.0.1:8090/api/auth/setup-status
if ($LASTEXITCODE -ne 0) { throw '无法读取初始化状态，请检查容器日志后重试。' }
$setup = $setupJson | ConvertFrom-Json
if ($setup.needsSetup -eq $true) {
  $entry='/setup'
  & docker compose logs --no-log-prefix homesense | Select-String '^首次初始化码：' | Select-Object -Last 1 | ForEach-Object { Write-Host $_.Line }
} else { Write-Host '已有管理员，请使用原账号登录；未连接HA可访问/setup继续。' }
Write-Host "已启动：http://localhost:$Port$entry"
Write-Host 'NAS访问时把localhost替换为NAS地址。'
Start-Process "http://localhost:$Port$entry"
