---
name: mysecond
description: Connect this machine to your mySecond team workspace (device login), or show connection status if already connected. Use when the user runs /mysecond, asks to log in to mySecond, connect their mySecond workspace, reconnect, or fix a mySecond sync that says it is not authenticated.
---

# /mysecond — connect this machine to your mySecond workspace

You (Claude) run this flow with bash + curl, plus the `AskUserQuestion` tool in Step 2. No other runtimes are required.

**On Windows without Bash:** if your shell tool is PowerShell (there is no Bash tool), read `powershell.md` in this folder and run its PowerShell block for each step instead of the bash block here. Everything else in this file still applies.

**Security rules — absolute:**
- NEVER print, echo, log, or quote the `access_token` (or any part of it) in the terminal or in chat. It moves from the HTTP response file straight into the credentials file and nowhere else.
- NEVER put the user's code or token into a URL.
- The only secrets file you write is `~/.mysecond/credentials`, mode 0600.

API base: `https://app.mysecond.ai` (override with `$COMPANION_API_URL` only if the user explicitly asks to target a non-production environment).

## Step 0 — already connected?

Always run this block first, including on a first-time setup with no credentials file. It checks any saved login and notes whether the workspace is already on this machine:

```bash
BASE="${COMPANION_API_URL:-https://app.mysecond.ai}"
mkdir -p -m 700 ~/.mysecond/tmp
if [ -f ~/.mysecond/credentials ]; then
  TOKEN_LINE=$(grep -m1 '^COMPANION_API_KEY=' ~/.mysecond/credentials || head -n1 ~/.mysecond/credentials)
  curl -sS -o ~/.mysecond/tmp/whoami.json -w '%{http_code}' \
    -H "Authorization: Bearer ${TOKEN_LINE#COMPANION_API_KEY=}" \
    "$BASE/api/companion/whoami"
  echo; cat ~/.mysecond/tmp/whoami.json 2>/dev/null; rm -f ~/.mysecond/tmp/whoami.json
fi
D="${CLAUDE_PROJECT_DIR:-$PWD}"
[ -f "$D/.claude/skills/welcome/SKILL.md" ] && echo "WELCOME=present" || echo "WELCOME=absent"
[ -n "$(ls -A "$D/.claude/skills" 2>/dev/null)" ] && echo "SKILLS=present" || echo "SKILLS=empty"
```

(This prints the whoami JSON, which holds no secrets, so `email`, `team_slug` and `is_invited_pm` stay in view for the steps below.)

Never pass on a session-start notice that says a plugin update is ready or tells the user to run `plugin-refresh` or start a new session. That notice is for the old per-customer plugin. This plugin updates through its marketplace: its session-start hook keeps that marketplace on auto-update.

- HTTP 200 → already connected. Read `email` and `team_slug` from the whoami JSON printed above and report, in plain language:
  > Connected to **<team_slug>** as <email>. Claude Code checks for workspace updates at the start of each session.

  Add "Run `/welcome` to get started." if they haven't used it yet and `is_invited_pm` is not true. Then stop, with no login, unless the exception below applies.

  One exception: if the block printed `WELCOME=absent` (or, when `is_invited_pm` is true, `SKILLS=empty`), the workspace content isn't on this machine yet, so skip the message above and run **Step 6** instead. Step 6 pulls the workspace and gives the closing message. That is the fix for "I'm connected but nothing showed up."

  **Confirm the account before that Step 6.** The saved login may belong to another account (an old test account, a former job). Step 6 would then pull that workspace into this folder and upload this folder's files to it. So first ask, in one line:
  > This computer is signed in to mySecond as **<email>** (workspace **<team_slug>**). Use that account for this folder?

  Then wait for the answer. If yes, run Step 6. If they want another account, say that this computer's other mySecond projects will use the new sign-in too, run `mv ~/.mysecond/credentials ~/.mysecond/credentials.old-$(date +%s)` (PowerShell: `Move-Item "$HOME\.mysecond\credentials" "$HOME\.mysecond\credentials.old-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"`) and continue at Step 1 for a fresh sign-in. Skip the question only when the user already confirmed this same account earlier in this conversation (for example, the free course's handoff checked it).
