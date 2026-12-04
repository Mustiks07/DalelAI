#requires -version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Start', 'Prepare', 'PrepareVoice', 'Check', 'Batch', 'Evaluate')][string]$Action = 'Start',
    [ValidateSet('RTX3050', 'CPU')][string]$Device = 'RTX3050',
    [string]$DataDir = 'data',
    [string]$ModelStore = $env:OLLAMA_MODELS,
    [string]$OllamaUrl = 'http://127.0.0.1:11434',
    [ValidateRange(1, 65535)][int]$Port = 8070,
    [ValidateSet('A', 'B', 'C')][string]$Mode = 'C',
    [string]$Questions,
    [string]$Gold,
    [string]$Out,
    [switch]$Resume
)

$ErrorActionPreference = 'Stop'
$runner = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$pythonArgs = @('-3')
if (-not $runner) {
    $runner = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $pythonArgs = @()
}
if (-not $runner) { Write-Error 'Install Python 3.11 or newer and reopen PowerShell.'; exit 1 }

Push-Location -LiteralPath $PSScriptRoot
try {
    & $runner.Source @pythonArgs -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.11 or newer is required.' }
    if ($Action -eq 'PrepareVoice') {
        & $runner.Source @pythonArgs -X utf8 -m dalel.voice_setup --data $DataDir
        exit $LASTEXITCODE
    }
    $entry = if ($Action -eq 'Evaluate') { 'evaluation.windows_evaluate' } else { 'dalel.windows' }
    $options = @('-X', 'utf8', '-m', $entry, $Action.ToLowerInvariant(), '--device', $Device, '--port', $Port,
        '--data', $DataDir, '--ollama-url', $OllamaUrl, '--mode', $Mode)
    if ($ModelStore) { $options += @('--model-store', $ModelStore) }
    if ($Questions) { $options += @('--questions', $Questions) }
    if ($Gold) { $options += @('--gold', $Gold) }
    if ($Out) { $options += @('--out', $Out) }
    if ($Resume) { $options += '--resume' }
    & $runner.Source @pythonArgs @options
    $exitCode = $LASTEXITCODE
} finally { Pop-Location }
exit $exitCode
