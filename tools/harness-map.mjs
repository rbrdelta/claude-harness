#!/usr/bin/env node
// Harness map: the whole setup as a graph, generated from the live files, with the gaps marked.
// Why (2026-11-23): the rule count is one problem; the systematic gaps between the pieces are another, and
// nobody could see them. Generated, not drawn, so it can be rerun after a trim or a fix and show before and
// after.
//
// Three layers, as the files show them:
//   always loaded     instruction files, memory indexes, what the session-start hooks run
//   looked up         vault notes and folders, the work-item database, outside sources (found by reference)
//   on a schedule     systemd user timers, crontab, plus what the repo declares for Windows and the cloud
// Edges = what feeds what: each job's script is followed into the scripts and prompts it names, and every
// reference to a store is recorded with its file and line. Direction (reads / writes) comes from the call
// used or the wording on that line; where neither says, the edge is a "mention".
//
// Read-only. Never opens anything under a Confidential folder, a personal phone note, the phone-notes
// database, or Daily Standard reflections. It does not run any hook (the health check can start a sync).
//
//   node harness-map.mjs [--out <note.md>] [--html <page.html>] [--json] [--public]
//     --html     the same graph drawn as one page: four columns, every wire with its file and line, gaps marked
//     --public   leaves out vault paths and workstream names (counts only), for sharing
// What it cannot see is printed in the note: cloud schedules, Windows Task Scheduler state, what a model
// chose to read in a session (missed inference needs session traces, not a file map).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHtml } from './harness-map-html.mjs';

const E = process.env;
const HOME = E.HARNESS_MAP_HOME || E.HOME;
const REPO = E.HARNESS_MAP_REPO || join(dirname(fileURLToPath(import.meta.url)), '..');
const VAULT = E.HARNESS_MAP_VAULT || '/mnt/c/MCP';
const UNITS = E.HARNESS_MAP_SYSTEMD || join(HOME, '.config/systemd/user');
const SETTINGS = join(HOME, '.claude/settings.json');
const DS = E.HARNESS_MAP_DS === undefined ? join(HOME, 'projects/active/daily-standard/scripts/ds.mjs') : E.HARNESS_MAP_DS;
const NOW = E.HARNESS_MAP_NOW ? Date.parse(E.HARNESS_MAP_NOW) : Date.now();
const OFF_LIMITS = /\/Confidential(\/|$)|\/Personal(\/|$)|reflections?|day-notes?/i;