- HTTP 401 → the stored token is dead. Continue to Step 1 (fresh login).
- HTTP 403 with `"error":"subscription_required"` → say exactly: "Start your trial at https://app.mysecond.ai/activate — then run /mysecond again." (Use the `activate_url` field from the response if present.) Stop.
- No credentials file → continue to Step 1.

## Step 1 — mint a device code

```bash
BASE="${COMPANION_API_URL:-https://app.mysecond.ai}"
mkdir -p -m 700 ~/.mysecond/tmp
HTTP=$(curl -sS -o ~/.mysecond/tmp/code.json -w '%{http_code}' -X POST "$BASE/api/companion/device/code")
echo "$HTTP"
if [ "$HTTP" = "200" ]; then
  echo "USER_CODE=$(sed -n 's/.*"user_code":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)"
  echo "APPROVE_AT=$(sed -n 's/.*"verification_uri":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)"
  echo "EXPIRES_IN=$(sed -n 's/.*"expires_in":\([0-9]*\).*/\1/p' ~/.mysecond/tmp/code.json)"
  echo "NEXT=ask the Step 2 question now, with this code in it. Do not open the browser or poll before the user answers"
else
  echo "ERROR=$(sed -n 's/.*"error":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)"
  echo "RETRY_AFTER=$(sed -n 's/.*"retry_after_seconds":\([0-9]*\).*/\1/p' ~/.mysecond/tmp/code.json)"
fi
```

(The block leaves `device_code` in the file on purpose. Whoever holds it can collect the token once the user approves, so never print `code.json`.)

- 200 → the block prints `USER_CODE` (e.g. `WXYZ-1234`, for the human), `APPROVE_AT` (the page to open, `$BASE/device`; the code is deliberately never embedded in the URL) and `EXPIRES_IN` (seconds the code lives). Step 3 reads the rest from the file.
- 429 → the block prints `RETRY_AFTER` (seconds). Wait that long, then retry once.

## Step 2 — show the code, then open the browser

The page asks for a code that only you can see. A user who gets the page without the code is stuck, and text written between two commands is easy to skip. So show the code **inside a question**, and open the browser only after the answer.

Call the `AskUserQuestion` tool with one question, with the real code and URL filled in:

- **question:** `Your sign-in code is WXYZ-1234. Next, <APPROVE_AT> opens in your browser: sign in if it asks, enter this code and click Approve. I'll carry on by myself after that. Ready?`
- **header:** `Sign-in code`
- **options:** `Open the page` (description: `Opens the sign-in page. Your code is WXYZ-1234.`) and `Not now` (description: `Stops here. Run /mysecond again when you're ready.`)

Then:

- `Open the page` → if more than 10 minutes have passed since Step 1, the code is about to expire: go back to Step 1 for a new one. Otherwise run the block below, then write one visible line: "Enter **WXYZ-1234** on the page and click **Approve**. I'm waiting here." Go to Step 3.
- `Not now` → stop.
- Anything else → answer it, then ask again.
- No answer (the question timed out or was dismissed) → the user may not have seen the code. Don't open the browser and don't poll. Use the fallback below.

**If you don't have `AskUserQuestion`, or the call fails:** don't open the browser and don't poll. Write the message below, then **end your turn** so that the user sees it. When they say they're done, go to Step 3.

> **Your code is `WXYZ-1234`**
> Open <APPROVE_AT>, enter the code and click **Approve**. You may need to sign in to mySecond first.
> Then tell me you're done.

Open the browser (only after `Open the page`):

```bash
URI=$(sed -n 's/.*"verification_uri":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)
open "$URI" 2>/dev/null || xdg-open "$URI" 2>/dev/null || start "$URI" 2>/dev/null || echo "Open this URL yourself: $URI"
```

## Step 3 — poll for the token

Poll `POST $BASE/api/companion/device/token` with body `{"device_code":"<device_code>"}` every `interval` seconds (default 5). Run the loop in bounded chunks of about 45 seconds, then re-run the chunk until a terminal state or the code's `expires_in` window has fully elapsed.

**Never wait in silence.** The user can't see that you are polling. Never start the first chunk before the user has seen the code (Step 2). After every chunk that ends in `STATUS=pending`, write one short visible line before you run the next one, using the `user_code` and URL the block prints.

