// tools/harness-map.mjs against a made-up harness in a temp HOME: a fake repo, vault, systemd folder, crontab,
// settings.json and work-item tool. Nothing live is read. Each gap rule is shown firing, and then shown gone
// once the thing it points at is fixed (the before and after the map exists for).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { sandbox, REPO } from './helpers.mjs';

const TOOL = join(REPO, 'tools/harness-map.mjs');

function setup({ items = [{ id: 'a', status: 'open', owner: 'Claude', createdAt: Date.parse('2026-11-01T00:00:00Z') }], extra = () => {} } = {}) {
  const sb = sandbox();
  const H = sb.home; const V = `${H}/vault`; const R = `${H}/repo`; const U = `${H}/units`;
  const job = (name, body, when = '*-*-* 07:00') => {
    sb.write(`repo/triggers/${name}.sh`, `#!/bin/bash\nLOG_FILE="$HOME/.claude/hooks/${name}.log"\n${body}\n`, 0o755);
    sb.write(`units/${name}.timer`, `[Unit]\nDescription=${name[0].toUpperCase()}${name.slice(1)} job — daily 07:00 (test)\n\n[Timer]\nOnCalendar=${when}\nUnit=${name}.service\n`);
    sb.write(`units/${name}.service`, `[Service]\nExecStart=${R}/triggers/${name}.sh\n`);
    sb.write(`units/timers.target.wants/${name}.timer`, '');
  };
  // alpha: writes a report, a work item and a message; its comment names beta.sh, which must not be followed.
  job('alpha', `# beta.sh picks the report up later\nDS="node $HOME/projects/active/daily-standard/scripts/ds.mjs"\nREPORT="${V}/Inbox/Alpha report.md"\necho hi > "$REPORT"\n$DS task-add "x"\nnode "${R}/tools/alpha.mjs"\n"${R}/tools/telegram-notify.sh" "done"\ncat "${V}/Confidential/secret.md"`);
  sb.write('repo/tools/alpha.mjs', `// helper\nconst rows = ds('backlog', '--json');\n`);
  sb.write('repo/tools/telegram-notify.sh', '#!/bin/bash\ncurl -s https://api.telegram.org/botX/sendMessage\n', 0o755);
  // beta: reads alpha's report. gamma: writes a note nobody reads.
  job('beta', `cat "${V}/Inbox/Alpha report.md"\nclaude -p "summarise" --model sonnet`);
  job('gamma', `echo x >> "${V}/Inbox/Gamma log.md"`);
  // epsilon: a script with no model, in a vault folder that has prose rules.
  job('epsilon', `python3 "${V}/work/gen.py"`);
  sb.write('vault/work/gen.py', 'print("a message for him")\n');
  sb.write('vault/work/CLAUDE.md', 'Rule 1: never repeat the first message.\n');
  sb.write('vault/Confidential/CLAUDE.md', 'SECRETWORD\n');
  sb.write('vault/Confidential/secret.md', 'SECRETWORD\n');
  sb.write('vault/Meta/Big.md', 'word '.repeat(500));
  sb.write('vault/Inbox/Old note.md', 'x\n');
  sb.write('.claude/CLAUDE.md', `# Rules\n1. **Read first** — Read \`${V}/Meta/Big.md\` at session start.\n- **Never** guess.\nBookkeeping runs as scheduled task "Nightly thing" in the cloud.\n`);
  sb.write('repo/hooks/check.sh', '#!/bin/bash\ngrep -q FAIL "$HOME/.claude/hooks/alpha.log" && echo "ALPHA: LAST RUN FAILED"\n', 0o755);
  sb.write('repo/hooks/loose.sh', '#!/bin/bash\necho unused\n', 0o755);
  sb.write('.claude/settings.json', JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `${R}/hooks/check.sh` }] }] } }));
  sb.write('repo/windows/install-keep.ps1', "Register-ScheduledTask -TaskName 'Keep alive' -Action $a\n");
  sb.write('crontab', `*/5 * * * * ${R}/hooks/health.sh\n`);
  sb.write('repo/hooks/health.sh', '#!/bin/bash\npgrep cron || echo down\n', 0o755);
  sb.write('.claude/skills/pm/SKILL.md', 'A skill.\n');
  sb.fakeDs = (list) => sb.write('ds.mjs', `const c = process.argv[2]; console.log(JSON.stringify(c === 'streams' ? [{ id: 'secretstream', name: 'S', status: 'active' }] : ${JSON.stringify(list)}));`);
  sb.fakeDs(items);
  extra(sb, { H, V, R, U, job });
  sb.map = (...args) => sb.run(process.execPath, [TOOL, ...args], { env: {
    HARNESS_MAP_REPO: R, HARNESS_MAP_VAULT: V, HARNESS_MAP_SYSTEMD: U, HARNESS_MAP_CRONTAB: sb.path('crontab'), HARNESS_MAP_DS: sb.path('ds.mjs'), HARNESS_MAP_NOW: '2026-11-29T12:00:00Z' } });
  sb.json = () => { const r = sb.map('--json'); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
  return sb;
}
const job = (d, id) => d.jobs.find((j) => j.id === id);
const edge = (d, id, store) => (job(d, id).touches.find((t) => t.store.includes(store)) || {}).dir;
const gap = (d, rule) => d.gaps.find((g) => g.rule === rule);

