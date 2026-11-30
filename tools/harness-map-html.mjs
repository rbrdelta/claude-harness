// The harness map drawn as one self-contained page (no network, no libraries): node harness-map.mjs --html <file>.
// Input is graphData() from harness-map.mjs. Four columns: what comes in, what runs on a schedule, what is kept,
// what reaches him. Hover or click a box to see its wires; click a gap to see the boxes it points at; every wire
// lists the file and line that show it, so any line on the map can be checked by hand.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : esc(n));

export function renderHtml(d) {
  const json = JSON.stringify(d).replace(/</g, '\\u003c');
  const tiles = [
    [d.summary.jobs, 'jobs run on a schedule on the laptop', `plus ${d.summary.win} Windows and ${d.summary.cloud} cloud tasks`],
    [d.summary.startHooks, 'hooks run at every session start', `${d.summary.hooks} hooks wired in all`],
    [d.summary.everyWords, 'words of rules load into every session', `${d.memory.words.toLocaleString('en-US')} more in ${d.memory.files} memory indexes`],
    [d.gaps.length, 'kinds of gap found', `${d.gaps.filter((g) => g.failure.length).length} explain a failure on record`],
  ];
  const maxW = Math.max(...d.loaded.map((r) => r.words), 1);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harness map — ${esc(d.date)}</title>
<style>
.viz-root{color-scheme:light;--page:#f9f9f9;--surface-1:#ffffff;--text-primary:#191919;--text-secondary:#666666;--grid:#e7e7e7;--axis:#c2c2c2;--ring:rgba(11,11,11,.10);
  --series-1:#257de0;--series-2:#f47230;--critical:#dc3c3d;--good:#006c10;--bar:#257de0;--hl:#fff4e0}
@media (prefers-color-scheme:dark){.viz-root{color-scheme:dark;--page:#0b0b0b;--surface-1:#191919;--text-primary:#efefef;--text-secondary:#9c9c9c;--grid:#303030;--axis:#474747;--ring:rgba(255,255,255,.10);
  --series-1:#338ced;--series-2:#e76624;--critical:#dc3c3d;--good:#53c556;--bar:#338ced;--hl:#2a2418}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--text-primary);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:1500px;margin:0 auto;padding:24px 20px 60px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:32px 0 8px}
.sub{color:var(--text-secondary);margin:0 0 16px;max-width:900px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:16px 0}
.tile{background:var(--surface-1);border:1px solid var(--ring);border-radius:8px;padding:12px 14px}
.tile b{display:block;font-size:26px;font-variant-numeric:tabular-nums}.tile span{display:block}.tile small{color:var(--text-secondary)}
.layers{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin:8px 0 20px}
.layer{background:var(--surface-1);border:1px solid var(--ring);border-radius:8px;padding:10px 14px}.layer b{display:block}.layer small{color:var(--text-secondary)}
.main{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:16px;align-items:start}
@media (max-width:1000px){.main{grid-template-columns:1fr}}
.panel{background:var(--surface-1);border:1px solid var(--ring);border-radius:8px}
.graph{overflow:auto;max-height:82vh;position:relative}
.legend{display:flex;flex-wrap:wrap;gap:14px;padding:10px 14px;border-bottom:1px solid var(--grid);color:var(--text-secondary);font-size:12px;position:sticky;top:0;left:0;background:var(--surface-1);z-index:2}
.legend svg{vertical-align:middle;margin-right:4px}
.side{position:sticky;top:12px;max-height:88vh;overflow:auto;padding:14px 16px}
.side h3{margin:0 0 6px;font-size:15px}
.gap{border-top:1px solid var(--grid);padding:9px 0;cursor:pointer}.gap:first-of-type{border-top:0}
.gap .t{display:flex;gap:8px;align-items:baseline}.gap .i{color:var(--text-secondary);font-variant-numeric:tabular-nums;min-width:18px}
.gap.on{background:var(--hl);margin:0 -16px;padding:9px 16px}
.badge{display:inline-block;font-size:11px;border:1px solid var(--critical);color:var(--critical);border-radius:10px;padding:0 6px;margin-left:4px;white-space:nowrap}
.ev{display:none;margin:6px 0 0 26px;font-size:12.5px}.gap.on .ev{display:block}
.ev p{margin:4px 0}.ev ul{margin:4px 0;padding-left:18px}.ev li{margin:2px 0;word-break:break-word}
.muted{color:var(--text-secondary)}
code,.mono{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.det dl{display:grid;grid-template-columns:110px 1fr;gap:3px 10px;margin:8px 0}.det dt{color:var(--text-secondary)}.det dd{margin:0;word-break:break-word}
.wire{border-top:1px solid var(--grid);padding:6px 0}.wire .w{font-weight:600}
.wire .src{display:block;color:var(--text-secondary);word-break:break-all}.wire .ln{display:block;white-space:pre-wrap;word-break:break-word;background:var(--page);border-radius:4px;padding:2px 6px;margin-top:2px}
button.x{float:right;border:1px solid var(--ring);background:var(--surface-1);color:var(--text-primary);border-radius:6px;padding:2px 8px;cursor:pointer}
svg text{fill:var(--text-primary);font-size:12px}
.colh{font-weight:600;font-size:12.5px;fill:var(--text-secondary)}
.node rect{fill:var(--surface-1);stroke:var(--axis);stroke-width:1}
.node.k-input rect,.node.k-tohim rect{stroke:var(--text-secondary)}
.node.dead rect{stroke-dasharray:4 3}
.node.flag rect{stroke:var(--critical);stroke-width:1.5}
.node .mark{fill:var(--critical)}.node .markt{fill:#fff;font-size:10px;font-weight:700}
.node{cursor:pointer}.node.dim{opacity:.18}.node.sel rect:not(.mark){stroke-width:2.5}
.node.gsel rect:not(.mark){stroke:var(--critical);stroke-width:2.5;fill:var(--hl)}
.edge{fill:none;stroke-width:1.4;opacity:.28}.edge.w,.edge.rw{stroke:var(--series-1)}.edge.r{stroke:var(--series-2);stroke-dasharray:5 3}.edge.m{stroke:var(--axis);stroke-dasharray:1.5 3}
.edge.hot{opacity:1;stroke-width:2}.edge.dim{opacity:.04}
table{border-collapse:collapse;width:100%;background:var(--surface-1);border:1px solid var(--ring);border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:7px 10px;border-top:1px solid var(--grid);vertical-align:top}th{color:var(--text-secondary);font-weight:600;border-top:0}
td.n{text-align:right;font-variant-numeric:tabular-nums}
.bars{background:var(--surface-1);border:1px solid var(--ring);border-radius:8px;padding:10px 14px}
.bar{display:grid;grid-template-columns:minmax(220px,38%) 1fr 70px;gap:10px;align-items:center;padding:3px 0}
.bar .f{word-break:break-all}.bar .f small{display:block;color:var(--text-secondary)}
.bar .track{height:12px;position:relative}.bar .fill{height:12px;background:var(--bar);border-radius:0 4px 4px 0}
.bar .v{text-align:right;font-variant-numeric:tabular-nums}
.bar.every .fill{background:var(--critical)}
.note{font-size:13px;color:var(--text-secondary);max-width:1000px}
</style></head>
<body class="viz-root"><div class="wrap">
<h1>Harness map — ${esc(d.date)}${d.pub ? ' (public version)' : ''}</h1>
<p class="sub">Generated by <code>claude-harness/tools/harness-map.mjs</code> from the live files on the laptop (${num(d.files)} scripts and prompts followed). Nothing here is drawn by hand: rerun it after a fix and the page is rebuilt, so the change shows as a before and after.</p>
<div class="tiles">${tiles.map(([v, l, s]) => `<div class="tile"><b>${num(v)}</b><span>${esc(l)}</span><small>${esc(s)}</small></div>`).join('')}</div>
<div class="layers">
 <div class="layer"><b>1. Always loaded</b><small>The global instructions and memory index, read into every session, and the hooks that run at its start. Shown in the bars below the map.</small></div>
 <div class="layer"><b>2. Looked up when chosen</b><small>Vault notes and folders, the work-item database, laptop state. A session or job reads them only if something tells it to. The third column.</small></div>
 <div class="layer"><b>3. On a schedule</b><small>Timers, the crontab, Windows and cloud tasks. They pull from outside, write to the vault and database, and message him. The second column.</small></div>
</div>
<div class="main">
 <div class="panel">
  <div class="legend">
   <span><svg width="34" height="10"><line x1="0" y1="5" x2="34" y2="5" stroke="var(--series-1)" stroke-width="2"/></svg>writes</span>
   <span><svg width="34" height="10"><line x1="0" y1="5" x2="34" y2="5" stroke="var(--series-2)" stroke-width="2" stroke-dasharray="5 3"/></svg>reads</span>
   <span><svg width="34" height="10"><line x1="0" y1="5" x2="34" y2="5" stroke="var(--axis)" stroke-width="2" stroke-dasharray="1.5 3"/></svg>names it, direction unclear</span>
   <span><svg width="16" height="14"><rect x="1" y="1" width="14" height="12" rx="3" fill="none" stroke="var(--critical)" stroke-width="1.5"/></svg>part of a gap</span>
   <span><svg width="16" height="14"><rect x="1" y="1" width="14" height="12" rx="3" fill="none" stroke="var(--text-secondary)" stroke-dasharray="4 3"/></svg>nothing connects to it</span>
   <span>Hover or click a box to follow its wires. Click empty space to clear.</span>
  </div>
  <div class="graph" id="graph"></div>
 </div>
 <div class="panel side" id="side"></div>
</div>

<h2>Always loaded: words in each instruction file, and when it loads</h2>
<div class="bars">${d.loaded.map((r) => `<div class="bar${r.where === 'every session' ? ' every' : ''}"><div class="f"><span class="mono">${esc(r.file)}</span><small>${esc(r.where)}</small></div><div class="track"><div class="fill" style="width:${((r.words / maxW) * 100).toFixed(1)}%"></div></div><div class="v">${num(r.words)}</div></div>`).join('')}
<p class="note">Red bar: loaded into every session. Blue: loaded only in sessions started in that folder. Session-start hooks: ${d.startHooks.map((h) => `<code>${esc(h)}</code>`).join(', ')}.</p></div>

<h2>Failures on record: what this map can and cannot show</h2>
<table><tr><th>Failure</th><th>Shown?</th><th>Why</th></tr>${d.failures.map((f) => `<tr><td>${esc(f.what)}</td><td>${esc(f.shown)}</td><td>${esc(f.why)}</td></tr>`).join('')}</table>

<h2>The numbers before any trim</h2>
<table><tr><th>What</th><th class="n">Count</th></tr>${Object.entries(d.counts).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${num(v)}</td></tr>`).join('')}</table>

<h2>What was read, and what was not</h2>
<p class="note"><b>Read:</b> the global instructions and every project and vault-folder instruction file, the memory indexes, settings.json (hooks), the installed systemd timers and the crontab, every script and prompt each job runs or reads (followed up to four steps), the skills folder, and the work-item database (read-only).<br>
<b>Not read:</b> anything under a Confidential folder, personal phone notes and the phone-notes database, Daily Standard reflections. Scripts inside other projects are treated as the call into them, not opened. The cloud schedule and Windows Task Scheduler cannot be queried from a script. No hook was run. Session transcripts were not read, so the map shows missing wires, not what a session failed to connect.<br>
<b>Direction:</b> a call with a known direction (a work-item command, a redirect into a file) is certain; for a vault note, the wording on its line decides, and where it says neither the wire is drawn as "names it". Generated ${esc(d.generated)}.</p>
</div>

<script type="application/json" id="data">${json}</script>
<script>
(() => {
const D = JSON.parse(document.getElementById('data').textContent);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const NS = 'http://www.w3.org/2000/svg';
const byId = new Map(D.nodes.map((n) => [n.id, n]));
const nb = new Map(D.nodes.map((n) => [n.id, []]));
D.edges.forEach((e, i) => { nb.get(e.job).push(i); nb.get(e.store).push(i); });

// Order each column so wires cross as little as possible: a few sweeps of "sit near the average of your neighbours".
const cols = [0, 1, 2, 3].map((c) => D.nodes.filter((n) => n.col === c));
const kindOrder = { job: 0, cloud: 1, windows: 2, db: 0, vault: 1, note: 2, state: 3 };
cols.forEach((c) => c.sort((a, b) => (kindOrder[a.kind] ?? 0) - (kindOrder[b.kind] ?? 0) || a.label.localeCompare(b.label)));
const pos = new Map();
const setPos = () => cols.forEach((c) => c.forEach((n, i) => pos.set(n.id, (i + 0.5) / Math.max(c.length, 1))));
setPos();
const other = (e, id) => (e.job === id ? e.store : e.job);
for (let sweep = 0; sweep < 6; sweep++) {
  for (const c of [cols[1], cols[0], cols[2], cols[3]]) {
    const score = new Map(c.map((n) => { const p = nb.get(n.id).map((i) => pos.get(other(D.edges[i], n.id))); return [n.id, p.length ? p.reduce((a, b) => a + b, 0) / p.length : 2]; }));
    c.sort((a, b) => score.get(a.id) - score.get(b.id));
    setPos();
  }
}

const ROW = 24, TOP = 40, W = [200, 190, 240, 180], GAP = [110, 130, 100];
const X = [0]; for (let i = 1; i < 4; i++) X[i] = X[i - 1] + W[i - 1] + GAP[i - 1];
const height = TOP + Math.max(...cols.map((c) => c.length)) * ROW + 20;
const width = X[3] + W[3] + 10;
const xy = new Map();
cols.forEach((c, ci) => { const off = TOP + ((Math.max(...cols.map((k) => k.length)) - c.length) * ROW) / 2; c.forEach((n, i) => xy.set(n.id, { x: X[ci], y: off + i * ROW, w: W[ci] })); });

const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('width', '100%'); svg.style.minWidth = '900px'; svg.style.display = 'block'; svg.setAttribute('viewBox', \`-10 0 \${width + 20} \${height}\`);
svg.innerHTML = \`<defs>
 <marker id="aw" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="var(--series-1)"/></marker>
 <marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="var(--series-2)"/></marker></defs>\`;
['Comes in from outside', 'Runs on a schedule', 'Kept: vault, database, laptop state', 'Reaches him'].forEach((t, i) => {
  const tx = document.createElementNS(NS, 'text'); tx.setAttribute('x', X[i]); tx.setAttribute('y', 18); tx.setAttribute('class', 'colh'); tx.textContent = t + \` (\${cols[i].length})\`; svg.appendChild(tx);
});
const eg = document.createElementNS(NS, 'g'); svg.appendChild(eg);
const ng = document.createElementNS(NS, 'g'); svg.appendChild(ng);
const H = 18;
const edgeEls = D.edges.map((e) => {
  const j = xy.get(e.job), s = xy.get(e.store), sn = byId.get(e.store);
  const left = sn.col < 1;
  const a = left ? { x: s.x + s.w, y: s.y + H / 2 } : { x: j.x + j.w, y: j.y + H / 2 };
  const b = left ? { x: j.x, y: j.y + H / 2 } : { x: s.x, y: s.y + H / 2 };
  const mx = (a.x + b.x) / 2;
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', \`M\${a.x},\${a.y} C\${mx},\${a.y} \${mx},\${b.y} \${b.x},\${b.y}\`);
  p.setAttribute('class', 'edge ' + e.dir);
  // Arrow points the way the data flows: into the store on a write, into the job on a read.
  const intoStore = left ? 'start' : 'end', intoJob = left ? 'end' : 'start';
  if (e.dir === 'w' || e.dir === 'rw') p.setAttribute('marker-' + intoStore, 'url(#aw)');
  if (e.dir === 'r') p.setAttribute('marker-' + intoJob, 'url(#ar)');
  if (e.dir === 'rw') p.setAttribute('marker-' + intoJob, 'url(#aw)');
  eg.appendChild(p); return p;
});
const nodeEls = new Map();
for (const n of D.nodes) {
  const { x, y, w } = xy.get(n.id);
  const g = document.createElementNS(NS, 'g');
  const cls = ['node', 'k-' + n.kind]; if (n.flags.length) cls.push('flag'); if (!nb.get(n.id).length) cls.push('dead');
  g.setAttribute('class', cls.join(' ')); g.setAttribute('transform', \`translate(\${x},\${y})\`);
  let label = n.label + (n.kind === 'cloud' ? ' (cloud)' : n.kind === 'windows' ? ' (Windows)' : '') + (n.enabled === false ? ' (off)' : '');
  const maxc = Math.floor((w - (n.flags.length ? 30 : 12)) / 6.6); if (label.length > maxc) label = label.slice(0, maxc - 1) + '…';
  g.innerHTML = \`<rect width="\${w}" height="\${H}" rx="4"/><text x="6" y="13">\${esc(label)}</text>\` +
    (n.flags.length ? \`<rect class="mark" x="\${w - 22}" y="3" width="18" height="12" rx="6"/><text class="markt" x="\${w - 13}" y="12.5" text-anchor="middle">!\${n.flags.length > 1 ? n.flags.length : ''}</text>\` : '');
  const t = document.createElementNS(NS, 'title'); t.textContent = n.label + (n.flags.length ? ' — in gap ' + n.flags.map((f) => f + 1).join(', ') : ''); g.appendChild(t);
  g.addEventListener('mouseenter', () => { if (!locked) light(n.id); });
  g.addEventListener('mouseleave', () => { if (!locked) clear(); });
  g.addEventListener('click', (ev) => { ev.stopPropagation(); locked = n.id; light(n.id); detail(n); });
  ng.appendChild(g); nodeEls.set(n.id, g);
}
document.getElementById('graph').appendChild(svg);
let locked = null;
const set = (el, c, on) => el.classList.toggle(c, on);
function clear() {
  edgeEls.forEach((p) => { set(p, 'hot', false); set(p, 'dim', false); });
  nodeEls.forEach((g) => { set(g, 'dim', false); set(g, 'sel', false); set(g, 'gsel', false); });
}
function light(id) {
  const keep = new Set([id]); const hot = new Set(nb.get(id));
  hot.forEach((i) => { keep.add(D.edges[i].job); keep.add(D.edges[i].store); });
  edgeEls.forEach((p, i) => { set(p, 'hot', hot.has(i)); set(p, 'dim', !hot.has(i)); });
  nodeEls.forEach((g, k) => { set(g, 'dim', !keep.has(k)); set(g, 'sel', k === id); set(g, 'gsel', false); });
}
function lightGap(gi) {
  const ids = new Set(D.gaps[gi].nodes.filter((x) => byId.has(x)));
  const hot = new Set([...ids].flatMap((x) => nb.get(x)));
  edgeEls.forEach((p, i) => { set(p, 'hot', hot.has(i)); set(p, 'dim', !hot.has(i)); });
  nodeEls.forEach((g, k) => { set(g, 'gsel', ids.has(k)); set(g, 'sel', false); set(g, 'dim', ids.size > 0 && !ids.has(k) && ![...hot].some((i) => D.edges[i].job === k || D.edges[i].store === k)); });
  const first = [...ids][0]; if (first) { const el = nodeEls.get(first); const box = document.getElementById('graph'); const p = xy.get(first); const k = svg.getBoundingClientRect().width / (width + 20); box.scrollTo({ top: Math.max(0, p.y * k - 120), behavior: 'smooth' }); void el; }
}
svg.addEventListener('click', () => { locked = null; clear(); gapsPanel(); });

const side = document.getElementById('side');
const DIRS = { w: 'Writes', r: 'Reads', rw: 'Reads and writes', m: 'Names it (direction unclear)' };
function gapsPanel(open = -1) {
  side.innerHTML = \`<h3>Gaps, ranked</h3><p class="muted" style="margin:0 0 8px;font-size:12.5px">Each is a check the script runs; the ones that explain a failure on record come first. Nothing here is fixed yet: this is the list to decide from. Click one to see its evidence and the boxes it points at.</p>\` +
    D.gaps.map((g, i) => \`<div class="gap\${i === open ? ' on' : ''}" data-i="\${i}"><div class="t"><span class="i">\${i + 1}.</span><span>\${esc(g.title)}\${g.n > 1 ? ' (' + g.n + ')' : ''}\${g.failure.length ? '<span class="badge">failure on record</span>' : ''}</span></div>
      <div class="ev"><p>\${esc(g.what)}</p>\${g.failure.map((f) => '<p><b>Explains:</b> ' + esc(f.what) + ' (' + (f.caught === 'yes' ? 'shown by this check' : 'shown in part') + ')</p>').join('')}
      \${g.nodes.filter((x) => byId.has(x)).length ? '' : '<p class="muted">Not a box on the map; the evidence is below.</p>'}
      <ul>\${g.evidence.slice(0, 14).map((e) => '<li class="mono">' + esc(e) + '</li>').join('')}\${g.evidence.length > 14 ? '<li>and ' + (g.evidence.length - 14) + ' more</li>' : ''}</ul></div></div>\`).join('');
  side.querySelectorAll('.gap').forEach((el) => el.addEventListener('click', () => {
    const i = +el.dataset.i; const was = el.classList.contains('on');
    locked = was ? null : 'gap'; if (was) { clear(); gapsPanel(); } else { lightGap(i); gapsPanel(i); }
  }));
}
function detail(n) {
  const wires = nb.get(n.id).map((i) => D.edges[i]);
  const groups = {}; wires.forEach((e) => (groups[e.dir] = groups[e.dir] || []).push(e));
  const name = (e) => byId.get(e.job === n.id ? e.store : e.job).label;
  const isJob = n.col === 1;
  const kinds = { job: 'Scheduled job', cloud: 'Cloud task', windows: 'Windows task', input: 'Comes in from outside', note: 'Vault note', vault: 'Vault folder', state: 'Laptop state', db: 'Database or spreadsheet', tohim: 'Reaches him' };
  side.innerHTML = \`<div class="det"><button class="x" id="back">Back to gaps</button><h3>\${esc(n.label)}</h3><div class="muted">\${esc(kinds[n.kind] || n.kind)}</div>
    <dl>\${isJob ? \`<dt>What it is</dt><dd>\${esc(n.desc || '—')}</dd><dt>When</dt><dd class="mono">\${esc(n.when)}</dd><dt>Model</dt><dd>\${esc(n.model)}</dd>
      <dt>Warned if it stops</dt><dd>\${n.check ? 'yes (' + esc(n.check) + ')' : '<b style="color:var(--critical)">no</b>'}</dd><dt>Runs</dt><dd class="mono">\${esc(n.script)}</dd>\`
      : (n.path ? \`<dt>Where</dt><dd class="mono">\${esc(n.path)}</dd>\` : '')}
      <dt>In gaps</dt><dd>\${n.flags.length ? n.flags.map((f) => (f + 1) + '. ' + esc(D.gaps[f].title)).join('<br>') : 'none'}</dd></dl>
    \${wires.length ? '' : '<p><b>Nothing on the map connects to this.</b></p>'}
    \${['r', 'w', 'rw', 'm'].filter((k) => groups[k]).map((k) => \`<h3 style="margin-top:12px">\${isJob ? DIRS[k] : { r: 'Read by', w: 'Written by', rw: 'Read and written by', m: 'Named by' }[k]} (\${groups[k].length})</h3>\` +
      groups[k].map((e) => \`<div class="wire"><span class="w">\${esc(name(e))}</span>\${e.ev.map((v) => \`<span class="src mono">\${esc(v.at)} — \${esc(v.dir)}</span>\${v.line ? '<span class="ln mono">' + esc(v.line) + '</span>' : ''}\`).join('')}</div>\`).join('')).join('')}</div>\`;
  document.getElementById('back').addEventListener('click', () => { locked = null; clear(); gapsPanel(); });
}
gapsPanel();
})();
</script></body></html>
`;
}
