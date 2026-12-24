# /mysecond on Windows without Bash (PowerShell)

Use this file only when your shell tool is **PowerShell** (Windows without
Git for Windows, so there is no Bash tool). Everything in `SKILL.md` still
applies: the security rules, the steps, every branch, and every message you
say to the user. Only the commands change. Run each block below in place of
the bash block of the same step, as one PowerShell call.

These blocks work in Windows PowerShell 5.1 and PowerShell 7. They call
`curl.exe` (built into Windows 10 and 11) by its full name, because in
Windows PowerShell 5.1 `curl` means `Invoke-WebRequest`. They call
`npx.cmd` and `mysecond.cmd`, because the default execution policy blocks
the `.ps1` versions. Copy each block as written; don't rewrite it in
another shell's syntax. PowerShell variable names ignore case (`$tok` and
`$TOK` are the same variable), so keep the names as written.

## Step 0 — already connected?

(Before any Step 6 that Step 0 sends you to, ask the account question from SKILL.md Step 0 first.)

Always run this block first, including on a first-time setup with no credentials file. It checks any saved login and notes whether the workspace is already on this machine:

```powershell
$BASE = if ($env:COMPANION_API_URL) { $env:COMPANION_API_URL } else { 'https://app.mysecond.ai' }
$MS = Join-Path $HOME '.mysecond'
New-Item -ItemType Directory -Force -Path (Join-Path $MS 'tmp') | Out-Null
$CRED = Join-Path $MS 'credentials'
if (Test-Path $CRED) {
  $line = Get-Content $CRED | Where-Object { $_ -like 'COMPANION_API_KEY=*' } | Select-Object -First 1
  if (-not $line) { $line = Get-Content $CRED | Select-Object -First 1 }
  $W = Join-Path $MS 'tmp\whoami.json'
  $code = curl.exe -sS -o $W -w '%{http_code}' -H ("Authorization: Bearer " + ($line -replace '^COMPANION_API_KEY=', '')) "$BASE/api/companion/whoami"
  "$code"; if (Test-Path $W) { Get-Content $W -Raw; Remove-Item $W -Force }
}
$D = if ($env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { (Get-Location).Path }
if (Test-Path (Join-Path $D '.claude\skills\welcome\SKILL.md')) { 'WELCOME=present' } else { 'WELCOME=absent' }
$sk = Join-Path $D '.claude\skills'
if ((Test-Path $sk) -and (Get-ChildItem -Force $sk | Select-Object -First 1)) { 'SKILLS=present' } else { 'SKILLS=empty' }
```

## Step 1 — mint a device code

```powershell
$BASE = if ($env:COMPANION_API_URL) { $env:COMPANION_API_URL } else { 'https://app.mysecond.ai' }
$T = Join-Path $HOME '.mysecond\tmp'
New-Item -ItemType Directory -Force -Path $T | Out-Null
$C = Join-Path $T 'code.json'
$code = curl.exe -sS -o $C -w '%{http_code}' -X POST "$BASE/api/companion/device/code"
"$code"
if ("$code" -eq '200') {
  $J = Get-Content $C -Raw | ConvertFrom-Json
  "USER_CODE=$($J.user_code)"
  "APPROVE_AT=$($J.verification_uri)"
  "EXPIRES_IN=$($J.expires_in)"
  'NEXT=ask the Step 2 question now, with this code in it. Do not open the browser or poll before the user answers'
} else {
  $J = try { Get-Content $C -Raw | ConvertFrom-Json } catch { $null }
  "ERROR=$($J.error)"
  "RETRY_AFTER=$($J.retry_after_seconds)"
}
```

## Step 2 — open the browser

First ask the question in `SKILL.md` Step 2, with the code in it. Run this block
only after the user picks `Open the page`:

```powershell
$URI = (Get-Content (Join-Path $HOME '.mysecond\tmp\code.json') -Raw | ConvertFrom-Json).verification_uri
try { Start-Process $URI -ErrorAction Stop } catch { "Open this URL yourself: $URI" }
```

## Step 3 — poll for the token

Same rules as `SKILL.md` Step 3: run this chunk again while `STATUS=pending`, and
write the user the one-line waiting message before each re-run.

```powershell
$BASE = if ($env:COMPANION_API_URL) { $env:COMPANION_API_URL } else { 'https://app.mysecond.ai' }
$T = Join-Path $HOME '.mysecond\tmp'
$J = Get-Content (Join-Path $T 'code.json') -Raw | ConvertFrom-Json
$INTERVAL = if ($J.interval) { [int]$J.interval } else { 5 }
$BODY = Join-Path $T 'poll.json'
[IO.File]::WriteAllText($BODY, (@{ device_code = $J.device_code } | ConvertTo-Json -Compress))
$TOK = Join-Path $T 'token.json'
$DEADLINE = (Get-Date).AddSeconds(45)
$STATUS = 'pending'
while ((Get-Date) -lt $DEADLINE) {
  $code = curl.exe -sS --max-time 20 -o $TOK -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "@$BODY" "$BASE/api/companion/device/token"
  if ("$code" -eq '200') { $STATUS = 'ok'; break }
  $R = try { Get-Content $TOK -Raw | ConvertFrom-Json } catch { $null }
  $ERR = if ($R) { $R.error } else { '' }
  if ($ERR -eq 'authorization_pending') { Start-Sleep -Seconds $INTERVAL }
  elseif ($ERR -eq 'rate_limited') { Start-Sleep -Seconds $(if ($R.retry_after_seconds) { [int]$R.retry_after_seconds } else { $INTERVAL }) }
  elseif ($ERR -in @('expired', 'already_exchanged', 'invalid')) { $STATUS = $ERR; break }
  else { $STATUS = "unexpected:${ERR}:http_$code"; break }
}
Remove-Item $BODY -Force -ErrorAction SilentlyContinue
"STATUS=$STATUS"
if ($STATUS -eq 'pending') {
  "USER_CODE=$($J.user_code)"
  "APPROVE_AT=$($J.verification_uri)"
  'NEXT=write the user a one-line waiting message with this code and URL, then run this block again'
}
```

