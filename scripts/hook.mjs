#!/usr/bin/env node
// Runs one mySecond CLI command for a plugin hook, on every OS.
//
// Why this file exists: the hooks used to be `bash -lc '...'` strings. On
// Windows without Git for Windows (the usual PM laptop), Claude Code runs
// hook strings in PowerShell, where `bash` doesn't exist, so sync, push and
// artifact upload silently never ran. plugin.json now starts this script in
// exec form (`node` + args), which needs no shell at all.
//
//   macOS / Linux: runs the exact command string the hooks always ran, in
//                  `bash -lc`, so behavior there is unchanged.
//   Windows:       runs `mysecond <cmd> --silent` (the npm .cmd shim needs a
//                  shell), then the pinned npx fallback for sync and push.
//
// Always exits 0: a hook must never block or break the user's session.
// The pinned version below is rewritten by scripts/set-cli-pin.sh and
// checked by scripts/check-allowlist.sh rule 5.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PINNED = '@mysecond/cli@1.12.0';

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

// stdout passes through (SessionStart output becomes session context, as
// before); stderr is dropped, as the old `2>/dev/null` did.
const run = (file, args, shell) => {
  const r = spawnSync(file, args, {
    input,
    stdio: ['pipe', 'inherit', 'ignore'],
    shell,
    windowsHide: true,
  });
  return r.status === 0;
};

try {
  if (process.platform === 'win32') {
    if (!run('mysecond', [cmd, '--silent'], true) && withNpx) {
      run('npx', ['-y', PINNED, cmd, '--silent'], true);
    }
  } else {
    let line = `mysecond ${cmd} --silent 2>/dev/null`;
    if (withNpx) line += ` || npx -y ${PINNED} ${cmd} --silent 2>/dev/null`;
    line += ' || true';
    const r = spawnSync('bash', ['-lc', line], { input, stdio: ['pipe', 'inherit', 'ignore'] });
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
