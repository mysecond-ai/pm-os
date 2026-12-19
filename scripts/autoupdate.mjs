#!/usr/bin/env node
// Keeps pm-os on auto-update. Run by the SessionStart hook (both the sh and
// the PowerShell branch), silently, before `mysecond sync`.
//
// Why a hook and not /mysecond: Claude Code leaves background auto-update OFF
// for third-party marketplaces, so fixes to pm-os never reached anyone who
// didn't flip the switch in /plugin. /mysecond Step 0 used to set it, but
// real Claude sessions on macOS and Windows skipped that part, so it was
// never set. A hook runs every session without depending on the model.
//
// Same switch as /plugin > Marketplaces > mysecond > auto-update: the
// `autoUpdate` field of the user's `extraKnownMarketplaces.mysecond` entry,
// which Claude Code reads first (docs: plugins/loading, "Which marketplaces
// and plugins auto-update"). Rules:
//   - only when the mysecond marketplace is installed: declared in the user
//     settings (adding or installing it does that), or, for older installs,
//     recorded in known_marketplaces.json, whose exact source is then copied
//     into the settings entry. Never invents or changes a source;
//   - never overrides a choice: a boolean already there stays, and an "off"
//     recorded in known_marketplaces.json by the /plugin toggle stays off.
//     (Deleting the field by hand counts as no choice: it comes back on.);
//   - never rewrites a settings file it can't parse or that is a dangling
//     symlink; writes atomically and keeps the file's mode.
// Prints nothing and always exits 0.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function enableAutoUpdate(env = process.env) {
  try {
    const cfg = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const p = path.join(cfg, 'settings.json');
    if (!fs.existsSync(p)) return 'no-settings';
    let s;
    try { s = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return 'unreadable'; }
    if (!isObj(s)) return 'unreadable';
    let known;
    try {
      const kp = path.join(env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(cfg, 'plugins'), 'known_marketplaces.json');
      const k = JSON.parse(fs.readFileSync(kp, 'utf8'));
      if (isObj(k) && isObj(k.mysecond)) known = k.mysecond;
    } catch { /* no record */ }
    if (s.extraKnownMarketplaces === undefined && isObj(known?.source)) s.extraKnownMarketplaces = {};
    if (!isObj(s.extraKnownMarketplaces)) return 'not-declared';
    let e = s.extraKnownMarketplaces.mysecond;
    if (e === undefined && isObj(known?.source)) {
      // Installed before Claude Code declared marketplaces in settings: declare
      // it with the exact source Claude Code already uses, so the switch sticks.
      e = s.extraKnownMarketplaces.mysecond = { source: known.source };
    }
    if (!isObj(e)) return 'not-declared';
    if (typeof e.autoUpdate === 'boolean') return e.autoUpdate ? 'on' : 'off-by-user';
    if (known && known.autoUpdate === false) return 'off-by-user';
    e.autoUpdate = true;
    const real = fs.realpathSync(p);
    const mode = fs.statSync(real).mode & 0o777;
    const tmp = `${real}.mysecond-${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode });
      fs.chmodSync(tmp, mode);
      fs.renameSync(tmp, real);
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* renamed */ }
    }
    return 'enabled';
  } catch {
    return 'skipped';
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = enableAutoUpdate();
  if (process.argv.includes('--print')) console.log(`AUTOUPDATE=${r}`);
  process.exit(0);
}