test('harness map: edges come from what a job runs, with direction; a name in a comment is not followed', () => {
  const d = setup().json();
  assert.equal(edge(d, 'alpha', 'Alpha report'), 'writes');
  assert.equal(edge(d, 'alpha', 'Work-item database'), 'reads and writes');       // task-add in the script, backlog in the tool it runs
  assert.equal(edge(d, 'alpha', 'Telegram'), 'writes');
  assert.equal(edge(d, 'beta', 'Alpha report'), 'reads');
  assert.ok(job(d, 'alpha').files.some((f) => f.endsWith('tools/alpha.mjs')));
  assert.ok(!job(d, 'alpha').files.some((f) => f.endsWith('beta.sh')), 'beta.sh is only named in a comment');
  assert.equal(job(d, 'beta').model, true);
  assert.deepEqual(job(d, 'beta').models, ['sonnet']);
  assert.equal(job(d, 'gamma').model, false);
});

test('harness map: nothing under a Confidential folder is opened or shown', () => {
  const sb = setup();
  const all = sb.map('--json').out + sb.map().out;
  assert.ok(!all.includes('SECRETWORD'));
  assert.ok(!/Vault note: secret/.test(all));
  assert.ok(!all.includes('Confidential/CLAUDE.md'));
});

test('harness map: a note one job writes and no job reads is a gap; one that another job reads is not', () => {
  const d = setup().json();
  const g = gap(d, 'written-not-read');
  assert.ok(g.evidence.some((e) => e.includes('Gamma log')));
  assert.ok(!g.evidence.some((e) => e.includes('Alpha report')));
});

test('harness map: a job with no session-start check is a gap; naming its log in a hook closes it', () => {
  const before = setup().json();
  assert.equal(job(before, 'alpha').check, 'alpha.log');
  assert.ok(gap(before, 'job-no-check').evidence.some((e) => e.startsWith('gamma ')));
  const after = setup({ extra: (sb, { R }) => sb.write('repo/hooks/check.sh', '#!/bin/bash\ncat "$HOME/.claude/hooks/alpha.log" "$HOME/.claude/hooks/gamma.log" "$HOME/.claude/hooks/beta.log" "$HOME/.claude/hooks/epsilon.log" "$HOME/.claude/hooks/health.log"\n', 0o755) }).json();
  assert.equal(gap(after, 'job-no-check'), undefined);
});

test('harness map: every check inside the laptop is a gap; a Windows task that alerts closes it', () => {
  assert.ok(gap(setup().json(), 'watchdog-inside'));
  const after = setup({ extra: (sb) => sb.write('repo/windows/watch.ps1', "$TaskName = 'Watch'\nInvoke-RestMethod https://api.telegram.org/botX/sendMessage\n") }).json();
  assert.equal(gap(after, 'watchdog-inside'), undefined);
});

test('harness map: a file a rule says to read that no hook loads is a gap; a hook that names it closes it', () => {
  const g = gap(setup().json(), 'read-rule-not-loaded');
  assert.ok(g.evidence[0].includes('Meta/Big.md') && g.evidence[0].includes('500 words'));
  const after = setup({ extra: (sb, { V }) => sb.write('repo/hooks/check.sh', `#!/bin/bash\ncat "${V}/Meta/Big.md"\n`, 0o755) }).json();
  assert.equal(gap(after, 'read-rule-not-loaded'), undefined);
});

test('harness map: a channel no job reads is a gap, and leaves the list once a job reads it', () => {
  assert.ok(gap(setup().json(), 'channel-no-reader').what.includes('Email inbox'));
  const after = setup({ extra: (sb, { job: j }) => j('mail', 'python3 -c "import imaplib"') }).json();
  assert.ok(!gap(after, 'channel-no-reader').what.includes('Email inbox'));
});

test('harness map: work owned by Claude with nothing marked for the worker is a gap; marking one closes it', () => {
  assert.ok(gap(setup().json(), 'claude-items-unworked').what.startsWith('1 open work items are owned by Claude; 0 are marked'));
  const after = setup({ items: [{ id: 'a', status: 'open', owner: 'Claude', auto: 'yes' }] }).json();
  assert.equal(gap(after, 'claude-items-unworked'), undefined);
});

