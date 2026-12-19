// End-to-end check that the plugin's hooks really fire in a real Claude Code
// session, on this OS and shell setup. No API key needed: a local stand-in
// for the Anthropic API answers the session (one Write, then "done"), and a
// fake `mysecond` on PATH records each hook call.
//
//   node .github/scripts/hook-e2e.mjs <plugin-dir> [--expect-pass|--report-only]
//
// Prints which hook commands ran. With --expect-pass, exits 1 unless sync,
// emit-event, artifact-sync and push all ran with their stdin event.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = path.resolve(process.argv[2] || '.');
const mode = process.argv[3] || '--expect-pass';
const win = process.platform === 'win32';

// Long path form: Windows temp is often an 8.3 short name (RUNNER~1), which
// Claude Code treats as outside the project folder.
const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pmos-e2e-')));
const bin = path.join(work, 'bin');
const cfg = path.join(work, 'cfg');
const proj = path.join(work, 'proj');
const log = path.join(work, 'hooks.log');
for (const d of [bin, cfg, proj]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(log, '');

// Fake CLI: one JS file plus a launcher per OS (npm installs the same pair).
fs.writeFileSync(path.join(bin, 'fake-mysecond.cjs'), `
const fs = require('fs');
let input = ''; try { input = fs.readFileSync(0, 'utf8'); } catch {}
fs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + ' stdin=' + input.length + ' execpath=' + (process.env.CLAUDE_CODE_EXECPATH ? 'set' : 'unset') + '\\n');
`);
// npm on Windows installs both a .cmd shim and an extensionless sh shim
// (for Git Bash), so a fair test has both.
const shShim = `#!/bin/sh\nexec node "$(dirname "$0")/fake-mysecond.cjs" "$@"\n`;
fs.writeFileSync(path.join(bin, 'mysecond'), shShim, { mode: 0o755 });
if (win) fs.writeFileSync(path.join(bin, 'mysecond.cmd'), '@node "%~dp0fake-mysecond.cjs" %*\r\n');

const claude = 'claude'; // shell: true on Windows resolves claude.cmd or claude.exe
const env = { ...process.env, CLAUDE_CONFIG_DIR: cfg };
const sh = (args) => {
  const r = spawnSync(claude, args, { env, encoding: 'utf8', shell: win });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); throw new Error('claude ' + args.join(' ') + ' failed'); }
};
sh(['plugin', 'marketplace', 'add', pluginDir]);
sh(['plugin', 'install', 'pm-os@mysecond']);

const port = 8000 + Math.floor(Math.random() * 1000);
const note = path.join(proj, 'note.md');
const mock = spawn(process.execPath, [path.join(here, 'mock-anthropic.mjs'), String(port)], {
  env: { ...process.env, MOCK_WRITE: note }, stdio: ['ignore', 'ignore', 'pipe'],
});
let mockLog = ''; mock.stderr.on('data', (d) => (mockLog += d));
await new Promise((r) => setTimeout(r, 1500));

const run = spawnSync(claude, ['-p', 'write a note', '--allowedTools', 'Write'], {
  cwd: proj, encoding: 'utf8', shell: win, timeout: 180000, input: '',
  env: { ...env, PATH: bin + path.delimiter + process.env.PATH, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: 'sk-ant-ci-dummy' },
});
mock.kill();
await new Promise((r) => mock.once('close', r));
console.log('claude exit:', run.status, (run.stdout || '').trim().slice(-200));
if (run.status !== 0 || !fs.existsSync(note)) console.log('stderr:', run.stderr, '\nmock log:\n' + mockLog);
console.log('mock saw:', mockLog.split('\n').filter((l) => l.includes('POST')).length, 'model requests');
console.log('note.md written:', fs.existsSync(note));
const calls = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
console.log('hook calls:\n  ' + (calls.join('\n  ') || '(none)'));

const need = ['sync', 'emit-event', 'artifact-sync', 'push'];
const missing = need.filter((c) => !calls.some((l) => l.startsWith(c + ' --silent') && !/stdin=0 /.test(l)));
if (missing.length) console.log('MISSING:', missing.join(', '));
else console.log('ALL HOOKS RAN');
if (mode === '--expect-pass' && (missing.length || !fs.existsSync(note))) process.exit(1);
