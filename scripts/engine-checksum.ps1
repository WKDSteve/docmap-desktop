# Dot-sourced by build-install.ps1: the downloaded engine files are checked against the SHA256SUMS of the release,
# the same check as .github/actions/engine-sidecar/stage.sh makes in CI. Works in Windows PowerShell 5.1 and pwsh.

# Throws unless every file of $Names in $Dir has a line "<sha256>  <name>" in $Dir\SHA256SUMS that matches it.
function Assert-EngineChecksum([string] $Dir, [string[]] $Names) {
    $lines = Get-Content -LiteralPath (Join-Path $Dir 'SHA256SUMS')
    foreach ($name in $Names) {
        $want = $null
        foreach ($line in $lines) {
            if ($line -match '^([0-9A-Fa-f]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -ceq $name) {
                $want = $Matches[1]
                break
            }
        }
        if (-not $want) { throw "SHA256SUMS of the release has no line for $name" }
        $have = (Get-FileHash -LiteralPath (Join-Path $Dir $name) -Algorithm SHA256).Hash
        if ($have -ne $want) { throw "$name does not match SHA256SUMS of the release: nothing was replaced" }
    }
}