On `ok`, never print `token.json`.

## Step 4 — store the token (never displayed)

```powershell
$MS = Join-Path $HOME '.mysecond'
$T = Join-Path $MS 'tmp'
$TOK = Join-Path $T 'token.json'
$CRED = Join-Path $MS 'credentials'
$secret = (Get-Content $TOK -Raw | ConvertFrom-Json).access_token
if ($secret) { [IO.File]::WriteAllText($CRED, "COMPANION_API_KEY=$secret`n", (New-Object Text.UTF8Encoding $false)) }
Remove-Variable secret
Remove-Item $TOK, (Join-Path $T 'code.json') -Force -ErrorAction SilentlyContinue
if ((Test-Path $CRED) -and (Get-Item $CRED).Length -gt 0) { 'credentials written' } else { 'WRITE FAILED' }
```

(The file is written as UTF-8 without a byte-order mark: the CLI reads the
`COMPANION_API_KEY=` line from the first column. Your Windows user folder is
private to you, which covers the bash flow's `chmod 600`.)

## Step 5 — confirm with whoami

```powershell
$BASE = if ($env:COMPANION_API_URL) { $env:COMPANION_API_URL } else { 'https://app.mysecond.ai' }
$MS = Join-Path $HOME '.mysecond'
$line = Get-Content (Join-Path $MS 'credentials') | Where-Object { $_ -like 'COMPANION_API_KEY=*' } | Select-Object -First 1
$W = Join-Path $MS 'tmp\whoami.json'
$code = curl.exe -sS -o $W -w '%{http_code}' -H ("Authorization: Bearer " + ($line -replace '^COMPANION_API_KEY=', '')) "$BASE/api/companion/whoami"
"$code"; Get-Content $W -Raw; Remove-Item $W -Force
```

## Step 6 — pull the workspace

Give the call a 300-second timeout, as in `SKILL.md`.

```powershell
$D = if ($env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { (Get-Location).Path }
# The home folder is never a workspace (see SKILL.md Step 6).
if ((Resolve-Path $D).Path.TrimEnd('\') -ieq (Resolve-Path $HOME).Path.TrimEnd('\')) { 'WORKSPACE=home'; return }
# Run from the home folder, as the hooks do: npx and Windows also look in the
# current folder. The CLI finds the project by this variable.
$OLD = $env:CLAUDE_PROJECT_DIR; $env:CLAUDE_PROJECT_DIR = $D
Push-Location $HOME
# Link this folder first; ignore failure (CLIs before 1.13 have no `link`).
$LINKED = 0
try { mysecond.cmd link *> $null; if ($LASTEXITCODE -eq 0) { $LINKED = 1 } } catch {}
if ($LINKED -eq 0) { try { npx.cmd -y '@mysecond/cli@1.13.2' link *> $null } catch {} }
$PULL_OK = 0
try { mysecond.cmd sync 2>&1; if ($LASTEXITCODE -eq 0) { $PULL_OK = 1 } } catch {}
if ($PULL_OK -eq 0) {
  try { npx.cmd -y '@mysecond/cli@1.13.2' sync 2>&1; if ($LASTEXITCODE -eq 0) { $PULL_OK = 1 } } catch {}
}
Pop-Location
$env:CLAUDE_PROJECT_DIR = $OLD
$sk = Join-Path $D '.claude\skills'
if ($PULL_OK -eq 1 -and (Test-Path $sk) -and (Get-ChildItem -Force $sk | Select-Object -First 1)) { 'WORKSPACE=synced' } else { 'WORKSPACE=not-synced' }
```

Then find the welcome skill:

```powershell
$D = if ($env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { (Get-Location).Path }
$F = Join-Path $D '.claude\skills\welcome\SKILL.md'
if (Test-Path $F) { $F } else { 'WELCOME=missing' }
```

Everything else in Step 6 (the conflict line, the closing messages, reading
and following the welcome skill) is exactly as `SKILL.md` says. If the
welcome skill's own commands are bash, run their PowerShell equivalents.

## Retry — if /welcome didn't arrive (after Step 6)

Run once, only when SKILL.md's Step 6 check prints `WELCOME=missing`:

```powershell
$D = if ($env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { (Get-Location).Path }
$sha = [System.Security.Cryptography.SHA256]::Create()
$H = (-join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($D)) | ForEach-Object { $_.ToString('x2') })).Substring(0, 8)
$S = Join-Path $HOME ".mysecond\projects\$H\install-state.json"
if ((Test-Path $S) -and ((Get-Content -Raw $S) -match '"base_plugin_version":\s*"[0-9a-f]')) {
  (Get-Content -Raw $S) -replace '"base_plugin_version":\s*"[0-9a-f]*"', '"base_plugin_version": null' | Set-Content -NoNewline -Encoding utf8 $S
  'RESET'
  $OLD = $env:CLAUDE_PROJECT_DIR; $env:CLAUDE_PROJECT_DIR = $D
  Push-Location $HOME
  mysecond sync 2>&1; if ($LASTEXITCODE -ne 0) { npx -y '@mysecond/cli@1.13.2' sync 2>&1 }
  Pop-Location
  $env:CLAUDE_PROJECT_DIR = $OLD
} else { 'NO_RECORD' }
```
