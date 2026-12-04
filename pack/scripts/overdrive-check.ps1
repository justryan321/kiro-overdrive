<#
  Kiro Overdrive setup check (Windows). Checks only the tools installed here. It changes nothing, except to
  remember which tools were installed, in .kiro\scripts\overdrive-tools (delete a line there if you remove a tool).
  Generated from app/public/data/entries.json by tools/build_checks.mjs. Don't edit by hand: run npm run sync.
    powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1                  every tool found here
    powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1 -Package starter  expect a whole package
    powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1 -Expect standup,handoff
  PASS: done. FAIL: broken, with the fix after "->" (exit 1). PENDING: a step to do in Kiro. INFO: optional.
#>
param([string]$Expect = '', [string]$Package = '', [string]$Repo = '.')
$S = @{ NF = 0 }
& {
$ErrorActionPreference = 'Continue'
if (-not (Test-Path -LiteralPath $Repo -PathType Container)) { Write-Host "Folder not found: $Repo"; $S.NF = 2; return }
$S.Root = (Resolve-Path -LiteralPath $Repo).Path; $S.NP = 0; $S.NF = 0; $S.NW = 0; $S.Done = @{}
function At([string]$p) { $sep = [IO.Path]::DirectorySeparatorChar; if ($p.StartsWith('~/')) { Join-Path $HOME ($p.Substring(2) -replace '/', $sep) } else { Join-Path $S.Root ($p -replace '/', $sep) } }
function Say($st, $t, $m, $f) {
  $line = '  {0,-8} {1}: {2}' -f $st, $t, $m
  if ($f -and $st -ne 'PASS') { $line += ' -> ' + $f }
  Write-Host $line
  switch ($st) { 'PASS' { $S.NP++ } 'FAIL' { $S.NF++ } 'PENDING' { $S.NW++ } }
}
function Once($k) { if ($S.Done.ContainsKey($k)) { return $false }; $S.Done[$k] = $true; return $true }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Run-Cmd([string]$cmd, [string[]]$a) { $p = @($cmd -split ' '); $rest = @($p | Select-Object -Skip 1) + $a; & $p[0] @rest }
function Py-Ok([string]$cmd) { try { Run-Cmd $cmd @('-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)') 2>$null | Out-Null; return ($LASTEXITCODE -eq 0) } catch { return $false } }
function Find-Py { if ($S.ContainsKey('Py')) { return $S.Py }; $S.Py = $null; foreach ($c in @('python', 'py -3', 'python3')) { if (Py-Ok $c) { $S.Py = $c; break } }; return $S.Py }
function Git-Path($name) {
  if (-not (Have git)) { return $null }
  $p = git -C $S.Root rev-parse --git-path $name 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $p) { return $null }
  if ([IO.Path]::IsPathRooted($p)) { $p } else { Join-Path $S.Root $p }
}
function Has-Bom($f) { $b = [IO.File]::ReadAllBytes($f); $b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF }
function C-File($t, $rel, $alt) {
  $f = At $rel
  if (-not (Test-Path -LiteralPath $f) -and $alt -and (Test-Path -LiteralPath (At $alt))) { $rel = $alt; $f = At $alt }
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { $also = ''; if ($alt) { $also = " (also looked in $alt)" }; Say FAIL $t "$rel is missing$also" "install $t again"; return }
  if ((Get-Item -LiteralPath $f).Length -eq 0) { Say FAIL $t "$rel is empty" "install $t again"; return }
  if ($rel -like '*.md') {
    if (Has-Bom $f) { Say FAIL $t "$rel starts with a byte-order mark, so Kiro can't read its front matter" "install $t again"; return }
    $lines = [IO.File]::ReadAllLines($f); $ok = $false
    if ($lines.Count -gt 0 -and $lines[0].Trim() -eq '---') {
      for ($i = 1; $i -lt $lines.Count; $i++) { if ($lines[$i].Trim() -eq '---') { break }; if ($lines[$i] -match '^inclusion:') { $ok = $true } }
    }
    if (-not $ok) { Say FAIL $t "$rel has no front matter with inclusion:, so Kiro won't load it" "install $t again"; return }
  }
  Say PASS $t "$rel installed"
}
function C-Hook($t, $rel, $alt) {
  $f = At $rel
  if (-not (Test-Path -LiteralPath $f -PathType Leaf) -and $alt) { $rel = $alt; $f = At $alt }
  if (-not (Test-Path -LiteralPath $f -PathType Leaf) -or (Get-Item -LiteralPath $f).Length -eq 0) { return }
  $name = Split-Path -Leaf $f; $bad = $null
  if (Has-Bom $f) { $bad = "starts with a byte-order mark" } else {
    try { $d = [IO.File]::ReadAllText($f) | ConvertFrom-Json } catch { $d = $null; $bad = "isn't valid JSON" }
    if (-not $bad) {
      $hooks = @($d.hooks)
      if (-not $d.version -or -not $d.hooks -or $hooks.Count -eq 0) { $bad = 'needs "version" and a "hooks" list' }
      else { foreach ($h in $hooks) {
        if (-not $h.name -or -not $h.action) { $bad = 'has a hook without a name or action'; break }
        if ($S.Triggers -notcontains $h.trigger) { $bad = "uses an unexpected trigger: $($h.trigger)"; break }
        if (($h.PSObject.Properties.Name -contains 'matcher') -and -not "$($h.matcher)".Trim()) { $bad = 'has an empty matcher'; break }
      } }
    }
  }
  if ($bad) { Say FAIL $t "$name $bad" "install $t again"; return }
  $off = @($hooks | Where-Object { $_.enabled -eq $false }).Count
  if ($off -eq 0) { Say PASS $t "$name hooks are valid and on" }
  else { Say PENDING $t "$off hook(s) in $name turned off" 'turn them on in the Kiro Hooks panel, or set "enabled": true' }
}
function C-Retired($t, $rel, $why) { if (Test-Path -LiteralPath (At $rel) -PathType Leaf) { Say FAIL $t "the old $rel is still there, so Kiro still loads it ($why)" "rename it to $(Split-Path -Leaf $rel).bak or delete it" } }
function C-Tool($t, $name, $need) {
  $st = 'FAIL'; if ($need -eq 'optional') { $st = 'INFO' }
  switch ($name) {
    'git' { if (Have git) { $v = ((git --version) -split ' ')[2]; if ($st -eq 'INFO') { Say INFO $t "git $v found (optional)" } else { Say PASS $t "git $v found" } } else { Say $st $t 'git not found' 'install git from https://git-scm.com/downloads' } }
    'python' { $py = Find-Py; if ($py) { $v = Run-Cmd $py @('-c', 'import platform; print(platform.python_version())'); if ($st -eq 'INFO') { Say INFO $t "Python $v found (optional)" } else { Say PASS $t "Python $v found" } } else { Say $st $t 'Python 3.8+ not found' 'install Python 3 from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then run this check again' } }
    'gh' { if (Have gh) { Say INFO $t 'GitHub CLI found (optional)' } else { Say INFO $t 'GitHub CLI not found (optional)' 'install it from https://cli.github.com for richer results' } }
    'openpyxl' { $py = Find-Py; $ok = $false; if ($py) { Run-Cmd $py @('-c', 'import openpyxl') 2>$null | Out-Null; $ok = ($LASTEXITCODE -eq 0) }; if ($ok) { Say INFO $t 'openpyxl found (optional)' } else { Say INFO $t 'openpyxl not found (optional)' 'python -m pip install openpyxl to read Excel formulas' } }
  }
}
function C-GitRepo($t) {
  if (-not (Have git)) { return }
  git -C $S.Root rev-parse --is-inside-work-tree 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { Say PASS $t "$($S.Root) is a git repo" } else { Say FAIL $t "$($S.Root) isn't a git repo" "run this from your repo's root folder" }
}
function C-GitHook($t) {
  $h = Git-Path 'hooks'; if (-not $h) { return }; $h = Join-Path $h 'pre-commit'
  $py = Find-Py; if (-not $py) { $py = 'python' }
  $has = Test-Path -LiteralPath $h -PathType Leaf
  if ($has -and (Select-String -LiteralPath $h -SimpleMatch 'kiro-overdrive guardian' -Quiet)) { Say PASS $t 'git pre-commit secret scan installed' }
  elseif ($has -and (Select-String -LiteralPath $h -SimpleMatch 'guardian.py' -Quiet)) { Say PASS $t "your pre-commit hook runs Guardian's secret scan" }
  elseif ($has) { Say FAIL $t "your own pre-commit hook doesn't run Guardian's secret scan" ('add this line near the top of ' + $h + ': ' + $py + ' "$(git rev-parse --show-toplevel)/.kiro/scripts/guardian.py" commit || exit 1') }
  else { Say FAIL $t 'git pre-commit secret scan not installed' "$py .kiro\scripts\guardian.py install-git-hook" }
}
function C-GuardianPy($t) {
  $f = At '.kiro/hooks/guardian-scan.json'; if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return }
  $m = [regex]::Match([IO.File]::ReadAllText($f), '"command"\s*:\s*"([^"]*?)\s+\.kiro[\\/]+scripts[\\/]+guardian\.py')
  if (-not $m.Success) { Say FAIL $t "couldn't find the Python command in guardian-scan.json" "install $t again"; return }
  $cmd = $m.Groups[1].Value
  if (Py-Ok $cmd) { Say PASS $t "Guardian's hooks run ""$cmd"", which is Python 3.8+" }
  else { $py = Find-Py; if (-not $py) { $py = 'a working Python command' }; Say FAIL $t "Guardian's hooks run ""$cmd"", which isn't Python 3.8+ on this machine" "install Python 3.8+, or change ""$cmd"" to $py in .kiro\hooks\guardian-scan.json" }
}
function C-GuardianSelftest($t) {
  $g = At '.kiro/scripts/guardian.py'; if (-not (Test-Path -LiteralPath $g -PathType Leaf)) { return }
  $py = Find-Py; if (-not $py) { return }
  Push-Location -LiteralPath $S.Root
  try { $out = (Run-Cmd $py @($g, 'selftest') 2>&1 | Out-String); $rc = $LASTEXITCODE } finally { Pop-Location }
  if ($out -match 'Guardian selftest:') {
    if ($rc -eq 0) { Say PASS $t 'scanner blocks a test secret and sudo, and allows git status' }
    else { $first = ($out -split "\r?\n" | Where-Object { $_ -like 'FAIL*' } | Select-Object -First 1) -replace '^FAIL\s*', ''; Say FAIL $t "scanner selftest failed: $first" "install $t again, then run: $py .kiro\scripts\guardian.py selftest" }
  } else {
    Push-Location -LiteralPath $S.Root
    try { '{"command":"sudo ls"}' | Run-Cmd $py @($g, 'pre') 2>$null | Out-Null; $rc = $LASTEXITCODE } finally { Pop-Location }
    if ($rc -eq 2) { Say PASS $t "scanner blocks sudo (older guardian.py: install $t again for the full selftest)" } else { Say FAIL $t "scanner didn't block a test command (sudo ls)" "install $t again" }
  }
}
function C-KiroSeen($t) {
  $g = At '.kiro/scripts/guardian.py'; if (-not (Test-Path -LiteralPath $g -PathType Leaf)) { return }
  if (-not (Select-String -LiteralPath $g -SimpleMatch 'kiro-overdrive-session' -Quiet)) { Say INFO $t "can't tell whether Kiro has run Guardian's hooks: guardian.py is an older version" "install $t again"; return }
  $m = Git-Path 'kiro-overdrive-session'; if (-not $m) { return }
  if (Test-Path -LiteralPath $m -PathType Leaf) { Say PASS $t "Kiro has run Guardian's hooks in this repo" }
  else { Say PENDING $t "Kiro hasn't run Guardian's hooks here yet" "open this repo in Kiro and start a new chat, then run this check again. Still pending? Check the Kiro Hooks panel lists the Guardian hooks and they're on" }
}
function C-Placeholders($t, $rel, $fix, [string[]]$tokens) {
  $f = At $rel; if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return }
  $text = [IO.File]::ReadAllText($f); $n = @($tokens | Where-Object { $text.Contains($_) }).Count
  if ($n -eq 0) { Say PASS $t "$(Split-Path -Leaf $f) is filled in" } else { Say PENDING $t "$(Split-Path -Leaf $f) still has $n template placeholder(s) like <...>" $fix }
}
function C-Mcp($t, $need, $label, $match, $bad, $fix, [string[]]$files) {
  foreach ($rel in $files) {
    $f = At $rel; if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { continue }
    $text = [IO.File]::ReadAllText($f)
    if ($bad -and $text -match $bad) { Say FAIL $t "$rel uses an address that no longer works" $fix; return }
    if ($text -match $match) { if ($need -eq 'optional') { Say INFO $t "${label}: set up in $rel (optional)" } else { Say PASS $t "${label}: set up in $rel" }; return }
  }
  if ($need -eq 'optional') { Say INFO $t "${label}: not set up (optional)" $fix } else { Say PENDING $t "${label}: not set up yet" $fix }
}
function C-DatabricksProfile($t, $fix) {
  $f = Join-Path $HOME '.databrickscfg'
  if ((Test-Path -LiteralPath $f -PathType Leaf) -and (Select-String -LiteralPath $f -Pattern '^\[[^\]]+\]' -Quiet)) { Say PASS $t 'a Databricks sign-in profile exists' } else { Say PENDING $t 'no Databricks sign-in profile yet' $fix }
}
function C-Exists($t, $rel, $label, $fix) { if (Test-Path -LiteralPath (At $rel)) { Say PASS $t $label } else { Say PENDING $t "$rel doesn't exist yet" $fix } }
$S.Triggers = @('PreToolUse', 'PostToolUse', 'Stop', 'PostTaskExecution', 'SessionStart', 'PostFileSave', 'PostFileCreate')
$rerun = 'powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1'
$All = @('metric-align', 'safety-rails', 'sql-review-kit', 'changelog-docs-kit', 'file-header-on-create', 'repo-hygiene', 'handoff', 'onboard', 'ticket-to-spec', 'overdrive-help', 'standup', 'meeting-notes', 'response-style', 'explain-this', 'second-brain-kit', 'databricks-setup', 'atlassian-setup')
$Packages = @{
  'starter' = @('safety-rails', 'overdrive-help', 'file-header-on-create', 'standup', 'changelog-docs-kit', 'meeting-notes', 'second-brain-kit', 'onboard', 'explain-this')
  'intermediate' = @('safety-rails', 'overdrive-help', 'file-header-on-create', 'standup', 'changelog-docs-kit', 'meeting-notes', 'second-brain-kit', 'onboard', 'explain-this', 'sql-review-kit', 'databricks-setup', 'atlassian-setup')
  'advanced' = @('safety-rails', 'overdrive-help', 'file-header-on-create', 'standup', 'changelog-docs-kit', 'meeting-notes', 'second-brain-kit', 'onboard', 'explain-this', 'sql-review-kit', 'databricks-setup', 'atlassian-setup', 'repo-hygiene', 'handoff', 'metric-align')
  'all' = @('safety-rails', 'overdrive-help', 'file-header-on-create', 'standup', 'changelog-docs-kit', 'meeting-notes', 'second-brain-kit', 'onboard', 'explain-this', 'sql-review-kit', 'databricks-setup', 'atlassian-setup', 'repo-hygiene', 'handoff', 'metric-align', 'response-style')
}
$Detect = @{
  'metric-align' = { (Test-Path -LiteralPath (At '.kiro/steering/metric-align.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/metric-align.md')) }
  'safety-rails' = { (Test-Path -LiteralPath (At '.kiro/steering/no-surprises.md')) -or (Test-Path -LiteralPath (At '.kiro/hooks/destructive-guard.json')) -or (Test-Path -LiteralPath (At '.kiro/hooks/guardian-scan.json')) -or (Test-Path -LiteralPath (At '.kiro/scripts/guardian.py')) }
  'sql-review-kit' = { (Test-Path -LiteralPath (At '.kiro/steering/sql-review.md')) -or (Test-Path -LiteralPath (At '.kiro/hooks/sql-check-on-save.json')) }
  'changelog-docs-kit' = { (Test-Path -LiteralPath (At '.kiro/steering/changelog.md')) -or (Test-Path -LiteralPath (At '.kiro/hooks/docs-reminder-on-stop.json')) }
  'file-header-on-create' = { (Test-Path -LiteralPath (At '.kiro/hooks/file-header-on-create.json')) -or (Test-Path -LiteralPath (At '~/.kiro/hooks/file-header-on-create.json')) }
  'repo-hygiene' = { (Test-Path -LiteralPath (At '.kiro/steering/steering-doctor.md')) -or (Test-Path -LiteralPath (At '.kiro/steering/future-purge.md')) }
  'handoff' = { (Test-Path -LiteralPath (At '.kiro/steering/handoff.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/handoff.md')) }
  'onboard' = { (Test-Path -LiteralPath (At '.kiro/steering/onboard.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/onboard.md')) }
  'ticket-to-spec' = { (Test-Path -LiteralPath (At '.kiro/steering/ticket-to-spec.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/ticket-to-spec.md')) }
  'overdrive-help' = { (Test-Path -LiteralPath (At '.kiro/steering/overdrive-help.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/overdrive-help.md')) }
  'standup' = { (Test-Path -LiteralPath (At '.kiro/steering/standup.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/standup.md')) }
  'meeting-notes' = { (Test-Path -LiteralPath (At '.kiro/steering/meeting-notes.md')) -or (Test-Path -LiteralPath (At '.kiro/steering/meeting-knowledge.md')) -or (Test-Path -LiteralPath (At '.kiro/hooks/meeting-knowledge-on-create.json')) }
  'response-style' = { (Test-Path -LiteralPath (At '~/.kiro/steering/explain-mode.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/brief-mode.md')) }
  'explain-this' = { (Test-Path -LiteralPath (At '.kiro/steering/explain-this.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/explain-this.md')) }
  'second-brain-kit' = { (Test-Path -LiteralPath (At '.kiro/steering/project-brain.md')) -or (Test-Path -LiteralPath (At '.kiro/steering/decisions-log.md')) -or (Test-Path -LiteralPath (At '.kiro/hooks/brain-capture.json')) }
  'databricks-setup' = { (Test-Path -LiteralPath (At '.kiro/steering/databricks-setup.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/databricks-setup.md')) }
  'atlassian-setup' = { (Test-Path -LiteralPath (At '.kiro/steering/atlassian-setup.md')) -or (Test-Path -LiteralPath (At '~/.kiro/steering/atlassian-setup.md')) }
}
$Checks = @{
  'metric-align' = {
    C-File 'Metric Align' '.kiro/steering/metric-align.md' '~/.kiro/steering/metric-align.md'
    C-Exists 'Metric Align' '.kiro/metric-sources.md' '.kiro/metric-sources.md lists the sources to search' 'type #metric-align once and let it create the file'
    if (Once 'tool:gh:optional::') { C-Tool 'Metric Align' 'gh' 'optional' }
    if (Once 'tool:openpyxl:optional::') { C-Tool 'Metric Align' 'openpyxl' 'optional' }
  }
  'safety-rails' = {
    C-File 'Guardian' '.kiro/steering/no-surprises.md' $null
    C-File 'Guardian' '.kiro/hooks/destructive-guard.json' $null
    C-Hook 'Guardian' '.kiro/hooks/destructive-guard.json' $null
    C-File 'Guardian' '.kiro/hooks/guardian-scan.json' $null
    C-Hook 'Guardian' '.kiro/hooks/guardian-scan.json' $null
    C-File 'Guardian' '.kiro/scripts/guardian.py' $null
    if (Once 'tool:git:::') { C-Tool 'Guardian' 'git' 'required' }
    if (Once 'tool:python:::') { C-Tool 'Guardian' 'python' 'required' }
    if (Once 'git-repo') { C-GitRepo 'Guardian' }
    C-GitHook 'Guardian'
    C-GuardianPy 'Guardian'
    C-GuardianSelftest 'Guardian'
    C-KiroSeen 'Guardian'
  }
  'sql-review-kit' = {
    C-File 'SQL Review' '.kiro/steering/sql-review.md' $null
    C-File 'SQL Review' '.kiro/hooks/sql-check-on-save.json' $null
    C-Hook 'SQL Review' '.kiro/hooks/sql-check-on-save.json' $null
    C-Retired 'SQL Review' '.kiro/hooks/databricks-setup-nudge.json' 'merged into the SQL quick check on save hook, which now suggests /databricks-setup itself'
  }
  'changelog-docs-kit' = {
    C-File 'Changelog and Docs' '.kiro/steering/changelog.md' $null
    C-File 'Changelog and Docs' '.kiro/hooks/docs-reminder-on-stop.json' $null
    C-Hook 'Changelog and Docs' '.kiro/hooks/docs-reminder-on-stop.json' $null
    if (Once 'tool:git:::') { C-Tool 'Changelog and Docs' 'git' 'required' }
    if (Once 'tool:gh:optional::') { C-Tool 'Changelog and Docs' 'gh' 'optional' }
  }
  'file-header-on-create' = {
    C-File 'Standard File Header' '.kiro/hooks/file-header-on-create.json' '~/.kiro/hooks/file-header-on-create.json'
    C-Hook 'Standard File Header' '.kiro/hooks/file-header-on-create.json' '~/.kiro/hooks/file-header-on-create.json'
  }
  'repo-hygiene' = {
    C-File 'Repo Hygiene' '.kiro/steering/steering-doctor.md' $null
    C-File 'Repo Hygiene' '.kiro/steering/future-purge.md' $null
    if (Once 'tool:git:::') { C-Tool 'Repo Hygiene' 'git' 'required' }
    if (Once 'git-repo') { C-GitRepo 'Repo Hygiene' }
  }
  'handoff' = {
    C-File 'Handoff' '.kiro/steering/handoff.md' '~/.kiro/steering/handoff.md'
    if (Once 'tool:git:::') { C-Tool 'Handoff' 'git' 'required' }
    if (Once 'git-repo') { C-GitRepo 'Handoff' }
  }
  'onboard' = {
    C-File 'Onboard' '.kiro/steering/onboard.md' '~/.kiro/steering/onboard.md'
    if (Once 'tool:git:::') { C-Tool 'Onboard' 'git' 'required' }
    if (Once 'git-repo') { C-GitRepo 'Onboard' }
  }
  'ticket-to-spec' = {
    C-File 'Ticket to Spec' '.kiro/steering/ticket-to-spec.md' '~/.kiro/steering/ticket-to-spec.md'
    if (Once 'mcp:atlassian:::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json') { C-Mcp 'Ticket to Spec' 'required' 'Jira and Confluence connection' '"atlassian[^"]*"[^,{}"]*:|mcp\.atlassian\.com' 'mcp\.atlassian\.com/v1/' 'type /atlassian-setup in a Kiro chat' @('.kiro/settings/mcp.json', '~/.kiro/settings/mcp.json') }
  }
  'overdrive-help' = {
    C-File 'Overdrive Help' '.kiro/steering/overdrive-help.md' '~/.kiro/steering/overdrive-help.md'
  }
  'standup' = {
    C-File 'Standup' '.kiro/steering/standup.md' '~/.kiro/steering/standup.md'
    if (Once 'tool:git:::') { C-Tool 'Standup' 'git' 'required' }
    if (Once 'mcp:atlassian:optional::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json') { C-Mcp 'Standup' 'optional' 'Jira and Confluence connection' '"atlassian[^"]*"[^,{}"]*:|mcp\.atlassian\.com' 'mcp\.atlassian\.com/v1/' 'type /atlassian-setup in a Kiro chat' @('.kiro/settings/mcp.json', '~/.kiro/settings/mcp.json') }
  }
  'meeting-notes' = {
    C-File 'Meeting Notes' '.kiro/steering/meeting-notes.md' $null
    C-File 'Meeting Notes' '.kiro/steering/meeting-knowledge.md' $null
    C-File 'Meeting Notes' '.kiro/hooks/meeting-knowledge-on-create.json' $null
    C-Hook 'Meeting Notes' '.kiro/hooks/meeting-knowledge-on-create.json' $null
    if (& $Detect['second-brain-kit']) { Say PASS 'Meeting Notes' 'Second Brain is installed' } else { Say FAIL 'Meeting Notes' 'needs Second Brain, which isn''t installed' 'install Second Brain (it comes with the Starter package)' }
  }
  'response-style' = {
    C-File 'Response Style' '~/.kiro/steering/explain-mode.md' $null
    C-File 'Response Style' '~/.kiro/steering/brief-mode.md' $null
  }
  'explain-this' = {
    C-File 'Explain This' '.kiro/steering/explain-this.md' '~/.kiro/steering/explain-this.md'
  }
  'second-brain-kit' = {
    C-File 'Second Brain' '~/.kiro/steering/brain-index.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-capture.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-review.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-prune.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-setup.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-new-project.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-recall.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-share.md' $null
    C-File 'Second Brain' '~/.kiro/steering/brain-browse.md' $null
    C-File 'Second Brain' '~/.kiro/scripts/brain-ui.py' $null
    C-File 'Second Brain' '.kiro/steering/project-brain.md' $null
    C-File 'Second Brain' '.kiro/steering/decisions-log.md' $null
    C-File 'Second Brain' '.kiro/hooks/brain-capture.json' $null
    C-Hook 'Second Brain' '.kiro/hooks/brain-capture.json' $null
    C-Placeholders 'Second Brain' '~/.kiro/steering/brain-index.md' 'type #brain-setup in a new Kiro chat in this repo' @('<your role, e.g. BI / data consultant>', '<e.g. Databricks, SQL, Python, Excel>', '<e.g. show a plan before multi-file edits; terse summaries>', '<name>', '<path or repo>', '<e.g. Databricks / SQL>', '<databricks-conventions>', '<e.g. forecast accuracy>', '<forecast-metrics>')
    C-Placeholders 'Second Brain' '.kiro/steering/project-brain.md' 'type #brain-setup in a new Kiro chat in this repo' @('<project name>', '<one or two sentences: what the project does and who uses it>', '<e.g. Databricks, PySpark, dbt>', '<command>', '<folder>', '<what lives there>', '<area>', '<topic-file>', '<rule>')
  }
  'databricks-setup' = {
    C-File 'Databricks Setup' '.kiro/steering/databricks-setup.md' '~/.kiro/steering/databricks-setup.md'
    C-Retired 'Databricks Setup' '.kiro/hooks/databricks-setup-nudge.json' 'merged into the SQL quick check on save hook, which now suggests /databricks-setup itself'
    if (Once 'tool:git:::') { C-Tool 'Databricks Setup' 'git' 'required' }
    if (Once 'mcp:databricks:::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json') { C-Mcp 'Databricks Setup' 'required' 'Databricks MCP server' '"databricks[^"]*"[^,{}"]*:' '' 'type /databricks-setup in a Kiro chat' @('.kiro/settings/mcp.json', '~/.kiro/settings/mcp.json') }
    if (Once 'databricks-profile') { C-DatabricksProfile 'Databricks Setup' 'type /databricks-setup in a Kiro chat' }
  }
  'atlassian-setup' = {
    C-File 'Atlassian Setup' '.kiro/steering/atlassian-setup.md' '~/.kiro/steering/atlassian-setup.md'
    if (Once 'mcp:atlassian:::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json') { C-Mcp 'Atlassian Setup' 'required' 'Jira and Confluence connection' '"atlassian[^"]*"[^,{}"]*:|mcp\.atlassian\.com' 'mcp\.atlassian\.com/v1/' 'type /atlassian-setup in a Kiro chat (it also replaces old v1 addresses)' @('.kiro/settings/mcp.json', '~/.kiro/settings/mcp.json') }
  }
}
$want = @()
if ($Package) {
  if (-not $Packages.ContainsKey($Package)) { Write-Host "Unknown package: $Package"; $S.NF = 2; return }
  $want += $Packages[$Package]; $rerun += " -Package $Package"
}
if ($Expect) { $want += @($Expect -split '[,\s]+' | Where-Object { $_ }) }
# Tools installed here are remembered in .kiro\scripts\overdrive-tools, so a tool whose files go missing is still checked.
$memo = At '.kiro/scripts/overdrive-tools'
$known = @(); if (Test-Path -LiteralPath $memo -PathType Leaf) { $known = @([IO.File]::ReadAllLines($memo) | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
if ($want.Count) {
  $bad = @($want | Where-Object { $All -notcontains $_ })
  if ($bad.Count) { Write-Host "Unknown tool: $($bad -join ', ')"; $S.NF = 2; return }
  $list = @(); foreach ($id in $want) { if ($list -notcontains $id) { $list += $id } }
  if (Test-Path -LiteralPath (At '.kiro') -PathType Container) {
    $new = @($list | Where-Object { $known -notcontains $_ })
    if ($new.Count) { try { New-Item -ItemType Directory -Force -Path (Split-Path -Parent $memo) | Out-Null; $nl = [string][char]10; [IO.File]::AppendAllText($memo, (($new -join $nl) + $nl)) } catch { } }
  }
} else { $list = @($All | Where-Object { ($known -contains $_) -or (& $Detect[$_]) }) }
if (-not $list.Count) { Write-Host "No Kiro Overdrive tools found in $($S.Root). Run this from your repo's root folder."; $S.NF = 1; return }
$label = ''; if ($Package) { $label = "$Package package, " }
Write-Host ''
Write-Host "Kiro Overdrive setup check: $label$($list.Count) tool(s) in $($S.Root)"
foreach ($id in $list) { & $Checks[$id] }
if ($S.NF -gt 0) { Write-Host "Setup not complete: $($S.NF) failed, $($S.NP) passed, $($S.NW) pending. Fix each FAIL line, then run: $rerun" }
elseif ($S.NW -gt 0) { Write-Host "Install verified: $($S.NP) passed, 0 failed, $($S.NW) pending. Do the pending steps, then run: $rerun" }
else { Write-Host "Setup complete: all $($S.NP) checks passed." }
}
if ($S.NF -gt 0) { exit 1 } else { exit 0 }
