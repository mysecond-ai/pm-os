// Runs every hook command string from plugin.json, exactly as written, in
// each shell Claude Code may use for it on this OS, with a hook event on
// stdin. Each run must exit 0, print nothing extra, and reach the (fake)
// mySecond CLI with the event on its stdin.
//   macOS / Linux: sh
//   Windows: Git Bash (if installed), Windows PowerShell 5.1, PowerShell 7
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Run from a copy whose path has a space and an ampersand, like
// C:\Users\Jane Doe\ or R&D profile folders.
const root = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pmos root-'))), 'Jane Doe & R&D', 'pm-os');
fs.mkdirSync(path.dirname(root), { recursive: true });
fs.cpSync(repo, root, { recursive: true, filter: (src) => !src.includes(`${path.sep}.git${path.sep}`) && !src.endsWith(`${path.sep}.git`) });
const win = process.platform === 'win32';
const plugin = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin/plugin.json'), 'utf8'));

const bin = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pmos-sh-')));
const log = path.join(bin, 'calls.log');
fs.writeFileSync(path.join(bin, 'fake.cjs'), `const fs=require('fs');let i='';try{i=fs.readFileSync(0,'utf8')}catch{};fs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ')+' stdin='+i.length+'\\n');`);
fs.writeFileSync(path.join(bin, 'mysecond'), '#!/bin/sh\nexec node "$(dirname "$0")/fake.cjs" "$@"\n', { mode: 0o755 });
if (win) fs.writeFileSync(path.join(bin, 'mysecond.cmd'), '@node "%~dp0fake.cjs" %*\r\n');

const shells = [];
if (!win) shells.push(['sh', (c) => ['sh', ['-c', c]]]);
else {
  const gitBash = ['C:\\Program Files\\Git\\bin\\bash.exe'].find((p) => fs.existsSync(p));
  if (gitBash) shells.push(['git-bash', (c) => [gitBash, ['-c', c]]]);
  for (const ps of ['powershell', 'pwsh']) shells.push([ps, (c) => [ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(c, 'utf16le').toString('base64')]]]);
}

// Claude Code substitutes ${CLAUDE_PLUGIN_ROOT} before the shell sees it
// (forward slashes under Git Bash, native paths in PowerShell).
const hooks = [];
for (const [ev, groups] of Object.entries(plugin.hooks))
  for (const g of groups) for (const h of g.hooks) hooks.push([ev, h.command]);

let fails = 0;
for (const [name, mk] of shells) {
  for (const [ev, raw] of hooks) {
    const rootSub = name === 'git-bash' ? root.replace(/\\/g, '/') : root;
    const cmd = raw.replaceAll('${CLAUDE_PLUGIN_ROOT}', rootSub);
    const sub = cmd.match(/hook\.mjs" (\S+)/)[1];
    fs.writeFileSync(log, '');
    const event = JSON.stringify({ hook_event_name: ev, session_id: 'ci', cwd: bin });
    const [file, args] = mk(cmd);
    const r = spawnSync(file, args, { input: event, encoding: 'utf8', timeout: 60000, env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH } });
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
    const out = (r.stdout || '').trim();
    const ok = r.status === 0 && out === '' && calls.length === 1 && calls[0] === `${sub} --silent stdin=${event.length}`;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ev} -> ${calls.join(' | ') || '(no CLI call)'} exit=${r.status}${out ? ' stdout=' + JSON.stringify(out) : ''}`);
    if (!ok) { fails++; if (r.stderr) console.log('   stderr:', r.stderr.slice(0, 500)); }
  }
}
console.log(fails ? `\n${fails} FAILED` : '\nALL HOOK COMMANDS PASS IN EVERY SHELL');
process.exit(fails ? 1 : 0);
