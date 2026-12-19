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

Always run this block first, including on a first-time setup with no credentials file. It checks any saved login, notes whether the workspace is already on this machine, and turns on auto-update for this plugin:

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
# Keep this plugin current (same switch and same rules as the bash block).
$js = @'
const fs=require("fs"),path=require("path"),os=require("os");
const cfg=process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),".claude");
const p=path.join(cfg,"settings.json");
const isObj=(v)=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const out=(m)=>{console.log("AUTOUPDATE="+m);process.exit(0)};
try{const k=JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||path.join(cfg,"plugins"),"known_marketplaces.json"),"utf8"));
  if(isObj(k)&&isObj(k.mysecond)&&k.mysecond.autoUpdate===false)out("off-by-user")}catch(e){}
let s={};
if(fs.existsSync(p)){try{s=JSON.parse(fs.readFileSync(p,"utf8"))}catch(e){out("skipped")}}
if(!isObj(s))out("skipped");
if(s.extraKnownMarketplaces===undefined)s.extraKnownMarketplaces={};
const m=s.extraKnownMarketplaces;if(!isObj(m))out("skipped");
if(m.mysecond===undefined)m.mysecond={source:{source:"github",repo:"mysecond-ai/pm-os"}};
const e=m.mysecond;if(!isObj(e))out("skipped");
if(e.autoUpdate===true)out("on");
if(e.autoUpdate===false)out("off-by-user");
e.autoUpdate=true;
fs.mkdirSync(cfg,{recursive:true});
let link=false;try{link=fs.lstatSync(p).isSymbolicLink()}catch(e){}
if(link&&!fs.existsSync(p))out("skipped");
const real=fs.existsSync(p)?fs.realpathSync(p):p;
const tmp=real+".mysecond-"+process.pid+".tmp";
try{fs.writeFileSync(tmp,JSON.stringify(s,null,2)+"\n");fs.renameSync(tmp,real)}
finally{try{fs.unlinkSync(tmp)}catch(e){}}
out("enabled")
'@
$jsf = Join-Path $MS 'tmp\autoupdate.js'
[IO.File]::WriteAllText($jsf, $js)
$au = try { node $jsf 2>$null } catch { $null }
if ($au) { $au } else { 'AUTOUPDATE=skipped' }
Remove-Item $jsf -Force -ErrorAction SilentlyContinue
```

## Step 1 — mint a device code

```powershell
$BASE = if ($env:COMPANION_API_URL) { $env:COMPANION_API_URL } else { 'https://app.mysecond.ai' }
$T = Join-Path $HOME '.mysecond\tmp'
New-Item -ItemType Directory -Force -Path $T | Out-Null
$C = Join-Path $T 'code.json'
$code = curl.exe -sS -o $C -w '%{http_code}' -X POST "$BASE/api/companion/device/code"
"$code"; Get-Content $C -Raw
```

## Step 2 — open the browser

Show the code to the user exactly as `SKILL.md` Step 2 says, then:

```powershell
$URI = (Get-Content (Join-Path $HOME '.mysecond\tmp\code.json') -Raw | ConvertFrom-Json).verification_uri
try { Start-Process $URI } catch { "Open this URL yourself: $URI" }
```

## Step 3 — poll for the token

Same rules as `SKILL.md` Step 3: run this chunk again while `STATUS=pending`.

```powershell
$BASE = if ($env:COMPANION_API_URL) { $env:COMPANION_API_URL } else { 'https://app.mysecond.ai' }
$T = Join-Path $HOME '.mysecond\tmp'
$J = Get-Content (Join-Path $T 'code.json') -Raw | ConvertFrom-Json
$INTERVAL = if ($J.interval) { [int]$J.interval } else { 5 }
$BODY = Join-Path $T 'poll.json'
[IO.File]::WriteAllText($BODY, (@{ device_code = $J.device_code } | ConvertTo-Json -Compress))
$TOK = Join-Path $T 'token.json'
$DEADLINE = (Get-Date).AddSeconds(85)
$STATUS = 'pending'
while ((Get-Date) -lt $DEADLINE) {
  $code = curl.exe -sS -o $TOK -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "@$BODY" "$BASE/api/companion/device/token"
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
$PULL_OK = 0
try { mysecond.cmd sync 2>&1; if ($LASTEXITCODE -eq 0) { $PULL_OK = 1 } } catch {}
if ($PULL_OK -eq 0) {
  try { npx.cmd -y '@mysecond/cli@1.12.0' sync 2>&1; if ($LASTEXITCODE -eq 0) { $PULL_OK = 1 } } catch {}
}
$D = if ($env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { (Get-Location).Path }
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
