// Runs the PowerShell blocks of skills/mysecond/powershell.md, exactly as
// written, against a local stand-in for the app.mysecond.ai device-login
// endpoints. Windows only. Checks every step's output, that the stored
// credential is in the exact format the CLI reads, and that the token never
// appears in any output.
//
//   node .github/scripts/ps-login-e2e.mjs <powershell exe: pwsh|powershell>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shell = process.argv[2] || 'pwsh';
const md = fs.readFileSync(path.join(root, 'skills/mysecond/powershell.md'), 'utf8').replace(/\r\n/g, '\n');

// "## Step N" heading -> its powershell blocks, in order.
const steps = {};
let cur = null;
// Any other "## " heading (e.g. the "Retry" section) ends the current step.
for (const part of md.split(/^(## Step \d+|## (?!Step \d)[^\n]*)/m)) {
  if (part === undefined) continue;
  const h = part.match(/^## Step (\d+)$/);
  if (h) { cur = h[1]; continue; }
  if (/^## /.test(part)) { cur = null; continue; }
  if (cur) steps[cur] = [...part.matchAll(/```powershell\n([\s\S]*?)```/g)].map((m) => m[1]);
}

const TOKEN = 'msd_ci_secret_token_value_1234567890';
const DEVICE_CODE = 'dc_ci_1';
let polls = 0;
let approved = false;
const server = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url === '/api/companion/device/code' && req.method === 'POST')
      return json(200, { user_code: 'WXYZ-1234', device_code: DEVICE_CODE, verification_uri: 'http://127.0.0.1/device', verification_uri_complete: 'http://127.0.0.1/device', expires_in: 900, interval: 1 });
    if (req.url === '/api/companion/device/token' && req.method === 'POST') {
      let dc = null; try { dc = JSON.parse(body).device_code; } catch {}
      if (dc !== DEVICE_CODE) return json(400, { error: 'invalid' });
      polls += 1;
      return !approved || polls < 2 ? json(400, { error: 'authorization_pending' }) : json(200, { access_token: TOKEN, token_type: 'bearer' });
    }
    if (req.url === '/api/companion/whoami') {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: 'unauthorized' });
      return json(200, { email: 'pm@example.com', team_slug: 'acme', is_invited_pm: false });
    }
    json(404, { error: 'not_found' });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// A fake CLI so Step 6's sync "lands" a workspace.
const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'pmos-ps-bin-'));
fs.writeFileSync(path.join(bin, 'fake.cjs'), `const fs=require('fs'),p=require('path');const d=p.join(process.env.CLAUDE_PROJECT_DIR,'.claude','skills','welcome');fs.mkdirSync(d,{recursive:true});fs.writeFileSync(p.join(d,'SKILL.md'),'# welcome');console.log('mysecond: synced');`);
fs.writeFileSync(path.join(bin, 'mysecond.cmd'), '@node "%~dp0fake.cjs" %*\r\n');
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'pmos-ps-proj-'));

const home = os.homedir();
fs.rmSync(path.join(home, '.mysecond'), { recursive: true, force: true });

// Same way Claude Code's PowerShell tool hands over a command: one encoded
// string. Async on purpose: spawnSync would block this process's event loop,
// so the stand-in server above could never answer PowerShell's requests.
const runPs = (script) => new Promise((resolve) => {
  const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    cwd: proj, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, COMPANION_API_URL: BASE, CLAUDE_PROJECT_DIR: proj, PATH: bin + path.delimiter + process.env.PATH },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const t = setTimeout(() => { child.kill(); out += '\nTIMED OUT'; }, 120000);
  child.on('close', () => { clearTimeout(t); resolve(out); });
  child.on('error', (e) => { clearTimeout(t); resolve('SPAWN ERROR: ' + e.message); });
});

const fails = [];
const check = (name, out, re) => {
  const ok = re.test(out) && !/S="Error"|\+ CategoryInfo/.test(out);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}\n    ${out.trim().replace(/\n/g, '\n    ')}`);
  if (!ok) fails.push(name);
  if (out.includes(TOKEN)) fails.push(name + ': TOKEN LEAKED IN OUTPUT');
  if (out.includes(DEVICE_CODE)) fails.push(name + ': DEVICE CODE LEAKED IN OUTPUT');
};

check('step 0 (not connected yet)', await runPs(steps['0'][0]), /WELCOME=absent[\s\S]*SKILLS=empty/);
check('step 1 (mint code)', await runPs(steps['1'][0]), /(^|\n)200\r?\n[\s\S]*USER_CODE=WXYZ-1234[\s\S]*NEXT=/);
// Not approved yet: a short chunk must end by printing the code and page again.
const shortPoll = steps['3'][0].replace('AddSeconds(45)', 'AddSeconds(4)');
if (shortPoll === steps['3'][0]) fails.push('step 3 chunk length changed: update this test');
check('step 3 (still waiting)', await runPs(shortPoll), /STATUS=pending[\s\S]*USER_CODE=WXYZ-1234[\s\S]*APPROVE_AT=http[\s\S]*NEXT=/);
approved = true; polls = 0;
check('step 3 (poll)', await runPs(steps['3'][0]), /STATUS=ok/);
check('step 4 (store token)', await runPs(steps['4'][0]), /credentials written/);
const cred = fs.readFileSync(path.join(home, '.mysecond', 'credentials'));
const credOk = cred.toString('utf8') === `COMPANION_API_KEY=${TOKEN}\n` && cred[0] !== 0xef;
console.log(`${credOk ? 'PASS' : 'FAIL'} credentials file is exactly COMPANION_API_KEY=<token>\\n, UTF-8, no BOM`);
if (!credOk) fails.push('credentials format');
const leftover = ['token.json', 'code.json'].filter((f) => fs.existsSync(path.join(home, '.mysecond', 'tmp', f)));
console.log(`${leftover.length ? 'FAIL' : 'PASS'} step 4 removed the token response (left: ${leftover.join(', ') || 'none'})`);
if (leftover.length) fails.push('token response left on disk');
check('step 5 (whoami)', await runPs(steps['5'][0]), /(^|\n)200\r?\n[\s\S]*"team_slug":"acme"/);
check('step 0 (connected)', await runPs(steps['0'][0]), /(^|\n)200\r?\n[\s\S]*acme/);
check('step 6 (pull)', await runPs(steps['6'][0]), /WORKSPACE=synced/);
check('step 6 (find welcome)', await runPs(steps['6'][1]), /welcome[\\/]SKILL\.md/);

server.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : `\nALL POWERSHELL LOGIN STEPS PASSED (${shell})`);
process.exit(fails.length ? 1 : 0);