```bash
BASE="${COMPANION_API_URL:-https://app.mysecond.ai}"
DC=$(sed -n 's/.*"device_code":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)
INTERVAL=$(sed -n 's/.*"interval":\([0-9]*\).*/\1/p' ~/.mysecond/tmp/code.json); INTERVAL=${INTERVAL:-5}
DEADLINE=$(( $(date +%s) + 45 ))
STATUS=pending
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  HTTP=$(curl -sS --max-time 20 -o ~/.mysecond/tmp/token.json -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' \
    -d "{\"device_code\":\"$DC\"}" \
    "$BASE/api/companion/device/token")
  if [ "$HTTP" = "200" ]; then STATUS=ok; break; fi
  ERR=$(sed -n 's/.*"error":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/token.json)
  case "$ERR" in
    authorization_pending) sleep "$INTERVAL" ;;
    rate_limited)
      RA=$(sed -n 's/.*"retry_after_seconds":\([0-9]*\).*/\1/p' ~/.mysecond/tmp/token.json)
      sleep "${RA:-$INTERVAL}" ;;
    expired|already_exchanged|invalid) STATUS="$ERR"; break ;;
    *) STATUS="unexpected:$ERR:http_$HTTP"; break ;;
  esac
done
echo "STATUS=$STATUS"
if [ "$STATUS" = pending ]; then
  echo "USER_CODE=$(sed -n 's/.*"user_code":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)"
  echo "APPROVE_AT=$(sed -n 's/.*"verification_uri":"\([^"]*\)".*/\1/p' ~/.mysecond/tmp/code.json)"
  echo "NEXT=write the user a one-line waiting message with this code and URL, then run this block again"
fi
```