test('harness map: a script with no model beside prose rules, a cloud task with no check, a hook nothing runs', () => {
  const d = setup().json();
  const c = gap(d, 'code-beside-rules').evidence;
  assert.equal(c.length, 1);
  assert.ok(c[0].startsWith('epsilon runs') && c[0].includes('test file beside it: none'));
  assert.ok(gap(d, 'cloud-unchecked').what.includes('"Nightly thing"'));
  assert.deepEqual(gap(d, 'hook-not-wired').evidence, ['hooks/loose.sh']);
  assert.ok(gap(d, 'stream-no-feed').evidence[0].startsWith('secretstream'));
});

test('harness map: gaps that explain a failure on record are ranked first; the counts are there for the trim', () => {
  const d = setup().json();
  const known = ['channel-no-reader', 'code-beside-rules', 'watchdog-inside', 'cloud-unchecked', 'claude-items-unworked'];
  const firstOther = d.gaps.findIndex((g) => !known.includes(g.rule));
  assert.ok(d.gaps.slice(0, firstOther).every((g) => known.includes(g.rule)) && firstOther === known.length);
  assert.equal(d.counts['Scheduled jobs on the laptop (enabled)'], 5);
  assert.equal(d.counts['of them, jobs that call a model'], 1);
  assert.equal(d.counts['Rule-like entries in the global instructions (numbered or bold-led bullets)'], 2);
  assert.equal(d.counts['Hooks wired in settings.json'], 1);
});

test('harness map: the note has the layers, small diagrams, the gaps and what the map cannot show', () => {
  const sb = setup();
  const r = sb.map('--out', sb.path('vault/Inbox/Harness map — 2026-11-29.md'));
  assert.equal(r.code, 0, r.err);
  const note = sb.read('vault/Inbox/Harness map — 2026-11-29.md');
  assert.match(note, /^title: "Harness map — 2026-11-29"$/m);
  for (const h of ['What was read', 'What was not read', '## 1. The three layers', '## 4. Every scheduled job', '## 7. Gaps, ranked', '## 8. Failures on record', '## 10. The numbers before any trim']) assert.ok(note.includes(h), h);
  assert.ok(note.includes('| An event and a goal were both in hand in a session and were never joined | No |'));
  assert.match(note, /\| alpha \| Alpha job \| 07:00 \| none \|.*\| yes \|/);
  assert.match(note, /\| gamma \| Gamma job \| 07:00 \| none \|.*\| \*\*no\*\* \|/);
  assert.ok(note.includes('## The short version'));
  const biggest = Math.max(...note.split('```mermaid').slice(1).map((b) => b.split('```')[0].split('\n').length));
  assert.ok(biggest < 30, `largest diagram has ${biggest} lines`);
});

test('harness map: --public leaves out vault paths, note titles and workstream names', () => {
  const sb = setup();
  const pub = sb.map('--public').out;
  assert.ok(pub.includes('## 7. Gaps, ranked'));
  for (const s of ['Alpha report', 'Gamma log', 'secretstream', sb.path('vault'), 'Meta/Big.md']) assert.ok(!pub.includes(s), s);
  assert.ok(sb.map().out.includes('Gamma log'));
});

test('harness map: --html draws the same graph as one page; every gap points at boxes that exist; --public hides names', () => {
  const sb = setup();
  const page = (args) => { const f = sb.path('out.html'); const r = sb.map('--html', f, ...args); assert.equal(r.code, 0, r.err); const h = sb.read('out.html'); return { h, d: JSON.parse(h.split('<script type="application/json" id="data">')[1].split('</script>')[0]) }; };
  const { h, d } = page([]);
  assert.ok(!h.includes('SECRETWORD'));
  for (const id of ['alpha', 'beta', 'gamma', 'epsilon']) assert.ok(d.nodes.some((n) => n.id === 'job:' + id), id);
  assert.ok(d.nodes.some((n) => n.id === 'store:gmail' && n.col === 0), 'a channel no job reads is still drawn');
  const ids = new Set(d.nodes.map((n) => n.id));
  for (const g of d.gaps) for (const n of g.nodes) assert.ok(ids.has(n), `${g.rule} points at ${n}`);
  assert.ok(d.nodes.find((n) => n.id === 'job:gamma').flags.length > 0);
  const e = d.edges.find((x) => x.job === 'job:beta' && x.store.includes('Alpha report'));
  assert.equal(e.dir, 'r'); assert.ok(e.ev[0].at.endsWith('beta.sh:3') && e.ev[0].line.startsWith('cat '), JSON.stringify(e.ev[0]));
  const pub = page(['--public']).h;
  for (const s of ['Alpha report', 'Gamma log', 'secretstream', sb.path('vault')]) assert.ok(!pub.includes(s), s + ': ' + pub.slice(Math.max(0, pub.indexOf(s) - 200), pub.indexOf(s) + 60));
});
