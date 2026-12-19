// Unit checks for scripts/autoupdate.mjs: every rule in its header comment.
//   node .github/scripts/autoupdate-test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { enableAutoUpdate } from '../../scripts/autoupdate.mjs';
const mk = (settings, known, raw) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'au-')); if (raw !== undefined) fs.writeFileSync(path.join(d,'settings.json'), raw); else if (settings) fs.writeFileSync(path.join(d,'settings.json'), JSON.stringify(settings)); if (known) { fs.mkdirSync(path.join(d,'plugins')); fs.writeFileSync(path.join(d,'plugins','known_marketplaces.json'), JSON.stringify(known)); } return d; };
const src = { source: { source: 'url', url: 'https://x/m.json' } };
const cases = [
  ['declared, unset', mk({ extraKnownMarketplaces: { mysecond: { ...src } }, other: 1 }), 'enabled'],
  ['already on', mk({ extraKnownMarketplaces: { mysecond: { ...src, autoUpdate: true } } }), 'on'],
  ['user off in settings', mk({ extraKnownMarketplaces: { mysecond: { ...src, autoUpdate: false } } }), 'off-by-user'],
  ['user off in known', mk({ extraKnownMarketplaces: { mysecond: { ...src } } }, { mysecond: { autoUpdate: false } }), 'off-by-user'],
  ['not declared', mk({ extraKnownMarketplaces: {} }), 'not-declared'],
  ['older install, only in known', mk({ theme: 'dark' }, { mysecond: { source: { source: 'github', repo: 'mysecond-ai/pm-os' }, installLocation: '/x' } }), 'enabled-known'],
  ['older install, user off in known', mk({}, { mysecond: { source: { source: 'github', repo: 'mysecond-ai/pm-os' }, autoUpdate: false } }), 'off-by-user'],
  ['no settings', mk(null), 'no-settings'],
  ['unparsable', mk(null, null, '{ broken'), 'unreadable'],
];
let bad = 0;
for (const [n, d, want] of cases) {
  const before = fs.existsSync(path.join(d,'settings.json')) ? fs.readFileSync(path.join(d,'settings.json'),'utf8') : null;
  if (n === 'declared, unset' && process.platform !== 'win32') fs.chmodSync(path.join(d,'settings.json'), 0o640);
  const got0 = enableAutoUpdate({ CLAUDE_CONFIG_DIR: d });
  const got = got0 === 'enabled' && want === 'enabled-known' ? 'enabled-known' : got0;
  const after = fs.existsSync(path.join(d,'settings.json')) ? fs.readFileSync(path.join(d,'settings.json'),'utf8') : null;
  if (want === 'enabled-known') {
    const j = JSON.parse(after);
    const ok2 = got === want && j.theme === 'dark' && j.extraKnownMarketplaces.mysecond.autoUpdate === true && j.extraKnownMarketplaces.mysecond.source.repo === 'mysecond-ai/pm-os' && Object.keys(j.extraKnownMarketplaces.mysecond).length === 2;
    console.log(`${ok2 ? 'PASS' : 'FAIL'} ${n}: ${got0} ${JSON.stringify(j.extraKnownMarketplaces)}`); if (!ok2) bad++;
    continue;
  }
  let ok = got === want && (want === 'enabled' ? JSON.parse(after).extraKnownMarketplaces.mysecond.autoUpdate === true && JSON.parse(after).other === 1 && JSON.parse(after).extraKnownMarketplaces.mysecond.source.url === 'https://x/m.json' && (process.platform === 'win32' || (fs.statSync(path.join(d,'settings.json')).mode & 0o777) === 0o640) : after === before);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}: ${got}`); if (!ok) bad++;
  if (fs.readdirSync(d).some(f => f.includes('.tmp'))) { console.log('FAIL tmp left'); bad++; }
}
if (process.platform !== 'win32') { // symlinks need admin on Windows
// symlinked settings: writes through to the target, keeps the link
const d = mk(null); const t = path.join(d, 'real.json'); fs.writeFileSync(t, JSON.stringify({ extraKnownMarketplaces: { mysecond: { ...src } } })); fs.symlinkSync(t, path.join(d, 'settings.json'));
const g = enableAutoUpdate({ CLAUDE_CONFIG_DIR: d });
const ok = g === 'enabled' && fs.lstatSync(path.join(d,'settings.json')).isSymbolicLink() && JSON.parse(fs.readFileSync(t,'utf8')).extraKnownMarketplaces.mysecond.autoUpdate === true;
console.log(`${ok ? 'PASS' : 'FAIL'} symlinked settings: ${g}`); if (!ok) bad++;
const d2 = mk(null); fs.symlinkSync(path.join(d2,'gone.json'), path.join(d2,'settings.json'));
const g2 = enableAutoUpdate({ CLAUDE_CONFIG_DIR: d2 }); console.log(`${g2 === 'no-settings' && !fs.existsSync(path.join(d2,'gone.json')) ? 'PASS' : 'FAIL'} dangling symlink: ${g2}`);
if (g2 !== 'no-settings') bad++;
}
console.log(bad ? `\n${bad} FAILED` : '\nAUTOUPDATE RULES PASS');
process.exit(bad ? 1 : 0);