// ---------- small helpers ----------
const read = (f) => { try { return OFF_LIMITS.test(f) ? '' : readFileSync(f, 'utf8'); } catch { return ''; } };
const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
const isDir = (f) => { try { return statSync(f).isDirectory(); } catch { return false; } };
const real = (f) => { try { return realpathSync(f); } catch { return f; } };
const ls = (d) => { try { return readdirSync(d).sort(); } catch { return []; } };
const words = (t) => (t.match(/\S+/g) || []).length;
const tilde = (f) => (f.startsWith(HOME) ? '~' + f.slice(HOME.length) : f);
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- the declared part: interfaces to things outside the files ----------
// Everything in the vault is discovered by reference. Only the outside interfaces are named here, each by
// the call that reaches it. dir: r = reads from it, w = writes to it.
// The ways a script calls the work-item tool: ds.mjs <cmd>, $DS <cmd>, [DS, '<cmd>'], ds('<cmd>'), ds(['<cmd>']), "ds <cmd>" in a prompt.
const DS_CALL = '(?:ds\\.mjs[\'"]?[,\'" ]+|\\$\\{?DS\\}?[,\'" ]+|\\[DS,\\s*|\\bds(?:Run)?\\(\\[?|\\bds )[\'"]?';
export const INTERFACES = [
  { id: 'ds', name: 'Work-item database', kind: 'db', pats: [
    [new RegExp(DS_CALL + '(pull|pending|backlog|streams|gaps|focus|asks|status|slotted|day|ask-stats|tasks)\\b'), 'r'],
    [new RegExp(DS_CALL + '(task-set|task-add|incoming-add|applied|run-mark|one-set|outcome-met|week-set|ask-add|ask-close|ask-drop|ask-session|stream-load|task-load|task-drop)\\b'), 'w']] },
  { id: 'phone-out', name: "Phone Notes: Claude's notes for him", kind: 'tohim', pats: [
    [/\b(pm-note|emerging-note|tactical-add|tactical-remove|new-note|note-add)\.mjs/, 'w'], [/requests\.mjs['", ]+(done|waiting)/, 'w']] },
  { id: 'phone-in', name: 'Phone Notes app (his own notes)', kind: 'input', pats: [
    [/phone-notes\/scripts\/pull\.mjs/, 'r'], [/requests\.mjs['", ]+list/, 'r']] },
  { id: 'telegram-out', name: 'Telegram message to him', kind: 'tohim', pats: [[/telegram-notify\.sh|api\.telegram\.org\/bot[^ ]*sendMessage|sendMessage/, 'w']] },
  { id: 'telegram-in', name: 'Telegram replies from him', kind: 'input', pats: [[/getUpdates/, 'r']] },
  { id: 'claude-ai', name: 'claude.ai conversations', kind: 'input', pats: [[/npm run sync\b(?!:)|CLAUDE_SESSION_KEY|claude_session_key/, 'r']] },
  { id: 'notion', name: 'Notion pages', kind: 'input', pats: [[/npm run notion|notion_sync\.ts|NOTION_TOKEN/, 'r']] },
  { id: 'notion-review', name: 'Notion thought review list', kind: 'db', pats: [[/publish\.py['", ]+(apply|decide|open|ping)/, 'w'], [/publish\.py['", ]+(rows|stats|clicks)/, 'r']] },
  { id: 'web', name: 'The public web', kind: 'input', pats: [[/\bWebSearch\b|\bWebFetch\b/, 'r']] },
  { id: 'boards', name: 'Job boards (postings)', kind: 'input', pats: [[/\bjob_scan\.py\b/, 'r']] },
  { id: 'cloud-runs', name: 'Cloud task runs (his messages)', kind: 'input', pats: [[/\bRemoteTrigger\b/, 'r']] },
  { id: 'transcripts', name: 'Claude Code session transcripts', kind: 'input', pats: [[/\.claude\/projects\b|day-digest\.py/, 'r']] },
  { id: 'tracker', name: 'Job-search spreadsheet', kind: 'db', pats: [[/\.xlsx\b|\bopenpyxl\b|verify_tracker\.py/, 'r']] },
  { id: 'gmail', name: 'Email inbox', kind: 'input', pats: [[/\bimaplib\b|gmail\.googleapis|mcp__[A-Za-z_]*[Gg]mail|users\/me\/messages/, 'r']] },
  { id: 'linkedin', name: 'LinkedIn messages', kind: 'input', pats: [[/linkedin\.com\/(messaging|voyager)|linkedin[-_ ]?(api|cookie|session)/i, 'r']] },
  { id: 'meetings', name: 'Meeting notes and calendar', kind: 'input', pats: [[/mcp__[A-Za-z_]*(Granola|Calendar)|calendar\.googleapis/, 'r']] },
];
// Where a reply or a thought of his can arrive. The check: does any scheduled job read each one?
export const CHANNELS = ['phone-in', 'claude-ai', 'notion', 'transcripts', 'cloud-runs', 'gmail', 'linkedin', 'telegram-in', 'meetings'];
// Failures on record, in general terms, and the gap rule that would have shown each. "partly" and "no" are
// stated as such in the note: a file map shows missing wires, not a missed inference.
export const KNOWN_FAILURES = [
  { what: 'A written rule never reached the script that writes the messages', rule: 'code-beside-rules', caught: 'partly', why: 'The map shows each code-only job that sits beside prose rules and whether a test file sits with it. It cannot tell which rule the code ignores.' },
  { what: 'A request to Claude sat unbuilt for two weeks', rule: 'claude-items-unworked', caught: 'partly', why: 'The map shows work owned by Claude that no scheduled job picks up. A request that never became a work item is invisible to it.' },
  { what: 'A reply arrived on a channel no job reads', rule: 'channel-no-reader', caught: 'yes', why: 'The list of channels is declared by hand in the script; the check that a job reads each one is derived.' },
  { what: 'The health check runs inside the thing it watches', rule: 'watchdog-inside', caught: 'yes', why: 'Every check is scheduled inside the laptop\'s Linux; nothing outside it alerts.' },
  { what: 'A cloud task switched itself off and nothing local noticed', rule: 'cloud-unchecked', caught: 'yes', why: 'Shown as a missing check. The cloud schedule itself (on or off) is not visible to a script.' },
  { what: 'An event and a goal were both in hand in a session and were never joined', rule: null, caught: 'no', why: 'Missed inference with the context present. No file is missing, so a file map cannot see it; it needs session traces. The nearest wire the map can show is whether any job reads the events note.' },
];

// ---------- reading a script: variables, the files it names, the stores it touches ----------
function assignments(text) {
  const v = { HOME, VAULT };
  for (const m of text.matchAll(/^\s*(?:export\s+|const\s+|let\s+|local\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.+?)\s*;?\s*$/gm)) {
    let val = m[2];
    const dflt = /\$\{[A-Z0-9_]+:-([^}]*)\}/.exec(val); if (dflt) val = val.replace(dflt[0], dflt[1]);
    val = val.replace(/^(?:process\.env\.[A-Z0-9_]+\s*\|\|\s*|E\.[A-Z0-9_]+\s*\|\|\s*|os\.path\.expanduser\()+/, '');
    const q = /^([`'"])([^`'"]*)\1$/.exec(val); if (q) val = q[2]; else if (/[`'"(]/.test(val)) continue;
    if (val.length > 200 || /\$\(|\n/.test(val)) continue;
    if (!(m[1] in v)) v[m[1]] = val;
  }
  return v;
}
function substitute(line, vars) {
  let out = line;
  for (let i = 0; i < 3; i++) out = out.replace(/\$\{?([A-Z][A-Z0-9_]*)\}?/g, (all, n) => (n in vars && !vars[n].includes(all) ? vars[n] : all));
  return out.replace(/(^|[\s"'`=(])~\//g, `$1${HOME}/`);
}
const OTHER_REPO = (f) => f.startsWith(join(HOME, 'projects/active') + '/') && !f.startsWith(real(REPO) + '/') && !f.startsWith(REPO + '/');
const IN_REPO = (r) => r.startsWith(real(REPO) + '/');
const IN_SKILLS = (r) => r.startsWith(join(HOME, '.claude/skills') + '/');
const IN_VAULT = (r) => r.startsWith(VAULT + '/');
const COMMENT = /^\s*(#(?!!)|\/\/|\*)/;
// Files a script hands off to: a full path, a script run by an interpreter, a path under a variable, or an
// import. A name that only appears in a comment or in passing is not followed. Followed when it is a harness
// script or prompt, a skill file, or a script that lives in the vault; scripts inside another project are
// that project's interface and are not opened.
function namedFiles(file, text, vars) {
  const dirs = [dirname(file), REPO, join(REPO, 'tools'), join(REPO, 'triggers'), join(REPO, 'hooks')];
  for (const val of Object.values(vars)) if (val.startsWith('/') && isDir(val) && !OFF_LIMITS.test(val)) dirs.push(val);
  const prose = file.endsWith('.md');
  const found = new Set();
  const take = (tok) => {
    const tries = tok.startsWith('/') ? [tok] : dirs.map((d) => resolve(d, tok));
    for (const t of tries) {
      if (OFF_LIMITS.test(t) || !isFile(t)) continue;
      const r = real(t);
      if (r === real(file) || !(IN_REPO(r) || IN_SKILLS(r) || IN_VAULT(r))) continue;
      if (r.endsWith('.md') && !(IN_REPO(r) || IN_SKILLS(r))) continue;      // vault notes are stores, not code
      if (IN_REPO(r) && /\/(test|node_modules)\/|\/(CLAUDE|README)\.md$/.test(r)) continue;
      try { if (statSync(r).size > 400000) continue; } catch { continue; }
      found.add(r); return;
    }
  };
  for (const raw of text.split('\n')) {
    if (!prose && COMMENT.test(raw)) continue;
    const line = substitute(raw, vars);
    for (const m of line.matchAll(/(\/(?:home|mnt)\/[^"'`$()<>|;,\n]*?\.(?:sh|mjs|js|py|md))(?![\w.])/g)) take(m[1]);
    for (const m of line.matchAll(/(?:\b(?:python3?|node|bash|exec|source)|["']?\$\{?(?:PY|NODE|PYTHON)\}?["']?)\s+["']?(?:\$\{?\w+\}?\/)?([\w./-]+\.(?:py|mjs|js|sh))/g)) take(m[1]);
    for (const m of line.matchAll(/\$\{?[A-Za-z_]+\}?\/([\w./-]+\.(?:py|mjs|js|sh|md))/g)) take(m[1]);
    for (const m of line.matchAll(/from\s+['"](\.\.?\/[\w./-]+\.m?js)['"]/g)) take(m[1]);
  }
  return [...found];
}
export function closure(entry, depth = 4) {
  const seen = new Map();
  const walk = (f, d) => {
    const r = real(f);
    if (seen.has(r) || !isFile(r) || OFF_LIMITS.test(r)) return;
    const text = read(r); seen.set(r, text);
    if (d <= 0) return;
    for (const n of namedFiles(r, text, assignments(text))) walk(n, IN_VAULT(r) ? 0 : d - 1);
  };
  walk(entry, depth);
  return seen;
}

const W_CODE = /writeFileSync|appendFileSync|write_text|(^|[^<2&])>>?\s*["']?\$|open\([^)]*['"][wa]['"]|\btee\b|\bcp\b|\bmv\b/;
// An existence test ([ -f ], existsSync) is not a read.
const R_CODE = /readFileSync|read_text|\bcat\b|\bgrep\b|\btail\b|\bhead\b|\bls\b|open\(/;
const W_VERB = /\b(writes?|written|rewrites?|rewriting|appends?|creates?|saves?|refresh(?:es)?|updates?|adds?|edits?|restores?|into|onto|on top of)\b[^.;]*$/i;
const R_VERB = /\b(cat|grep|tail|head|ls|readFileSync\(|read_text|reads?|reading|from|scans?|checks?|loads?|opens?|using|against|look(?:s|ing)? (?:at|in)|search(?:es)?|see|per)\b[^.;]*$/i;
// Direction of one reference: the redirect or call it sits in, else the verb of its own clause.
function dirAt(line, at, len) {
  // The words before the reference, with the front of its own path (the folders it sits under) taken off.
  const before = line.slice(Math.max(0, at - 160), at).replace(/(^|[\s"'`=(])(?:\/|~\/|\$\{?\w+\}?\/)(?:[\w.@-]+(?: [\w.@-]+){0,3}\/)*$/, '$1'); const after = line.slice(at + len, at + len + 50);
  const w = /(>>?|\btee(\s+-a)?|writeFileSync\(|appendFileSync\()\s*["'`]?$/.test(before) || W_VERB.test(before) || /^["'`]?\s*,\s*['"][wa]['"]/.test(after) || /^[`'")\s]*(is rewritten|is the only file it edits)/.test(after);
  const r = /<\s*["'`]?$/.test(before) || R_VERB.test(before);
  return w && r ? 'rw' : w ? 'w' : r ? 'r' : 'm';
}
const dirCode = (line) => { const w = W_CODE.test(line), r = R_CODE.test(line); return w && r ? 'rw' : w ? 'w' : r ? 'r' : 'm'; };
const mergeDir = (a, b) => (!a ? b : a === b ? a : a === 'm' ? b : b === 'm' ? a : 'rw');

// Vault references, discovered: a note path, or a folder under Sources/.
const NOTE_RE = /(?:^|[\s"'`(/])((?:Inbox|Meta|Sources|job search\/[^/"'`\n]+)\/[^"'`\n|<>]*?\.md)\b/g;
const FOLDER_RE = /\bSources\/([A-Z][A-Za-z]+(?:-[A-Z][A-Za-z]+)*)\b/g;
const canon = (p) => p.replace(/\$\{?[A-Za-z_]+\}?|\$\([^)]*\)|YYYY-MM(?:-DD)?|\d{4}-\d\d(?:-\d\d)?|<[^>]+>|\*/g, '*').replace(/\s*—\s*\*.*$/, ' — *').replace(/\s+/g, ' ').trim();
const STATE_RE = /\.claude\/((?!hooks|projects|skills|logs|plugins|memory|channels)[a-z][a-z-]+)\//g;
const noteName = (c) => { const b = c.replace(/^.*\//, '').replace(/\.md$/, ''); return /^(CLAUDE|README)$/.test(b) ? `rules file of ${c.replace(/\/[^/]*$/, '').replace(/^.*\//, '')}` : b.replace(/ — \*$/, ' (dated)'); };
function vaultRefs(line) {
  const out = [];
  for (const m of line.matchAll(NOTE_RE)) { const c = canon(m[1]); if (!OFF_LIMITS.test(c) && c.length < 120 && !/\/\*?(\.md)?$|\/\*\.md$/.test(c)) out.push({ id: 'note:' + c, name: 'Vault note: ' + noteName(c), kind: 'note', path: c, at: m.index + m[0].indexOf(m[1]), len: m[1].length }); }
  for (const m of line.matchAll(FOLDER_RE)) out.push({ id: 'folder:Sources/' + m[1], name: 'Vault folder: ' + m[1].replace(/-/g, ' '), kind: 'vault', path: 'Sources/' + m[1], at: m.index, len: m[0].length });
  for (const m of line.matchAll(STATE_RE)) out.push({ id: 'state:' + m[1], name: 'Laptop state: ' + m[1].replace(/-/g, ' '), kind: 'state', path: '~/.claude/' + m[1], at: m.index, len: m[0].length });
  return out;
}

// Sync calls whose write target is set inside another project's code: declared here, not discovered.
const FEEDS = [[/npm run sync\b(?!:)/, 'Sources/Claude-Conversations'], [/npm run notion\b/, 'Sources/Notion'], [/phone-notes\/scripts\/pull\.mjs/, 'Sources/Phone-Notes']];
// Every store a set of files touches, with direction and the lines that show it.
export function touches(files, stores) {
  const hit = new Map();
  const add = (s0, dir, file, n, line) => {
    const { at, len, ...s } = s0; void at; void len;
    if (!stores.has(s.id)) stores.set(s.id, s);
    const h = hit.get(s.id) || hit.set(s.id, { dir: null, ev: [] }).get(s.id);
    h.dir = mergeDir(h.dir, dir);
    if (h.ev.length < 8 && !h.ev.some((e) => e.dir === dir && e.file === file)) h.ev.push({ file, n, dir, line: line.trim().slice(0, 150) });
  };
  for (const [file, text] of files) {
    const vars = assignments(text); const lines = text.split('\n');
    lines.forEach((raw, i) => {
      const line = substitute(raw, vars);
      for (const itf of INTERFACES) for (const [re, dir] of itf.pats) if (re.test(line)) add(itf, dir, file, i + 1, raw);
      for (const [re, folder] of FEEDS) if (re.test(line) && !COMMENT.test(raw)) add({ id: 'folder:' + folder, name: 'Vault folder: ' + folder.replace('Sources/', '').replace(/-/g, ' '), kind: 'vault', path: folder }, 'w', file, i + 1, raw);
      const flat = line.replace(/\\ /g, ' ').replace(/["']\//g, '/');
      for (const s of vaultRefs(flat)) {
        let dir = dirAt(flat, s.at, s.len);
        // A bare assignment says nothing about direction: look at how the variable is used.
        const asg = /^\s*(?:export\s+|const\s+|let\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(raw);
        if (asg) { dir = 'm'; const use = new RegExp(`\\$\\{?${asg[1]}\\}?|\\b${asg[1]}\\b`); lines.forEach((l, j) => { if (j === i || COMMENT.test(l)) return; const u = use.exec(l); if (u) dir = mergeDir(dir, mergeDir(dirCode(l), dirAt(l, u.index, u[0].length))); }); }
        add(s, dir, file, i + 1, raw);
      }
    });
  }
  return hit;
}
// A folder or a note named without its path (a tuple in a script, a title in a prompt) counts for a job that
// does not already touch it: folders as a read, note titles as a mention.
function bareNames(jobs, stores) {
  for (const s of [...stores.values()].filter((x) => x.kind === 'vault' || x.kind === 'note')) {
    const n = s.path.replace(/^.*\//, '').replace(/\.md$/, '').replace(/ — \*$/, '');
    if (s.kind === 'note' && (n.length < 12 || !n.includes(' '))) continue;
    const bare = new RegExp(s.kind === 'note' || n.includes('-') ? `(^|[^\\w/])${rx(n)}\\b` : `["']${rx(n)}["']`);
    for (const j of jobs) { if (j.touch.has(s.id)) continue; for (const [file, text] of j.files) { const ls2 = text.split('\n'); const i = ls2.findIndex((l) => bare.test(l)); if (i < 0) continue;
      const at = ls2[i].indexOf(n); const d = dirAt(ls2[i], at, n.length); const dir = s.kind === 'vault' && d === 'm' ? 'r' : d;
      j.touch.set(s.id, { dir, ev: [{ file, n: i + 1, dir, line: ls2[i].trim().slice(0, 150) }] }); break; } }
  }
}

// ---------- the three layers ----------
function alwaysLoaded() {
  const rows = [];
  const push = (file, where) => { const t = read(file); if (t) rows.push({ file, where, words: words(t), lines: t.split('\n').length, text: t }); };
  push(join(HOME, '.claude/CLAUDE.md'), 'every session');
  for (const p of ls(join(HOME, '.claude/projects'))) { const f = join(HOME, '.claude/projects', p, 'memory/MEMORY.md'); if (isFile(f)) push(f, `sessions started in ${p.replace(/^-/, '/').replace(/-/g, '/')}`); }
  const walk = (d, depth, where) => { for (const n of ls(d)) { const f = join(d, n); if (OFF_LIMITS.test(f) || /node_modules|\.git$/.test(n)) continue; if (n === 'CLAUDE.md' && isFile(f)) push(f, where(d)); else if (depth > 0 && isDir(f)) walk(f, depth - 1, where); } };
  walk(join(HOME, 'projects/active'), 2, (d) => `sessions started in ${tilde(d)}`);
  walk(VAULT, 3, (d) => `only sessions started in the vault folder ${d.slice(VAULT.length + 1) || '(root)'}`);
  return rows;
}
function hooks() {
  let s = {}; try { s = JSON.parse(read(SETTINGS) || '{}'); } catch { /* unreadable settings: no hooks */ }
  const out = [];
  for (const [event, groups] of Object.entries(s.hooks || {})) for (const g of groups) for (const h of g.hooks || []) if (h.command) out.push({ event, matcher: g.matcher || '', command: h.command, script: real(h.command.split(' ')[0].replace(/^~/, HOME)) });
  return out;
}
function schedule() {
  const jobs = [];
  for (const t of ls(UNITS).filter((n) => n.endsWith('.timer'))) {
    const timer = read(join(UNITS, t)); const svc = (/^Unit=(.+)$/m.exec(timer) || [])[1] || t.replace(/\.timer$/, '.service');
    const exec = (/^ExecStart=(.+)$/m.exec(read(join(UNITS, svc))) || [])[1]; if (!exec) continue;
    const desc = ((/^Description=(.+)$/m.exec(timer) || /^Description=(.+)$/m.exec(read(join(UNITS, svc))) || [])[1] || '').split(/\s+[—–]\s+/)[0].replace(/\s*\(.*$/, '').trim();
    jobs.push({ id: t.replace(/\.timer$/, ''), desc, where: 'laptop (systemd timer)', when: [...timer.matchAll(/^OnCalendar=(.+)$/gm)].map((m) => m[1]).join(' ; ') || (/^On\w+Sec=(.+)$/m.exec(timer) || [])[0] || '?',
      enabled: existsSync(join(UNITS, 'timers.target.wants', t)), command: exec, script: real(exec.split(' ')[0]), args: exec.split(' ').slice(1) });
  }
  let cron = '';
  if (E.HARNESS_MAP_CRONTAB !== undefined) cron = read(E.HARNESS_MAP_CRONTAB); else try { cron = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no crontab */ }
  for (const l of cron.split('\n')) { const m = /^\s*([^#\s]+(?:\s+\S+){4})\s+(\S+)(.*)$/.exec(l); if (m) jobs.push({ id: basename(m[2]).replace(/\.\w+$/, ''), desc: ((/^#\s*(.+)$/m.exec(read(real(m[2].replace(/^~/, HOME))).split('\n').slice(1).join('\n')) || [])[1] || '').slice(0, 80), where: 'laptop (crontab)', when: m[1], enabled: true, command: m[2] + m[3], script: real(m[2].replace(/^~/, HOME)), args: [] }); }
  return jobs;
}
// Outside the laptop's Linux. Windows tasks are read from the repo; cloud tasks from names in the
// instruction files. Neither schedule can be queried from here.
function outside(loaded) {
  const win = [];
  for (const n of ls(join(REPO, 'windows')).filter((x) => x.endsWith('.ps1'))) {
    const t = read(join(REPO, 'windows', n)); const name = (/-TaskName\s+['"]([^'"]+)['"]|\$TaskName\s*=\s*['"]([^'"]+)['"]/.exec(t) || []).slice(1).find(Boolean);
    if (name && !win.some((w) => w.name === name)) win.push({ name, file: join(REPO, 'windows', n), alerts: false });
  }
  const winText = ls(join(REPO, 'windows')).map((n) => read(join(REPO, 'windows', n))).join('\n');
  const winAlerts = /api\.telegram\.org|Send-MailMessage|Invoke-RestMethod|Invoke-WebRequest|curl\.exe/i.test(winText);
  const cloud = new Map();
  for (const r of [...loaded, { file: join(REPO, 'CLAUDE.md'), text: read(join(REPO, 'CLAUDE.md')) }]) r.text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/scheduled task "([^"]+)"/g)) if (!cloud.has(m[1])) cloud.set(m[1], { name: m[1], file: r.file, n: i + 1 });
    const b = /scheduled cloud tasks? \(the (?:daily )?([a-z ]+?brief)/.exec(l); if (b && !cloud.has(b[1])) cloud.set(b[1], { name: b[1], file: r.file, n: i + 1 });
  });
  return { win, winAlerts, cloud: [...cloud.values()] };
}
function dsData() {
  if (!DS || !isFile(DS)) return null;
  const run = (...a) => JSON.parse(execFileSync(process.execPath, [DS, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }));
  try { const b = run('backlog', '--json'); const s = run('streams', '--json'); return { items: Array.isArray(b) ? b : b.tasks || [], streams: Array.isArray(s) ? s : s.streams || [] }; } catch { return null; }
}

// ---------- build ----------
export function build() {
  const stores = new Map();
  const loaded = alwaysLoaded();
  const hk = hooks();
  const jobs = schedule();
  for (const j of jobs) {
    j.files = closure(j.script);
    j.touch = touches(j.files, stores);
    const all = [...j.files.values()].join('\n');
    j.models = [...new Set([...all.matchAll(/--model[ ="']+\$?\{?([A-Za-z]+)/g)].map((m) => m[1].toLowerCase()).filter((m) => ['opus', 'sonnet', 'haiku', 'fable'].includes(m)))];
    if (/MODEL=(opus|sonnet|haiku)/.test(all)) j.models = [...new Set([...j.models, ...[...all.matchAll(/MODEL=(opus|sonnet|haiku)/g)].map((m) => m[1])])];
    j.model = j.models.length > 0 || /claude -p\b|["']-p["']|\$\{?CLAUDE(_BIN)?\}?["']? +(-p|--print)/.test(all);
    j.skills = [...new Set([...all.matchAll(/\.claude\/skills\/([\w-]+)\/|["' ]\/(retro|pm|harness|sync|digest|debrief)\b(?=["' ])/g)].map((m) => m[1] || m[2]))];
    j.log = (/LOG(?:_FILE)?\s*=\s*.*?([\w-]+\.log)/.exec(all) || [])[1] || null;
  }
  const start = hk.filter((h) => h.event === 'SessionStart');
  // What the session-start hooks look at: their own files, plus one level into the scripts they hand off to.
  const startFiles = new Map();
  for (const h of start) for (const [f, t] of closure(h.script)) { startFiles.set(f, t); for (const m of substitute(t, assignments(t)).matchAll(/(\/[^\s"'`$()]+\.(?:sh|mjs|py))/g)) if (isFile(m[1]) && !OFF_LIMITS.test(m[1])) startFiles.set(real(m[1]), read(real(m[1]))); }
  const startText = [...startFiles.values()].join('\n');
  const startTouch = touches(new Map([...startFiles].filter(([f]) => !OTHER_REPO(f))), stores);
  bareNames(jobs, stores);
  // Is a stopped job named at session start? By its log or unit name, or by a status line that carries
  // every word of its name (or its argument) next to a failed / stale / overdue / limit word.
  const startLines = startText.split('\n'); const ALARM = /fail|stale|overdue|never|limit/i;
  for (const j of jobs) {
    const tokens = [j.log, j.id + '.log', j.id + '.timer', basename(j.script)].filter(Boolean);
    const arg = j.args.find((a) => a.length >= 6); const segs = j.id.split('-');
    j.check = tokens.find((t) => startText.includes(t))
      || (arg && startLines.some((l) => ALARM.test(l) && new RegExp(`\\b${rx(arg)}\\b`).test(l)) ? `a status line for "${arg}"` : null)
      || (segs.length > 1 && startLines.some((l) => ALARM.test(l) && segs.every((x) => new RegExp(rx(x), 'i').test(l))) ? `a status line naming ${segs.join(' ')}` : null);
  }
  const skills = ls(join(HOME, '.claude/skills')).filter((n) => isFile(join(HOME, '.claude/skills', n, 'SKILL.md'))).map((n) => ({ name: n, text: read(join(HOME, '.claude/skills', n, 'SKILL.md')) }));
  const out = outside(loaded);
  const ds = dsData();
  for (const c of out.cloud) { const ws = c.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 8 && w !== 'research'); c.check = startText.includes(c.name) || startLines.some((l) => ALARM.test(l) && ws.some((w) => l.toLowerCase().includes(w))); }
  const g = { stores, loaded, hooks: hk, jobs, start, startTouch, startText, skills, out, ds };
  g.gaps = gaps(g);
  g.counts = counts(g);
  return g;
}

// ---------- gap rules: each is a check the script runs, with its evidence ----------
const ev = (file, n, line) => `${tilde(file).replace(tilde(real(REPO)) + '/', '')}:${n}${line ? ` — ${line}` : ''}`;
const writers = (g, id) => g.jobs.filter((j) => j.touch.has(id) && /w/.test(j.touch.get(id).dir));
export function gaps(g) {
  const out = [];
  // nodes: the things on the drawn map this gap points at (job:<id>, store:<id>, ext:<name>), for --html.
  const add = (rule, title, what, evidence, n = 1, nodes = []) => out.push({ rule, title, what, evidence: evidence.filter(Boolean), n, nodes });

  // 1. Every check runs inside the laptop's Linux, and nothing outside it alerts when that is down.
  const inside = [...g.jobs.filter((j) => /health|watchdog/i.test(j.id)), ...g.start.map((h) => ({ id: basename(h.script), where: 'session start', command: h.command }))];
  if (inside.length && !g.out.winAlerts) add('watchdog-inside', 'Every health check runs inside the thing it watches',
    `${inside.length} checks run inside the laptop's Linux (${inside.map((j) => j.id).join(', ')}). ${g.out.win.length} Windows task(s) are declared in the repo and none of their scripts sends an alert, and no cloud task checks the laptop. If Linux is down, nothing says so.`,
    [...g.jobs.filter((j) => j.where.includes('crontab')).map((j) => `crontab: ${j.when} ${tilde(j.command)}`), ...g.out.win.map((w) => ev(w.file, 1, `Windows task "${w.name}": no alert call in windows/`))],
    1, [...g.jobs.filter((j) => /health|watchdog/i.test(j.id)).map((j) => 'job:' + j.id), ...g.out.win.map((w) => 'ext:' + w.name)]);

  // 2. Scheduled in the cloud, and no local check looks at whether it ran.
  const unchecked = g.out.cloud.filter((c) => !c.check);
  if (unchecked.length) add('cloud-unchecked', 'Cloud tasks that no local check watches',
    `${unchecked.length} of ${g.out.cloud.length} cloud task(s) named in the instruction files have no session-start check for a missed run: ${unchecked.map((c) => `"${c.name}"`).join(', ')}. If one stops, the first sign is its output going missing.`,
    unchecked.map((c) => ev(c.file, c.n, 'named here; no check names it')), unchecked.length, unchecked.map((c) => 'ext:' + c.name));

  // 3. Channels where his words or a reply can arrive, with no scheduled job reading them.
  const dead = CHANNELS.map((id) => INTERFACES.find((i) => i.id === id)).filter((c) => !g.jobs.some((j) => j.touch.has(c.id)));
  if (dead.length) add('channel-no-reader', 'Channels no scheduled job reads',
    `${dead.map((c) => c.name).join('; ')}. A reply there reaches the record only when a session goes and looks. (The channel list is declared by hand in the script; the check is derived.)`,
    dead.map((c) => `${c.name}: no job's files hold a call that reads it`), dead.length, dead.map((c) => 'store:' + c.id));

  // 4. Code-only jobs that produce what he reads, sitting beside prose rules the code cannot read.
  const beside = [];
  for (const j of g.jobs.filter((x) => !x.model)) for (const f of j.files.keys()) {
    if (f.startsWith(real(REPO) + '/')) continue;
    const rules = join(dirname(f), 'CLAUDE.md'); if (!isFile(rules)) continue;
    const tests = ls(dirname(f)).filter((n) => /^test_.*\.py$|\.test\.m?js$/.test(n) && n.includes(basename(f).replace(/\.\w+$/, '')));
    beside.push({ j, f, rules, tests, cites: /CLAUDE\.md/.test(g.jobs.find((x) => x === j).files.get(f)) });
  }
  if (beside.length) add('code-beside-rules', 'Scripts that write what he reads, beside rules they cannot read',
    `${beside.length} scheduled job(s) run a script with no model in a folder whose rules are prose. The rules reach a session that opens that folder, not the script: a rule is in force there only if someone coded it, and only a test keeps it there.`,
    beside.map((b) => `${b.j.id} runs ${tilde(b.f)}; rules file ${tilde(b.rules)} (${words(read(b.rules))} words); test file beside it: ${b.tests.join(', ') || 'none'}; the script ${b.cites ? 'cites the rules file in a comment' : 'never names the rules file'}`), beside.length, beside.map((b) => 'job:' + b.j.id));

  // 5. Work owned by Claude that nothing scheduled picks up.
  if (g.ds) {
    const mine = g.ds.items.filter((t) => t.status === 'open' && /claude/i.test(t.owner || ''));
    const auto = mine.filter((t) => t.auto === 'yes');
    const old = mine.filter((t) => t.createdAt && NOW - t.createdAt > 14 * 864e5);
    const worker = g.jobs.find((j) => /backlog-worker/.test(j.id));
    const quiet = worker && worker.log ? read(join(HOME, '.claude/hooks', worker.log)).trim().split('\n').slice(-7).filter((l) => /nothing marked/.test(l)).length : null;
    if (mine.length && auto.length === 0) add('claude-items-unworked', 'Work owned by Claude that nothing scheduled picks up',
      `${mine.length} open work items are owned by Claude; ${auto.length} are marked for the nightly worker; ${old.length} are older than 14 days. They move only when a session picks one up.`,
      [`ds backlog: ${mine.length} open with owner Claude, ${auto.length} with auto=yes`, worker ? `nightly worker log (${worker.log}): "nothing marked" on ${quiet} of its last 7 lines` : 'no nightly worker job found'], 1, [worker ? 'job:' + worker.id : null, 'store:ds'].filter(Boolean));
  }

  // 6. Files an always-loaded rule says to read, that nothing loads.
  const must = [];
  for (const r of g.loaded.filter((x) => x.where === 'every session')) r.text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/`((?:\/|~\/)[^`]*?\.md)`/g)) {
      const pre = l.slice(Math.max(0, m.index - 60), m.index);
      if (!/\bread\b[^.;]*$/i.test(pre) || /never read|not read/i.test(pre)) continue;
      const f = m[1].replace(/^~/, HOME); if (OFF_LIMITS.test(f) || !isFile(f) || must.some((x) => x.f === f)) continue;
      must.push({ f, n: i + 1, src: r.file, words: words(read(f)), kb: Math.round(statSync(f).size / 1024), hooked: g.startText.includes(f) || (!/^(CLAUDE|README)\.md$/.test(basename(f)) && g.startText.includes(basename(f))) });
    }
  });
  const unloaded = must.filter((m) => !m.hooked);
  if (unloaded.length) add('read-rule-not-loaded', 'Files a rule says to read, that nothing loads',
    `${unloaded.length} file(s) are named in "read this" rules in the always-loaded instructions (${unloaded.reduce((a, m) => a + m.words, 0).toLocaleString('en-US')} words together). No session-start hook loads or checks them: each is read only when the session chooses to.`,
    unloaded.map((m) => ev(m.src, m.n, `${tilde(m.f)}: ${m.words.toLocaleString('en-US')} words, ${m.kb} KB`)), unloaded.length);

  // 7. Notes a job writes that no job and no session-start hook reads.
  const orphans = [];
  for (const s of [...g.stores.values()].filter((x) => x.kind === 'note')) {
    const w = writers(g, s.id); if (!w.length) continue;
    const others = g.jobs.filter((j) => j.touch.has(s.id) && !w.includes(j));
    // Written in one file of a job and read in another file of it: a pipeline inside the job.
    const pipeline = w.some((j) => { const e = j.touch.get(s.id).ev; return e.some((x) => /w/.test(x.dir) && e.some((y) => /r/.test(y.dir) && y.file !== x.file)); }) || w.length > 1 && w.some((j) => /r/.test(j.touch.get(s.id).dir));
    if (others.length || pipeline || g.startTouch.has(s.id)) continue;
    const key = s.path.replace(/^.*\//, '').replace(/\.md$/, '').replace(/ — \*$/, '');
    const bySkill = g.skills.filter((k) => k.text.includes(key)).map((k) => '/' + k.name);
    const byRule = g.loaded.filter((r) => r.text.includes(key)).map((r) => tilde(r.file));
    orphans.push({ s, w, bySkill, byRule });
  }
  if (orphans.length) add('written-not-read', 'Notes a job writes that no other job reads',
    `${orphans.length} note(s) are written on a schedule and read by no other job and no session-start hook. What is in them reaches the work only if he opens the note, or a session remembers to.`,
    orphans.map((o) => `${o.s.name} — written by ${o.w.map((j) => j.id).join(', ')}; ${o.bySkill.length ? `named in skill ${o.bySkill.join(', ')}` : 'named in no skill'}; ${o.byRule.length ? `named in ${o.byRule.length} instruction file(s)` : 'named in no instruction file'}`), orphans.length, orphans.map((o) => 'store:' + o.s.id));

  // 8. Scheduled jobs with no check at session start.
  const silent = g.jobs.filter((j) => j.enabled && !j.check);
  if (silent.length) add('job-no-check', 'Scheduled jobs that can stop without a warning',
    `${silent.length} of ${g.jobs.filter((j) => j.enabled).length} enabled jobs are not named by any session-start check: if one stops, nothing says so.`,
    silent.map((j) => `${j.id} (${j.when}): its log or unit name does not appear in the session-start hooks`), silent.length, silent.map((j) => 'job:' + j.id));

  // 9. Workstreams nothing scheduled brings new input to.
  if (g.ds) {
    const inputs = new Set(INTERFACES.filter((i) => i.kind === 'input').map((i) => i.id));
    const rows = g.ds.streams.filter((s) => s.status !== 'done').map((s) => {
      const parts = s.id.split('-'); const re = new RegExp(parts.length > 1 ? parts.map((p) => rx(p.slice(0, 7))).join('[-_ ]?') : `\\b${rx(s.id.slice(0, 7))}`, 'i');
      const named = g.jobs.filter((j) => [...j.files.values()].some((t) => re.test(t)));
      return { s, named, feeding: named.filter((j) => [...j.touch.keys()].some((id) => inputs.has(id) && id !== 'transcripts')) };
    });
    g.streamRows = rows;
    const none = rows.filter((r) => !r.feeding.length);
    if (none.length) add('stream-no-feed', 'Workstreams nothing scheduled brings new input to',
      `${none.length} of ${rows.length} workstreams have no scheduled job that both names them and reads something from outside. New input reaches them only through a session.`,
      none.map((r) => `${r.s.id} (${r.s.status}): named by ${r.named.length ? r.named.map((j) => j.id).join(', ') : 'no job'}`), none.length);
  }

  // 10. Hook scripts in the repo that nothing runs.
  const wired = new Set([...g.hooks.map((h) => basename(h.script)), ...g.jobs.map((j) => basename(j.script))]);
  const allText = [...g.jobs.flatMap((j) => [...j.files.values()]), g.startText, ...ls(UNITS).map((n) => read(join(UNITS, n)))].join('\n');
  const loose = ls(join(REPO, 'hooks')).filter((n) => /\.(sh|py|js)$/.test(n) && !wired.has(n) && !allText.includes(n) && !g.hooks.some((h) => read(h.script).includes(n)));
  if (loose.length) add('hook-not-wired', 'Hook scripts in the repo that nothing runs',
    `${loose.length} script(s) in hooks/ are not in settings.json, the crontab or a timer, and no wired script names them. Run by hand, or dead.`,
    loose.map((n) => `hooks/${n}`), loose.length);

  // Rank: gaps that explain a failure on record first, then by how many things they cover.
  const explains = (r) => KNOWN_FAILURES.filter((f) => f.rule === r).length;
  return out.sort((a, b) => explains(b.rule) - explains(a.rule) || b.n - a.n);
}

function counts(g) {
  const every = g.loaded.filter((r) => r.where === 'every session');
  const home = g.loaded.find((r) => r.file.endsWith(join('projects', '-' + HOME.slice(1).replace(/\//g, '-'), 'memory/MEMORY.md')));
  const global = every[0];
  const memDir = home ? dirname(home.file) : null;
  return {
    'Words loaded into every session (global instructions)': global ? global.words : 0,
    'Words in the home memory index (loaded with it)': home ? home.words : 0,
    'Rule-like entries in the global instructions (numbered or bold-led bullets)': global ? global.text.split('\n').filter((l) => /^\s*(\d+\.|-)\s+\*\*/.test(l)).length : 0,
    'Uses of never / always / must in the global instructions': global ? (global.text.match(/\b(never|always|must)\b/gi) || []).length : 0,
    'Project and folder instruction files': g.loaded.filter((r) => r !== global && /CLAUDE\.md$/.test(r.file)).length,
    'Words in those files together': g.loaded.filter((r) => r !== global && /CLAUDE\.md$/.test(r.file)).reduce((a, r) => a + r.words, 0),
    'Memory files (home project)': memDir ? ls(memDir).filter((n) => n.endsWith('.md') && n !== 'MEMORY.md').length : 0,
    'Scheduled jobs on the laptop (enabled)': g.jobs.filter((j) => j.enabled).length,
    'of them, jobs that call a model': g.jobs.filter((j) => j.enabled && j.model).length,
    'Windows tasks declared in the repo': g.out.win.length,
    'Cloud tasks named in the instruction files': g.out.cloud.length,
    'Hooks wired in settings.json': g.hooks.length,
    'of them, at session start': g.start.length,
    'Hook scripts in the repo': ls(join(REPO, 'hooks')).filter((n) => /\.(sh|py|js)$/.test(n)).length,
    'Skills': g.skills.length,
    'of them, used by a scheduled job': new Set(g.jobs.flatMap((j) => j.skills)).size,
    'Stores the jobs touch (vault notes, folders, outside interfaces)': g.stores.size,
    'Open work items': g.ds ? g.ds.items.filter((t) => t.status === 'open').length : 'not read',
    'Gaps found': g.gaps.length,
  };
}

// ---------- the note ----------
const mid = (s) => 'n' + s.replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
const mlabel = (s) => s.replace(/["[\]{}()<>|]/g, '').replace(/^Vault (note|folder): /, '').slice(0, 44);
// One small diagram per store: the jobs that fill it on the left, the jobs that read it on the right,
// each side as a single box, so it stays readable on a phone.
function diagram(title, rows) {
  rows = rows.filter((r) => r.left.length || r.right.length);
  if (!rows.length) return '';
  const L = [`**${title}**`, '', '```mermaid', 'flowchart LR'];
  rows.forEach((r, i) => {
    const box = (list) => [...new Set(list)].join('<br/>');
    L.push(`  s${i}["${mlabel(r.name)}"]`);
    if (r.left.length) L.push(`  l${i}["${box(r.left)}"] --> s${i}`);
    if (r.right.length) L.push(`  s${i} --> r${i}["${box(r.right)}"]`);
  });
  L.push('```', '');
  return L.join('\n');
}
const sides = (g, id) => ({ name: g.stores.get(id).name, left: g.jobs.filter((j) => j.touch.has(id) && /w/.test(j.touch.get(id).dir)).map((j) => j.id), right: g.jobs.filter((j) => j.touch.has(id) && /r|m/.test(j.touch.get(id).dir)).map((j) => j.id) });
const DIRW = { r: 'reads', w: 'writes', rw: 'reads and writes', m: 'mentions' };
// One small diagram per gap, built from the boxes the gap points at: a job with what it reads on the left and
// what it writes on the right; a note with who writes it and the reader it lacks; a channel or a task with
// what is missing. Red = the thing in the gap, dashed = what is not there. Sized for a phone.
function gapDiagram(g, x, sname) {
  const ns = x.nodes || []; if (!ns.length) return '';
  const short = (t) => mlabel(t).replace(/^Laptop state: /, 'state: ').slice(0, 30);
  const box = (list) => [...new Set(list.map(short))].slice(0, 5).join('<br/>') + (new Set(list).size > 5 ? `<br/>and ${new Set(list).size - 5} more` : '');
  const L = ['```mermaid', 'flowchart LR']; const red = []; const none = []; let k = 0; const id = () => 'g' + k++;
  const lack = (from, text) => { const b = id(); L.push(`  ${b}["${text}"]`, `  ${from} -.-x ${b}`); none.push(b); };
  if (x.rule === 'claude-items-unworked') {
    const m = /^(\d+) open work items.*?; (\d+) are marked/.exec(x.what) || [];
    L.push(`  a["${m[1] || '?'} open work items owned by Claude"]`, '  b["backlog-worker, nightly"]', `  a -.-x|${m[2] || 0} marked for it| b`); red.push('a');
  } else for (const n of ns.slice(0, 6)) {
    const type = n.slice(0, n.indexOf(':')); const key = n.slice(n.indexOf(':') + 1); const me = id();
    if (type === 'job') {
      const j = g.jobs.find((y) => y.id === key); if (!j) continue;
      const ins = [...j.touch].filter(([, t]) => t.dir !== 'w').map(([sid]) => sname(sid)); const outs = [...j.touch].filter(([, t]) => /w/.test(t.dir)).map(([sid]) => sname(sid));
      L.push(`  ${me}["${j.id}"]`); red.push(me);
      if (ins.length) { const a = id(); L.push(`  ${a}["${box(ins)}"]`, `  ${a} --> ${me}`); }
      if (outs.length) { const b = id(); L.push(`  ${b}["${box(outs)}"]`, `  ${me} --> ${b}`); }
      if (x.rule === 'job-no-check') lack(me, 'no warning at session start');
      if (x.rule === 'code-beside-rules') lack(me, 'rules file beside it, prose only');
    } else if (type === 'store') {
      const s = g.stores.get(key) || INTERFACES.find((i) => i.id === key) || { name: key };
      L.push(`  ${me}["${short(g.stores.has(key) ? sname(key) : s.name)}"]`); red.push(me);
      const w = g.stores.has(key) ? writers(g, key).map((j) => j.id) : [];
      if (w.length) { const a = id(); L.push(`  ${a}["${box(w)}"]`, `  ${a} --> ${me}`); }
      lack(me, x.rule === 'channel-no-reader' ? 'no job reads it' : 'no other job reads it');
    } else if (type === 'ext') {
      L.push(`  ${me}["${short(key)}"]`); red.push(me);
      lack(me, x.rule === 'watchdog-inside' ? 'sends no alert' : 'no local check');
    }
  }
  if (ns.length > 6) { L.push(`  more["and ${ns.length - 6} more, see evidence"]`); none.push('more'); }
  L.push('  classDef gap stroke:#dc3c3d,stroke-width:3px', '  classDef none stroke-dasharray:4 3', `  class ${red.join(',')} gap`);
  if (none.length) L.push(`  class ${none.join(',')} none`);
  L.push('```', '');
  return L.join('\n');
}
// --public: no vault paths, note titles, project folder names or workstream names.
function makeMask(pub) {
  const vp = `(?:${rx(VAULT)}|${rx(tilde(VAULT))})`;
  return (t) => (!pub ? t : t.replace(new RegExp(vp + '/[^`|\\n]*?\\.(?:md|py|xlsx)', 'g'), 'vault:…').replace(new RegExp(vp + '(/[^\\s`;,)|]*)?', 'g'), 'vault:…')
    .replace(/Vault note: .+?(?= — written| \(dated\)|;|\||$)/gm, 'a vault note').replace(/vault folder [^|\n]*/g, 'vault folder …').replace(/~\/projects\/active\/[\w./-]+/g, '~/projects/active/…').replace(/rules file of [^;|]+/g, 'rules file of a folder'));
}
export function render(g, { pub = false, date = null } = {}) {
  const mask = makeMask(pub);
  const L = [];
  const day = date || new Date(NOW).toLocaleDateString('en-CA');
  const sname = (id) => (pub && g.stores.get(id).kind === 'note' ? 'a vault note' : g.stores.get(id).name);
  L.push('---', `title: "Harness map — ${day}"`, 'source: harness-map', 'tags:', '  - harness', '  - map', 'status: active', `generated: ${new Date(NOW).toISOString()}`, '---', '');
  L.push(`# Harness map — ${day}`, '');
  L.push('Generated by `claude-harness/tools/harness-map.mjs` from the live files on the laptop. Nothing here was drawn by hand; rerun the script and the note is rebuilt, so a fix or a trim shows as a before and after.', '');
  L.push('**What was read:** the global instructions and every project and vault-folder instruction file, the memory indexes, `settings.json` (hooks), the installed systemd timers and the crontab, every script and prompt each job runs or reads (' + new Set(g.jobs.flatMap((j) => [...j.files.keys()])).size + ' files, followed up to four steps), the skills folder, and the work-item database through `ds backlog` and `ds streams` (read-only).', '');
  L.push('**What was not read, and why:** anything under a Confidential folder, personal phone notes and the phone-notes database, and Daily Standard reflections (never read). Scripts inside other projects (Daily Standard, Phone Notes, the vault server) are treated as the call into them, not opened. The cloud schedule and Windows Task Scheduler cannot be queried from a script: cloud tasks are the ones named in the instruction files, Windows tasks the ones in the repo. No hook was run. Session transcripts were not read, so the map shows missing wires, not what a session failed to connect.', '');
  L.push('**How direction is decided:** a call with a known direction (for example `ds task-add` writes, `ds backlog` reads) is certain. For a vault note, the wording on the line decides (writes, reads, or both); where the line says neither, the edge is listed as "mentions".', '');

  L.push('## The short version', '', `${g.jobs.filter((j) => j.enabled).length} jobs run on a schedule and ${g.start.length} hooks run at every session start. ${g.counts['Words loaded into every session (global instructions)'].toLocaleString('en-US')} words of rules load into every session. The script found ${g.gaps.length} kinds of gap; the first ${g.gaps.filter((x) => KNOWN_FAILURES.some((k) => k.rule === x.rule)).length} each explain a failure already on record:`, '');
  g.gaps.forEach((x, i) => L.push(`${i + 1}. [[#${i + 1}. ${x.title}|${x.title}]]${x.n > 1 ? ` (${x.n})` : ''}`));
  L.push('', 'Sections 1 to 6 are the map. Section 7 is the gaps with their evidence. Section 8 says what a map like this cannot show. Section 10 is the before-numbers for the trim. Jobs appear in the diagrams under their timer names; section 4 says what each one is.', '');

  // 1. Overview
  const pulls = g.jobs.filter((j) => [...j.touch].some(([id, t]) => g.stores.get(id).kind === 'input' && t.dir !== 'w'));
  L.push('## 1. The three layers', '');
  L.push('```mermaid', 'flowchart TB',
    `  A["Always loaded<br/>${g.loaded.filter((r) => r.where === 'every session').reduce((a, r) => a + r.words, 0).toLocaleString('en-US')} words every session<br/>${g.start.length} session-start hooks"]`,
    `  B["Looked up when a session or job chooses<br/>${[...g.stores.values()].filter((s) => s.kind === 'note' || s.kind === 'vault').length} vault notes and folders<br/>work-item database"]`,
    `  C["On a schedule<br/>${g.jobs.filter((j) => j.enabled).length} laptop jobs, ${g.out.win.length} Windows, ${g.out.cloud.length} cloud"]`,
    `  D["Outside sources<br/>${pulls.length} jobs read them"]`, '  E["Him: phone notes, Telegram, session start"]',
    '  D --> C', '  C -- writes --> B', '  B -- read by --> C', '  C -- messages --> E', '  A -- rules say what to look up --> B', '  B -. only if the session chooses .-> A', '```', '');

  // 2. Always loaded
  L.push('## 2. Instruction files, and when each one loads', '', '| File | Words | Loaded for |', '|---|---|---|');
  const mem = g.loaded.filter((r) => /MEMORY\.md$/.test(r.file));
  for (const r of g.loaded.filter((x) => !/MEMORY\.md$/.test(x.file)).sort((a, b) => (b.where === 'every session') - (a.where === 'every session') || b.words - a.words)) L.push(`| \`${mask(tilde(r.file))}\` | ${r.words.toLocaleString('en-US')} | ${mask(r.where)} |`);
  L.push(`| ${mem.length} memory indexes (\`MEMORY.md\`) | ${mem.reduce((a, r) => a + r.words, 0).toLocaleString('en-US')} | each in the folder its sessions start in |`, '');
  L.push('Session-start hooks (each runs at the start of every session; what they print was not measured, because running the health check can start a sync):', '');
  for (const h of g.start) L.push(`- \`${basename(h.script)}\``);
  L.push('', `Other hooks: ${[...new Set(g.hooks.filter((h) => h.event !== 'SessionStart').map((h) => `${basename(h.script)} (${h.event}${h.matcher ? ', ' + h.matcher : ''})`))].join('; ')}.`, '');

  // 3. What comes in
  const ofKind = (k) => [...g.stores.values()].filter((x) => x.kind === k).map((x) => sides(g, x.id));
  L.push('## 3. What comes in', '', 'Read each row left to right: the jobs that write a thing, the thing, the jobs that read it.', '');
  L.push(mask(diagram('Outside sources and the jobs that read them', ofKind('input'))));
  L.push(mask(diagram('Vault source folders: who fills them, who reads them', ofKind('vault'))));
  L.push(mask(diagram('State kept on the laptop that one job leaves for another', ofKind('state').filter((r) => new Set([...r.left, ...r.right]).size > 1))));

  // 4. Jobs table
  L.push('## 4. Every scheduled job', '', '"(mention)" means the job\'s files name the thing without saying whether it is read or written.', '', '| Job | What it is | When | Model | Reads | Writes | Warned at session start if it stops |', '|---|---|---|---|---|---|---|');
  const cell = (j, want) => [...j.touch].filter(([, t]) => want(t.dir)).map(([id, t]) => mlabel(sname(id)) + (t.dir === 'm' ? ' (mention)' : '')).join('; ') || '—';
  for (const j of g.jobs) L.push(mask(`| ${j.id}${j.enabled ? '' : ' (off)'} | ${(j.desc || '').replace(/\|/g, '/')} | ${j.when.replace(/\*-\*-\* /g, '').replace(/\|/g, '/')} | ${j.model ? j.models.join(', ') || 'yes' : 'none'} | ${cell(j, (d) => d !== 'w')} | ${cell(j, (d) => /w/.test(d))} | ${j.check ? 'yes' : '**no**'} |`));
  L.push('', `Outside the laptop's Linux: ${g.out.win.map((w) => `Windows task "${w.name}"`).join(', ') || 'no Windows tasks'}; ${g.out.cloud.map((c) => `cloud task "${c.name}"`).join(', ') || 'no cloud tasks named'}.`, '');

  // 5. Work items
  L.push('## 5. Work items: who writes the database, who reads it', '', diagram('The work-item database and the jobs around it', [sides(g, 'ds')].filter(() => g.stores.has('ds'))));
  L.push(`Sessions also read and write it (every session start runs \`ds status\`); sessions are not on this map.`, '');

  // 6. What reaches him
  L.push('## 6. What reaches him without a session', '', diagram('Jobs that write to his phone notes or message him', ofKind('tohim').map((r) => ({ ...r, right: [] }))));

  // 7. Gaps
  L.push('## 7. Gaps, ranked', '', 'Each gap is a check the script runs. Gaps that explain a failure on record come first. Nothing here has been fixed: this is the list to decide from.', '');
  g.gaps.forEach((x, i) => {
    const f = KNOWN_FAILURES.filter((k) => k.rule === x.rule);
    L.push(`### ${i + 1}. ${x.title}`, '', mask(x.what), '', mask(gapDiagram(g, x, sname)));
    if (f.length) L.push(`Failure on record it explains: ${f.map((k) => `${k.what} (${k.caught === 'yes' ? 'shown by this check' : 'shown in part'})`).join('; ')}.`, '');
    if (pub && x.rule === 'stream-no-feed') { L.push('Evidence: left out of the public version (workstream names).', ''); return; }
    L.push(`> [!note]- Evidence (${x.evidence.length})`, ...x.evidence.slice(0, 14).map((e) => `> - ${mask(e)}`), ...(x.evidence.length > 14 ? [`> - and ${x.evidence.length - 14} more`] : []), '');
  });

  // 8. Known failures
  L.push('## 8. Failures on record: what this map can and cannot show', '', '| Failure | Shown by the map? | Why |', '|---|---|---|');
  for (const k of KNOWN_FAILURES) { const hit = k.rule && g.gaps.some((x) => x.rule === k.rule); L.push(`| ${k.what} | ${k.caught === 'no' ? 'No' : hit ? (k.caught === 'yes' ? 'Yes' : 'In part') : 'The check exists and found nothing today'} | ${k.why} |`); }
  L.push('');

  // 9. Workstreams
  if (g.streamRows && !pub) {
    L.push('## 9. Workstreams and the jobs that feed them', '', '| Workstream | Jobs whose files name it | Of those, jobs that read something from outside |', '|---|---|---|');
    for (const r of g.streamRows) L.push(`| ${r.s.id} (${r.s.status}) | ${r.named.map((j) => j.id).join(', ') || '—'} | ${r.feeding.map((j) => j.id).join(', ') || '**none**'} |`);
    L.push('', 'A name match is by the workstream\'s id in the job\'s files, so a job that serves a workstream without naming it will not show here.', '');
  }

  // 10. Before-numbers
  L.push('## 10. The numbers before any trim', '', '| What | Count |', '|---|---|');
  for (const [k, v] of Object.entries(g.counts)) L.push(`| ${k} | ${typeof v === 'number' ? v.toLocaleString('en-US') : v} |`);
  L.push('', `Skills: ${g.skills.map((s) => s.name).join(', ')}. Used by a scheduled job: ${[...new Set(g.jobs.flatMap((j) => j.skills))].join(', ') || 'none'}.`, '');
  return L.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

// ---------- the drawn map (--html): the same graph as plain data, for tools/harness-map-html.mjs ----------
// Four columns, left to right: what comes in, what runs on a schedule, what is kept, what reaches him.
// Every edge carries the file and line that show it, so a reviewer can check any wire.
export function graphData(g, { pub = false, date = null } = {}) {
  const mask = makeMask(pub);
  const COL = { input: 0, note: 2, vault: 2, state: 2, db: 2, tohim: 3 };
  // Ids carry note paths; the public version swaps them for opaque ones.
  const ids = new Map(); const nid = (id) => (!pub || !id.startsWith('store:') ? id : ids.get(id) || ids.set(id, `store:${ids.size + 1}`).get(id));
  const flags = new Map();
  g.gaps.forEach((x, i) => { for (const n of x.nodes || []) flags.set(nid(n), [...(flags.get(nid(n)) || []), i]); });
  let k = 0; const pubName = new Map();
  const sname = (s) => (pub && s.kind === 'note' ? (pubName.get(s.id) || pubName.set(s.id, `Vault note ${++k}`).get(s.id)) : mask(s.name).replace(/^Vault (note|folder): /, ''));
  const nodes = []; const edges = [];
  const stores = new Map(g.stores);
  for (const c of CHANNELS) if (!stores.has(c)) { const i = INTERFACES.find((x) => x.id === c); stores.set(c, { id: i.id, name: i.name, kind: i.kind }); }
  for (const s of stores.values()) nodes.push({ id: nid('store:' + s.id), col: COL[s.kind] ?? 2, kind: s.kind, label: sname(s), path: pub || !s.path ? null : mask(s.path) });
  for (const j of g.jobs) {
    nodes.push({ id: 'job:' + j.id, col: 1, kind: 'job', label: j.id, desc: j.desc || '', when: j.when.replace(/\*-\*-\* /g, ''), enabled: j.enabled, where: j.where,
      model: j.model ? (j.models.join(', ') || 'yes') : 'none', check: j.check || null, script: mask(tilde(j.script)) });
    for (const [id, t] of j.touch) edges.push({ job: 'job:' + j.id, store: nid('store:' + id), dir: t.dir, ev: t.ev.map((e) => ({ at: `${mask(tilde(e.file))}:${e.n}`, dir: DIRW[e.dir], line: pub ? '' : e.line })) });
  }
  for (const w of g.out.win) nodes.push({ id: 'ext:' + w.name, col: 1, kind: 'windows', label: w.name, desc: 'Windows Task Scheduler task, declared in the repo', when: 'set in Windows', model: 'none', check: null, script: mask(tilde(w.file)), enabled: true });
  for (const c of g.out.cloud) nodes.push({ id: 'ext:' + c.name, col: 1, kind: 'cloud', label: c.name, desc: 'Cloud scheduled task, named in the instruction files', when: 'set in the cloud', model: 'yes', check: c.check ? 'named at session start' : null, script: `${mask(tilde(c.file))}:${c.n}`, enabled: true });
  for (const n of nodes) n.flags = flags.get(n.id) || [];
  const every = g.loaded.filter((r) => r.where === 'every session');
  return {
    date: date || new Date(NOW).toLocaleDateString('en-CA'), generated: new Date(NOW).toISOString(), pub,
    files: new Set(g.jobs.flatMap((j) => [...j.files.keys()])).size,
    summary: { jobs: g.jobs.filter((j) => j.enabled).length, startHooks: g.start.length, hooks: g.hooks.length, everyWords: every.reduce((a, r) => a + r.words, 0), win: g.out.win.length, cloud: g.out.cloud.length },
    counts: g.counts,
    gaps: g.gaps.map((x) => ({ rule: x.rule, title: x.title, n: x.n, what: mask(x.what), evidence: pub && x.rule === 'stream-no-feed' ? ['left out of the public version (workstream names)'] : x.evidence.map(mask), nodes: (x.nodes || []).map(nid),
      failure: KNOWN_FAILURES.filter((f) => f.rule === x.rule).map((f) => ({ what: f.what, caught: f.caught })) })),
    failures: KNOWN_FAILURES.map((f) => ({ what: f.what, why: f.why, shown: f.caught === 'no' ? 'No' : g.gaps.some((x) => x.rule === f.rule) ? (f.caught === 'yes' ? 'Yes' : 'In part') : 'Check exists, found nothing today' })),
    loaded: g.loaded.filter((r) => !/MEMORY\.md$/.test(r.file)).map((r) => ({ file: mask(tilde(r.file)), words: r.words, where: mask(r.where) })).sort((a, b) => (b.where === 'every session') - (a.where === 'every session') || b.words - a.words),
    memory: { files: g.loaded.filter((r) => /MEMORY\.md$/.test(r.file)).length, words: g.loaded.filter((r) => /MEMORY\.md$/.test(r.file)).reduce((a, r) => a + r.words, 0) },
    startHooks: g.start.map((h) => basename(h.script)),
    nodes, edges,
  };
}

function main() {
  const args = process.argv.slice(2);
  const g = build();
  if (args.includes('--json')) {
    console.log(JSON.stringify({ counts: g.counts, gaps: g.gaps, jobs: g.jobs.map((j) => ({ id: j.id, when: j.when, enabled: j.enabled, model: j.model, models: j.models, check: j.check, files: [...j.files.keys()].map(tilde), touches: [...j.touch].map(([id, t]) => ({ store: g.stores.get(id).name, dir: DIRW[t.dir], evidence: t.ev.map((e) => `${tilde(e.file)}:${e.n}`) })) })) }, null, 1));
    return;
  }
  const h = args.indexOf('--html');
  if (h >= 0) {
    const file = args[h + 1];
    const data = graphData(g, { pub: args.includes('--public'), date: (/\d{4}-\d\d-\d\d/.exec(basename(file || '')) || [null])[0] });
    writeFileSync(file, renderHtml(data));
    console.log(`wrote ${file}: ${data.nodes.length} nodes, ${data.edges.length} edges, ${data.gaps.length} gaps`);
    return;
  }
  const o = args.indexOf('--out');
  const note = render(g, { pub: args.includes('--public'), date: o >= 0 ? (/\d{4}-\d\d-\d\d/.exec(basename(args[o + 1])) || [null])[0] : null });
  if (o >= 0) { writeFileSync(args[o + 1], note); console.log(`wrote ${args[o + 1]}: ${g.jobs.length} jobs, ${g.stores.size} stores, ${g.gaps.length} gaps`); } else process.stdout.write(note);
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) main();
