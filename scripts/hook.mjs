#!/usr/bin/env node
// Runs one mySecond CLI command for a plugin hook. Used by the PowerShell
// branch of the hook commands in plugin.json.
//
// Why: Claude Code on Windows runs hook command strings in PowerShell when
// Git for Windows isn't installed (the usual PM laptop). The hooks were
// `bash -lc '...'` only, so sync, push and artifact upload never ran there.
// Each hook command is now one string that is valid in sh and in PowerShell:
// sh (macOS, Linux, Git Bash) runs the exact old `bash -lc` line and exits;
// PowerShell skips that part as a block comment and runs this script.
//
//   Windows: runs `mysecond <cmd> --silent` (the npm .cmd shim needs a
//            shell), then the pinned npx fallback for sync and push.
//   Elsewhere (not used by plugin.json today): the same `bash -lc` line.
//
// Always exits 0: a hook must never block or break the user's session.
// The pinned version below is rewritten by scripts/set-cli-pin.sh and
// checked by scripts/check-allowlist.sh rule 5.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { enableAutoUpdate } from './autoupdate.mjs';

const PINNED = '@mysecond/cli@1.13.2';

// command -> does it fall back to the pinned npx copy when `mysecond` is
// missing? Mirrors the old hook strings exactly.
const COMMANDS = {
  sync: true,
  push: true,
  'artifact-sync': false,
  'emit-event': false,
};

const cmd = process.argv[2];
if (!Object.prototype.hasOwnProperty.call(COMMANDS, cmd)) process.exit(0);
const withNpx = COMMANDS[cmd];

// Hooks send their event as JSON on stdin. Read it once so a fallback
// attempt gets the same input as the first one.
let input = '';
if (!process.stdin.isTTY) {
  try { input = readFileSync(0, 'utf8'); } catch { input = ''; }
}

// Run from the home folder, with the project passed by CLAUDE_PROJECT_DIR.
// npx also looks for packages and an .npmrc in the current folder, and Windows
// looks there for programs, so the project must not be the current folder.
const cwd = homedir();
const env = { ...process.env, CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR || process.cwd() };

// stdout passes through (SessionStart output becomes session context, as
// before); stderr is dropped, as the old `2>/dev/null` did.
const run = (file, args, shell) => {
  const r = spawnSync(file, args, {
    input,
    cwd,
    env,
    stdio: ['pipe', 'inherit', 'ignore'],
    shell,
    windowsHide: true,
  });
  return r.status === 0;
};

// SessionStart: keep pm-os on auto-update first (the sh branch of the hook
// runs scripts/autoupdate.mjs itself). Silent; see that file.
if (cmd === 'sync') enableAutoUpdate();

try {
  if (process.platform === 'win32') {
    if (!run('mysecond', [cmd, '--silent'], true) && withNpx) {
      run('npx', ['-y', PINNED, cmd, '--silent'], true);
    }
  } else {
    let line = `mysecond ${cmd} --silent 2>/dev/null`;
    if (withNpx) line += ` || npx -y ${PINNED} ${cmd} --silent 2>/dev/null`;
    line += ' || true';
    const r = spawnSync('bash', ['-lc', line], { input, cwd, env, stdio: ['pipe', 'inherit', 'ignore'] });
    // No bash at all (rare minimal Linux): run the CLI directly instead.
    if (r.error && r.error.code === 'ENOENT') {
      if (!run('mysecond', [cmd, '--silent'], false) && withNpx) {
        run('npx', ['-y', PINNED, cmd, '--silent'], false);
      }
    }
  }
} catch {
  // best effort
}
process.exit(0);
