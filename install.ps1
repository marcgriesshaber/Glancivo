#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$expected = '3a861c5482999c3dc3544fa3b18b71710458735aa436a3224d1922c593ea2e01'
$raw = 'https://raw.githubusercontent.com/marcgriesshaber/Glancivo'

if ($expected -cnotmatch '^[0-9a-f]{64}$') {
    throw 'Installer bootstrap SHA256 has not been pinned.'
}

# Python's Windows launchers can otherwise install a runtime during discovery.
Write-Host 'Glancivo: checking for Python 3.10+...'
$autoInstall = $env:PYTHON_MANAGER_AUTOMATIC_INSTALL
$allowInstall = $env:PYLAUNCHER_ALLOW_INSTALL
$alwaysInstall = $env:PYLAUNCHER_ALWAYS_INSTALL
$python = $null
try {
    $env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'
    $env:PYLAUNCHER_ALLOW_INSTALL = $null
    $env:PYLAUNCHER_ALWAYS_INSTALL = $null
    foreach ($candidate in 'py', 'python3', 'python') {
        $command = Get-Command $candidate -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $command) { continue }
        Write-Host "Glancivo: probing $candidate (up to 5 seconds)..."
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = $command.Source
        $start.Arguments = '-I -X utf8 -c "import sys; sys.exit(1) if sys.version_info < (3, 10) else print(sys.executable)"'
        if ($candidate -eq 'py') { $start.Arguments = '-3 ' + $start.Arguments }
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardInput = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.StandardOutputEncoding = [Text.Encoding]::UTF8
        $process = $null
        try {
            $clock = [Diagnostics.Stopwatch]::StartNew()
            $process = [Diagnostics.Process]::Start($start)
            $process.StandardInput.Close()
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            if (-not ([Threading.Tasks.Task]::WaitAll(@($stdout, $stderr), 5000) -and
                      $process.WaitForExit([Math]::Max(0, 5000 - $clock.ElapsedMilliseconds)))) {
                Write-Warning "Python probe timed out: $candidate. Trying the next candidate."
                continue
            }
            $probe = $stdout.Result.TrimEnd("`r", "`n")
            if ($process.ExitCode -eq 0 -and $probe -and (Test-Path -LiteralPath $probe -PathType Leaf)) {
                $python = $probe
                break
            }
        } catch {
            Write-Warning "Could not probe ${candidate}: $($_.Exception.GetBaseException().Message)"
        } finally {
            if ($process) {
                try { if (-not $process.HasExited) { $process.Kill() } } catch { }
                $process.Dispose()
            }
        }
    }
} finally {
    $env:PYTHON_MANAGER_AUTOMATIC_INSTALL = $autoInstall
    $env:PYLAUNCHER_ALLOW_INSTALL = $allowInstall
    $env:PYLAUNCHER_ALWAYS_INSTALL = $alwaysInstall
}
if (-not $python) { throw 'Python 3.10 or newer is required. Install it and run this launcher again.' }

Add-Type -AssemblyName System.Net.Http
$handler = New-Object Net.Http.HttpClientHandler
$handler.AllowAutoRedirect = $false
$client = [Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(30)
$client.MaxResponseContentBufferSize = 1MB
$sha256 = [Security.Cryptography.SHA256]::Create()
$bootstrap = $null
try {
    $bootstrap = [IO.Path]::GetTempFileName()
    $verified = $false
    # Keep a commit with the pinned bytes available before merge and during raw-cache skew.
    foreach ($ref in 'main', 'fcf5437a2fb71b8239462d30605ccea45b59f0f5') {
        Write-Host "Glancivo: downloading the installer bootstrap ($ref, up to 30 seconds)..."
        try {
            $download = $client.GetByteArrayAsync("$raw/$ref/scripts/release-install.py")
            if (-not $download.Wait(30000)) { throw 'Download timed out (30 seconds).' }
            $bytes = $download.Result
        } catch {
            Write-Warning "Bootstrap download failed (${ref}): $($_.Exception.GetBaseException().Message)"
            continue
        }
        if ([BitConverter]::ToString($sha256.ComputeHash($bytes)).Replace('-', '') -eq $expected) {
            [IO.File]::WriteAllBytes($bootstrap, $bytes)
            $verified = $true
            break
        }
        Write-Warning "Bootstrap SHA256 mismatch ($ref)."
    }
    if (-not $verified) { throw 'Could not download an installer bootstrap matching the pinned SHA256.' }

    Write-Host 'Glancivo: bootstrap verified; starting release setup...'
    # Keep the terminal attached for the release picker; flush output even when redirected.
    & $python -I -u $bootstrap @args
    # As a file, propagate the process exit code. Inline (irm | iex), leave the host open.
    if ($MyInvocation.MyCommand.CommandType -eq 'ExternalScript') { exit $LASTEXITCODE }
} finally {
    $sha256.Dispose()
    $client.Dispose()
    if ($bootstrap) { Remove-Item -LiteralPath $bootstrap -Force }
}
