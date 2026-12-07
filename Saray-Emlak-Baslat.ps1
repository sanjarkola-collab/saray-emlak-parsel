param(
    [ValidateSet("", "local", "internet", "saas")]
    [string]$Mode = ""
)

$ErrorActionPreference = "Stop"
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SaasDir = "C:\Users\sence\.gemini\antigravity\scratch\parsel-pro-saas"
$Port = 8080

function Get-LanIp {
    try {
        $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
            Select-Object -First 1 -ExpandProperty IPAddress
        return $ip
    } catch {
        return $null
    }
}

function Start-NodeServer {
    param([int]$ListenPort = 8080)
    $existing = Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Host "[OK] Port $ListenPort zaten dinlemede." -ForegroundColor Green
        return $null
    }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "node"
    $psi.Arguments = "`"$ProjectDir\server\gemini-server.mjs`""
    $psi.WorkingDirectory = $ProjectDir
    $psi.UseShellExecute = $false
    $proc = [System.Diagnostics.Process]::Start($psi)
    Start-Sleep -Seconds 2
    return $proc
}

function Open-Tunnel {
    param([int]$TargetPort = 8080)
    Write-Host ""
    Write-Host ">>> Public HTTPS Tunel aciliyor (Ctrl+C ile durdurabilirsiniz)..." -ForegroundColor Cyan

    $cf = Get-Command "cloudflared" -ErrorAction SilentlyContinue
    if ($cf) {
        Write-Host "    Saglayici: Cloudflare Quick Tunnel (trycloudflare.com)" -ForegroundColor Yellow
        & $cf.Source "tunnel" "--url" "http://127.0.0.1:$TargetPort"
        return
    }

    $npx = Get-Command "npx.cmd" -ErrorAction SilentlyContinue
    if (-not $npx) { $npx = Get-Command "npx" -ErrorAction SilentlyContinue }
    if ($npx) {
        Write-Host "    Saglayici: npx cloudflared (trycloudflare.com)" -ForegroundColor Yellow
        & $npx.Source "-y" "cloudflared" "tunnel" "--url" "http://127.0.0.1:$TargetPort"
        if ($LASTEXITCODE -eq 0) { return }
    }

    $ssh = Get-Command "ssh" -ErrorAction SilentlyContinue
    if ($ssh) {
        Write-Host "    Saglayici: SSH Tunnel (localhost.run)" -ForegroundColor Yellow
        & $ssh.Source "-o" "StrictHostKeyChecking=no" "-R" "80:127.0.0.1:$TargetPort" "nokey@localhost.run"
        return
    }

    $ngrok = Get-Command "ngrok" -ErrorAction SilentlyContinue
    if ($ngrok) {
        Write-Host "    Saglayici: ngrok" -ForegroundColor Yellow
        & $ngrok.Source "http" "$TargetPort"
        return
    }

    Write-Host "[HATA] cloudflared, ssh veya ngrok bulunamadi." -ForegroundColor Red
}

Clear-Host
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  SARAY EMLAK GAYRIMENKUL - PARSEL & GIS PLATFORMU BASLATICI" -ForegroundColor White
Write-Host "  Yetki Belge No: 0500073  |  Tel: (358) 212 25 05" -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Cyan

if (-not $Mode) {
    Write-Host ""
    Write-Host "  [1] Yerel & Ag Modu (Hizli Baslat - Port $Port)" -ForegroundColor Green
    Write-Host "  [2] Internete Ac (Canli Public HTTPS Tunel + Tarayici)" -ForegroundColor Yellow
    Write-Host "  [3] Next.js 15 Pro SaaS Baslat (parsel-pro-saas - Port 3000)" -ForegroundColor Cyan
    Write-Host "  [4] Cikis" -ForegroundColor DarkGray
    Write-Host ""
    $choice = Read-Host "Seciminiz (1-4)"
    switch ($choice) {
        "1" { $Mode = "local" }
        "2" { $Mode = "internet" }
        "3" { $Mode = "saas" }
        default { exit 0 }
    }
}

$lanIp = Get-LanIp

if ($Mode -eq "local") {
    $proc = Start-NodeServer -ListenPort $Port
    Write-Host ""
    Write-Host "Yerel Adres : http://127.0.0.1:$Port/harita.html" -ForegroundColor Green
    if ($lanIp) {
        Write-Host "Ag (LAN)    : http://${lanIp}:$Port/harita.html" -ForegroundColor Green
    }
    Start-Process "http://127.0.0.1:$Port/harita.html"
    if ($proc) {
        Write-Host "`nSunucu calisiyor. Kapatmak icin pencereyi kapatin veya Ctrl+C yapin." -ForegroundColor Gray
        $proc.WaitForExit()
    } else {
        Read-Host "Devam etmek icin Enter'a basin"
    }
}
elseif ($Mode -eq "internet") {
    $proc = Start-NodeServer -ListenPort $Port
    Write-Host "Yerel Adres : http://127.0.0.1:$Port/harita.html" -ForegroundColor Green
    if ($lanIp) {
        Write-Host "Ag (LAN)    : http://${lanIp}:$Port/harita.html" -ForegroundColor Green
    }
    Start-Process "http://127.0.0.1:$Port/harita.html"
    try {
        Open-Tunnel -TargetPort $Port
    } finally {
        if ($proc -and -not $proc.HasExited) { $proc.Kill() }
    }
}
elseif ($Mode -eq "saas") {
    if (-not (Test-Path $SaasDir)) {
        Write-Host "[HATA] $SaasDir bulunamadi." -ForegroundColor Red
        exit 1
    }
    Set-Location $SaasDir
    Start-Process "http://127.0.0.1:3000"
    if (Test-Path "$SaasDir\.next") {
        & npm run start -- -p 3000 -H 0.0.0.0
    } else {
        & npm run dev -- -p 3000 -H 0.0.0.0
    }
}
