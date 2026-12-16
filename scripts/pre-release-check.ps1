$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$scriptsDir = Join-Path $repoRoot "scripts"

Write-Host "Running pre-release checks from '$repoRoot'..."

# 1) Syntax checks
$syntaxFailures = @()
$scriptFiles = Get-ChildItem -LiteralPath $scriptsDir -Filter *.mjs -File | Sort-Object Name

foreach ($file in $scriptFiles) {
	& node --check $file.FullName | Out-Null
	if ($LASTEXITCODE -ne 0) {
		$syntaxFailures += $file.FullName
	}
}

Write-Host ("Syntax check: {0}/{1} passed" -f ($scriptFiles.Count - $syntaxFailures.Count), $scriptFiles.Count)
if ($syntaxFailures.Count -gt 0) {
	foreach ($failure in $syntaxFailures) {
		Write-Host ("  FAIL {0}" -f (Resolve-Path -Relative $failure)) -ForegroundColor Red
	}
	throw "Syntax checks failed."
}

# 2) Validate locale JSON without requiring matching translation keys.
$langDir = Join-Path $repoRoot "lang"
$localeFiles = Get-ChildItem -LiteralPath $langDir -Filter *.json -File | Sort-Object Name
foreach ($localeFile in $localeFiles) {
	try {
		Get-Content -LiteralPath $localeFile.FullName -Raw | ConvertFrom-Json | Out-Null
	} catch {
		throw "Unable to parse JSON at '$($localeFile.FullName)': $($_.Exception.Message)"
	}
}
Write-Host ("Locale JSON: {0}/{0} passed" -f $localeFiles.Count)

Write-Host ""
Write-Host "Pre-release checks passed." -ForegroundColor Green