Branch on `STATUS` (these are the server's exact error codes — do not invent others):

- `ok` → go to Step 4. **Do not cat token.json** — it contains the access token.
- `pending` (chunk budget ran out) → first write the user one line, then run the chunk again. The first time:
  > Still waiting for you to approve. Go to <APPROVE_AT>, enter **<USER_CODE>** and click **Approve**.

  After that, vary it and keep it short. From the third time on, also offer help: "If the page shows an error or asks you to sign in with a different account, tell me what it says." Keep going until the code's `expires_in` (typically ~15 minutes) has elapsed in total.
- `expired` → the code timed out before approval. Re-mint ONCE: repeat Steps 1–3 with a fresh code, including the Step 2 question, because the user needs the new code. If the second code also expires, stop and tell the user what the browser page most likely showed, because an approval the server refuses leaves the code unapproved:
  - If the page said a subscription is needed: "Start your trial at https://app.mysecond.ai/activate — then run /mysecond again."
  - If the page said no team / account not set up: "Your account isn't part of a workspace yet — finish signup at https://app.mysecond.ai (or accept your team's invite email), then run /mysecond again."
  - Otherwise: ask them to try again when they're ready to click Approve within a few minutes.
- `already_exchanged` → a token was already issued for this code (an earlier poll from this flow won the race). Check `~/.mysecond/credentials`: if it was just written, continue to Step 5; if not, the token from that exchange is lost — restart from Step 1.
- `invalid` → the device_code the server received is unknown (mangled or reaped). Restart from Step 1.

## Step 4 — store the token (0600, never displayed)

Extract the token from the response file directly into the credentials file. The token never touches stdout or chat.

```bash
umask 177
mkdir -p -m 700 ~/.mysecond
sed -n 's/.*"access_token":"\([^"]*\)".*/COMPANION_API_KEY=\1/p' ~/.mysecond/tmp/token.json > ~/.mysecond/credentials
chmod 600 ~/.mysecond/credentials
rm -f ~/.mysecond/tmp/token.json ~/.mysecond/tmp/code.json
# sanity: file is non-empty without revealing contents
[ -s ~/.mysecond/credentials ] && echo "credentials written" || echo "WRITE FAILED"
```

If the write failed, say so and do not proceed; do not attempt to print the token as a fallback.

## Step 5 — confirm the connection with whoami

```bash
BASE="${COMPANION_API_URL:-https://app.mysecond.ai}"
TOKEN_LINE=$(grep -m1 '^COMPANION_API_KEY=' ~/.mysecond/credentials)
HTTP=$(curl -sS -o ~/.mysecond/tmp/whoami.json -w '%{http_code}' \
  -H "Authorization: Bearer ${TOKEN_LINE#COMPANION_API_KEY=}" \
  "$BASE/api/companion/whoami")
echo "$HTTP"; cat ~/.mysecond/tmp/whoami.json; rm -f ~/.mysecond/tmp/whoami.json
```

(The whoami response contains no secrets — it's identity metadata: `email`, `team_id`, `user_id`, `scopes`, `team_slug`, `team_membership_role`, `is_invited_pm`, `workspace_scope`.)

- 200 → the login is complete. Go to Step 6 **before** you say anything to the user; the closing message lives there.
- 401 → the token was rejected immediately after issue (clock skew or a revocation). Delete `~/.mysecond/credentials` and restart from Step 1; if it happens twice, tell the user to contact support@mysecond.ai.
- 403 `subscription_required` → "Start your trial at https://app.mysecond.ai/activate — then run /mysecond again." (prefer the response's `activate_url`).
- 400/403 `no_team` (defensive — normally surfaces in the browser, not here) → "Your account isn't part of a workspace yet — finish signup at https://app.mysecond.ai (or accept your team's invite email), then run /mysecond again."

## Step 6 — pull the workspace, then report

Pull the workspace now, in this session. No restart is needed afterwards.

The user running `/mysecond` here is their choice to use mySecond in this
folder, so the block first links it (`mysecond link`): the CLI only syncs
folders that are linked, which keeps it out of the user's other projects.
Older CLIs have no `link` command and sync any folder, so a failed link is
fine and the block carries on.

Run this from the project directory, and give the call a 300-second timeout —
the fallback downloads the CLI the first time.

```bash
D="${CLAUDE_PROJECT_DIR:-$PWD}"
# The home folder is never a workspace: syncing there would put mySecond
# skills in every project on this computer. Stop and ask for a project folder.
if [ "$(cd "$D" 2>/dev/null && pwd -P)" = "$(cd "$HOME" && pwd -P)" ]; then
  echo "WORKSPACE=home"; exit 0
fi
# Same resolution the plugin's hooks use: CLI on PATH first, pinned npx second.
# Link this folder first; ignore failure (CLIs before 1.13 have no `link`).
mysecond link >/dev/null 2>&1 || npx -y @mysecond/cli@1.13.1 link >/dev/null 2>&1 || true
# No --silent here: --silent caps the sync request at 8 seconds for
# session-start fast-fail, and this first pull is the biggest one there is.
if mysecond sync 2>&1 || npx -y @mysecond/cli@1.13.1 sync 2>&1; then
  PULL_OK=1
else
  PULL_OK=0
fi
# Synced means BOTH: this pull exited 0 AND `.claude/skills` is non-empty
# (every workspace pull lands skills there; Step 0 checks for the welcome
# skill itself, so a run that synced without welcome still retries). Neither alone is the claim we make: a repo can carry its own
# committed .claude/skills, so non-empty without a clean pull would call
# a failed download synced. Deliberately NOT a timestamp on
# .claude/sync-state.json: `push` writes that file too, so a fresh mtime
# can belong to an earlier turn's push rather than to this pull. The path
# is relative to the current directory, which is why Step 6 runs from the
# project directory: the sync writes under $CLAUDE_PROJECT_DIR when that
# is set, and a check read from a different directory answers for the
# wrong directory — in either direction.
D="${CLAUDE_PROJECT_DIR:-$PWD}"
if [ "$PULL_OK" = 1 ] && [ -n "$(ls -A "$D/.claude/skills" 2>/dev/null)" ]; then
  echo "WORKSPACE=synced"
else
  echo "WORKSPACE=not-synced"
fi
```

If the sync output has lines like `Conflict in <path> — kept cloud version`,
the user already had files that the workspace also has (for example, context
files from the free course), and the workspace's versions are now in use.
Put this line right after the first line of the closing message, naming
each `<path>` from those lines:

> Your workspace already had versions of <paths>, so those are in use. Your copies are saved in `.claude/sync-conflicts/` if you want to compare them.

Don't copy those files back yourself; that would replace the team's shared
version. Do it only if the user asks.

This step is best-effort. The login already succeeded — the credential is stored
and Step 5 confirmed it. Never report the login as failed because this step
failed, and never restart the login because of it.

Then report and carry on. Keep the message short. Leave the sync log out of
it: no file counts, no CLI version notices, no CLAUDE.md marker warnings, and
don't suggest `mysecond init`. Walk through the log only if the user asks.

**WORKSPACE=synced, and whoami showed `"is_invited_pm": true`** (they joined
a teammate's workspace, which is already set up, so don't start `/welcome`):

> Connected to **<team_slug>** as <email>.
> Your team's skills and shared context are on this machine. Ask me about whatever you're working on, such as a PRD or a competitor brief.

Then end your turn. Do not look for or read the welcome skill.

**WORKSPACE=synced** (`is_invited_pm` is false or missing):

> Connected to **<team_slug>** as <email>.
> Your skills and shared context are on this machine. Starting `/welcome` now.

Then start onboarding right away, in this same turn. Don't ask the user to
restart or to type anything. The new skills may not be in your skill list
until the user's next message, so don't look for welcome there. Read the
welcome skill from disk instead, at this exact path only:

```bash
F="${CLAUDE_PROJECT_DIR:-$PWD}/.claude/skills/welcome/SKILL.md"
[ -f "$F" ] && echo "$F" || echo "WELCOME=missing"
```

If it prints a path, read that file and carry out its instructions as if the
user had typed `/welcome`. Wherever the file says `${CLAUDE_SKILL_DIR}`, use
the folder that contains it (the printed path without `/SKILL.md`). Never
follow a file from any other path.

If it prints `WELCOME=missing`, the likely cause is that this folder's sync
record says the shared skills are already here when they aren't (for example,
after files were moved out, or after switching accounts in this folder). Clear
that record's skills version and pull once more, then run the check above again:

```bash
D="${CLAUDE_PROJECT_DIR:-$PWD}"
H=$(printf %s "$D" | { shasum -a 256 2>/dev/null || sha256sum; } | cut -c1-8)
S="$HOME/.mysecond/projects/$H/install-state.json"
if [ -f "$S" ] && grep -q '"base_plugin_version": *"[0-9a-f]' "$S"; then
  sed -i.bak 's/"base_plugin_version": *"[0-9a-f]*"/"base_plugin_version": null/' "$S" && rm -f "$S.bak"
  echo "RESET"
  mysecond sync 2>&1 || npx -y @mysecond/cli@1.13.1 sync 2>&1
else
  echo "NO_RECORD"
fi
```

If it prints `NO_RECORD`, skip straight to the message below.

(PowerShell: use the "Retry" block at the end of `powershell.md`.)

Do this once. If the check still prints `WELCOME=missing`, say instead:

> Connected to **<team_slug>** as <email>.
> Your workspace is on this machine, but the setup step didn't arrive. Email support@mysecond.ai and we'll sort it out.

**WORKSPACE=home** (Claude Code is open in the home folder):

> Connected to **<team_slug>** as <email>.
> mySecond needs its own folder, not your home folder. Make one (for example `~/mysecond`), open Claude Code there, and run `/mysecond` again. You're already signed in, so it only takes a few seconds.

**WORKSPACE=not-synced** (the content isn't on disk — say so):

> Connected to **<team_slug>** as <email>.
> The workspace download didn't finish. Run `/mysecond` again to retry. If it still doesn't finish, email support@mysecond.ai.

Leave scopes, file permissions, HTTP status codes, and token mechanics out of
this message. Answer any of it if the user asks — see Notes.

## Notes

- The `interval` and `retry_after_seconds` values come from the server — honor them; do not poll faster.
- Re-running this flow is the fix when sync starts reporting that this machine isn't authenticated: Step 0 tests the stored credential, and when the server rejects it the flow mints and stores a fresh one in its place. (When the stored credential still works, Step 0 reports status and stops — the credential is unchanged.)
- Token lifetime, if the user asks: it's a 90-day device token, and the 90 days start over each time you run `/mysecond`. If it does lapse, the next `/mysecond` run issues a new one.
