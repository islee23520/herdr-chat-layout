# PowerShell 7 on Windows. Invoke only for Codex Companion's SessionEnd.
param(
    [Parameter(Mandatory)][string]$Node,
    [Parameter(Mandatory)][string]$Hook,
    [string]$LogDirectory = "$PSScriptRoot/logs"
)
$ErrorActionPreference = 'Stop'
# Only these short-lived hook processes compete with background work.
# Codex enforces the same SessionEnd deadline regardless of CPU contention.
try { [Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'AboveNormal' } catch { }
$start = ([DateTimeOffset][Diagnostics.Process]::GetCurrentProcess().StartTime).ToUnixTimeMilliseconds()
$buffer = [IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($buffer)
$bytes = $buffer.ToArray()
$session = ''
function Write-EndRecord([string]$phase, $code) {
    try {
        $now = [DateTimeOffset]::UtcNow
        $record = [ordered]@{
            event = 'SessionEnd'
            phase = $phase
            session_id = $session
            pid = $PID
            start_ms = $start
            elapsed_ms = $now.ToUnixTimeMilliseconds() - $start
            exit_code = $code
        } | ConvertTo-Json -Compress
        [void][IO.Directory]::CreateDirectory($LogDirectory)
        $file = [IO.Path]::Combine($LogDirectory, "end-$start-$PID.jsonl")
        [IO.File]::AppendAllText($file, $record + [Environment]::NewLine)
    } catch {
        [Console]::Error.WriteLine('Could not write SessionEnd timing.')
    }
}

$rc = 1
$child = [Diagnostics.Process]::new()
try {
    $child.StartInfo.FileName = $Node
    $child.StartInfo.UseShellExecute = $false
    $child.StartInfo.RedirectStandardInput = $true
    $child.StartInfo.ArgumentList.Add($Hook)
    $child.StartInfo.ArgumentList.Add('SessionEnd')
    [void]$child.Start()
    try { $child.PriorityClass = 'AboveNormal' } catch { }
    try {
        $child.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    } finally {
        $child.StandardInput.Close()
    }
    # Parse metadata while Node is already running.
    try {
        $id = ([Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json -AsHashtable).session_id
        if ($id -is [string] -and $id -match '^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$') {
            $session = $id
        }
    } catch { } # Forward even malformed input to the original hook.
    Write-EndRecord 'start' $null
    $child.WaitForExit()
    $rc = $child.ExitCode
} finally {
    $child.Dispose()
    Write-EndRecord 'finish' $rc
}
exit $rc
