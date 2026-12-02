# Lost & Found website + Firebase emulators (Auth + Firestore) start karta hai
# aur browser me kholta hai.
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = (Get-Command python -ErrorAction SilentlyContinue).Source

# --- 1. Firebase emulators (agar abhi chal nahi rahe) ---------------------
$authUp   = Get-NetTCPConnection -LocalPort 9099 -State Listen -ErrorAction SilentlyContinue
$fireUp   = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue
if (-not ($authUp -and $fireUp)) {
    $jre = @(
        "$env:LOCALAPPDATA\Temp\opencode\jre21\jdk-21.0.13.1+2-jre",
        "$env:JAVA_HOME"
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) } | Select-Object -First 1

    if ($jre -and (Get-Command firebase -ErrorAction SilentlyContinue)) {
        $env:JAVA_HOME = $jre
        $env:Path = "$jre\bin;$env:Path"

        # Data persist: export on exit, import on next start (agar pehle se data hai).
        $edm = Join-Path $dir 'emulator-data'
        $fbArgs = @('emulators:start', '--only', 'auth,firestore,storage', '--project', 'demo-lost-found', '--export-on-exit', $edm)
        if (Test-Path (Join-Path $edm 'firebase-export-metadata.json')) { $fbArgs += @('--import', $edm) }

        Start-Process -FilePath 'firebase' -ArgumentList $fbArgs -WorkingDirectory $dir -WindowStyle Hidden
        Write-Host "Firebase emulators starting (Auth :9099, Firestore :8080)..."
        Start-Sleep -Seconds 8
    } else {
        Write-Warning "Firebase emulators start nahi ho paye (java/firebase nahi mila). Site local mode me chalegi."
    }
}

# --- 2. Python server -----------------------------------------------------
if (-not (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue)) {
    if (-not $py) { Write-Error "Python nahi mila."; exit 1 }
    Start-Process -FilePath $py -ArgumentList ('"' + (Join-Path $dir 'app.py') + '"') `
        -WorkingDirectory $dir -WindowStyle Hidden
    Start-Sleep -Seconds 2
}

Start-Sleep -Seconds 1
Start-Process 'http://127.0.0.1:8000'
