// Browser gate (Definition of done, item 3): the shipped page in headless
// Chrome, every rendered QR code decoded with BarcodeDetector and compared
// byte for byte with the text it claims to carry, in both payload modes and
// for the combined code; no request beyond the dev server, no console error
// or warning (CSP violations surface there), no uncaught exception.
//
// Not part of `npm test`: it needs Chrome on this machine (and outside a
// command sandbox) and Node ≥ 22 for the built-in WebSocket.
//
// Usage: node scripts/browser-gate/run.mjs [--sweep] [--out=<file.json>] [--keep]
//   --sweep  also records the scale/blur sweep and the ECC alternatives per
//            code (a report, not a gate; takes a few minutes)
//   --out    writes the raw results as JSON
//   --keep   leaves the dev server and Chrome running (debugging)
//   CHROME=<path> overrides the browser binary.
// Exit 1 on any failed check; the summary lists every code and its verdict.
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTarget } from './cdp.mjs';
import { encodeFragment, decodeFragment } from '../../fragment.js';
import { newEvent } from '../../model.js';
import { A, B, C, D } from '../../test/helpers/fixtures.mjs';

const here = new URL('.', import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SWEEP = process.argv.includes('--sweep');
const KEEP = process.argv.includes('--keep');
const OUT = (process.argv.find((a) => a.startsWith('--out=')) || '').slice(6);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TZ = 'Europe/Berlin';
// The fixtures plus one event with 4-byte UTF-8, curly quotes, an en dash, ß and
// the escaped characters ; and newline — the charset and escaping probe.
const E = newEvent({
  title: 'Party 🎉 „Zitat“ – Café', date: '2026-11-05', startTime: '19:00', endTime: '23:00',
  location: 'Straße 1; Hof', description: 'Erste Zeile\nZweite Zeile, mit Komma',
});
const EVENTS = [A, B, C, D, E];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);

async function freePort() {
  return new Promise((ok, bad) => {
    const s = createServer();
    s.on('error', bad);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

async function waitHttp(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await sleep(100);
  }
  throw new Error(`not reachable within ${ms} ms: ${url}`);
}

const children = [];
let stopping = false;
// A child that dies mid-run (the dev server, Chrome) is named with the end of its stderr; loads fail after that.
function start(cmd, args, label) {
  const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let tail = '';
  p.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); });
  p.on('error', (e) => { log(label, 'failed to start:', e.message); });
  p.on('exit', (code, signal) => { if (!stopping) log(label, `exited (${code ?? signal}) --`, tail.trim().split('\n').slice(-5).join(' | ') || 'no stderr'); });
  children.push(p);
  return p;
}
let profile = null;
async function cleanup() {
  if (KEEP) return;
  stopping = true;
  for (const p of children) { try { p.kill(); } catch {} }
  if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
}
process.on('SIGINT', async () => { await cleanup(); process.exit(130); });

const failures = [];
const fail = (msg) => { failures.push(msg); console.log('FAIL', msg); };
const ok = (msg) => console.log('ok  ', msg);

try {
  const httpPort = await freePort();
  const cdpPort = await freePort();
  const BASE = `http://127.0.0.1:${httpPort}/`;
  start('python3', [fileURLToPath(new URL('serve.py', here)), String(httpPort), ROOT], 'http.server');
  await waitHttp(BASE + 'index.html', 5000);
  profile = await mkdtemp(join(tmpdir(), 'calqrii-gate-'));
  start(CHROME, ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-background-networking', 'about:blank'], 'chrome');
  await waitHttp(`http://127.0.0.1:${cdpPort}/json/version`, 10000);

  const fragment = await encodeFragment({ events: EVENTS, tz: TZ });
  const probeSrc = await readFile(new URL('probe.js', here), 'utf8');
  const t = await openTarget(cdpPort);
  // The shared fixture uses Berlin time. A host in another zone would show
  // the foreign-zone banner before the address-search assertions even run.
  await t.send('Emulation.setTimezoneOverride', { timezoneId: TZ });
  const requests = [];
  const logEntries = [];
  const exceptions = [];
  const failedLoads = []; // the console message "Failed to load resource" carries no URL; this does
  const urlOf = new Map();
  const inFlight = new Set(); // request ids sent and neither finished nor failed
  let phase = 'load';
  t.on('Network.requestWillBeSent', (p) => { urlOf.set(p.requestId, p.request.url); inFlight.add(p.requestId); requests.push({ url: p.request.url, type: p.type, phase }); });
  t.on('Network.loadingFinished', (p) => inFlight.delete(p.requestId));
  t.on('Network.loadingFailed', (p) => { inFlight.delete(p.requestId); if (!p.canceled) failedLoads.push(`${urlOf.get(p.requestId) ?? p.requestId} (${p.errorText})`); });
  t.on('Log.entryAdded', (p) => logEntries.push({ ...p.entry, phase }));
  t.on('Runtime.exceptionThrown', (p) => exceptions.push({ text: p.exceptionDetails.exception?.description || p.exceptionDetails.text, phase }));
  t.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error' || p.type === 'warning') logEntries.push({ source: 'console', level: p.type, text: p.args.map((a) => a.value ?? a.description).join(' '), phase });
  });
  for (const d of ['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable']) await t.send(d);
  await t.send('Network.setCacheDisabled', { cacheDisabled: true });
  await t.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  async function waitFor(expr, ms = 3000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await t.evaluate(expr).catch(() => false)) return true; await sleep(100); }
    return false;
  }
  // A page step's deadline: when it passes with loads still in flight (a slow, healthy load), wait for them
  // (up to 10 s) and look once more before calling the page not ready.
  async function ready(expr, ms = 3000) {
    if (await waitFor(expr, ms)) return true;
    const end = Date.now() + 10000;
    while (inFlight.size && Date.now() < end) await sleep(100);
    return waitFor(expr, 500);
  }
  // serve.py has no backlog trouble any more, but a load can still fail (a busy machine, a cold Chrome); a
  // reload cures it. A step is retried ONLY when a load failed during the attempt -- a page that is not ready
  // without any failed load is a fault of the page, and a reload would hide it. A failed attempt leaves e.g. a
  // net::ERR_CONNECTION_RESET behind: rewind() drops the console entries, exceptions and failed loads the
  // attempts since mark() recorded, so only the attempt that works is judged and earlier phases stay. The
  // request list is never rewound: the off-origin check sees every attempt.
  const mark = () => ({ l: logEntries.length, e: exceptions.length, f: failedLoads.length });
  const rewind = (m) => { logEntries.length = m.l; exceptions.length = m.e; failedLoads.length = m.f; };
  const loadFailed = (m) => failedLoads.length > m.f;
  const failedSince = (m) => failedLoads.slice(m.f).join(', ') || 'no failed load recorded';
  // `reload`: the tab already shows this URL, so navigating to it again would only be a same-document step.
  async function loadView(reload = false) {
    const m = mark();
    for (let attempt = 1; attempt <= 5; attempt++) {
      rewind(m);
      if (attempt === 1 && !reload) await t.send('Page.navigate', { url: BASE + '#' + fragment });
      else await t.send('Page.reload', { ignoreCache: true });
      await sleep(300);
      if (await ready(`document.querySelectorAll('#view-list > li').length === ${EVENTS.length} && !document.querySelector('#view-section').hidden`)) return attempt;
      if (!loadFailed(m)) throw new Error('view not ready and no load failed -- not retried');
      log('view not ready, retry', attempt, '--', failedSince(m));
    }
    throw new Error('page never reached the view screen');
  }
  ok(`view shows ${EVENTS.length} events (load attempts: ${await loadView()})`);

  // "New event" from the view: the form must be visible and focused once the (asynchronous) render is through
  phase = 'nav';
  await t.evaluate(`document.querySelector('#view-new').click(), true`);
  if (await waitFor(`!document.querySelector('#view-section').hidden === false && document.activeElement && document.activeElement.id === 'f-title'`, 2000)) ok('"New event" from the view shows the form and focuses the title');
  else fail(`"New event" from the view: form hidden=${await t.evaluate(`document.querySelector('form').hidden`)}, focus on ${await t.evaluate(`document.activeElement && (document.activeElement.id || document.activeElement.tagName)`)}`);

  // Address search: its messages appear under its button, in view where the click happened (the banner sits at
  // the page top, 500–700 px out of view). The consent is declined: the gate allows no request beyond the dev server.
  phase = 'geo';
  const geoClick = (loc) => t.evaluate(`(async () => {
    const f = document.querySelector('#f-location'); f.value = ${JSON.stringify(loc)}; f.dispatchEvent(new Event('input', { bubbles: true }));
    const btn = document.querySelector('#geo-search'); btn.scrollIntoView({ block: 'center' });
    await new Promise((r) => setTimeout(r, 100));
    btn.click();
    await new Promise((r) => setTimeout(r, 100));
    const st = document.querySelector('#geo-status'); const b = st.getBoundingClientRect();
    return { shown: !st.hidden, inView: b.top >= 0 && b.bottom <= innerHeight, buttons: st.querySelectorAll('button').length, banner: !document.querySelector('#banner').hidden };
  })()`);
  const empty = await geoClick('');
  const asked = await geoClick('Marktplatz 1, Bonn');
  await t.evaluate(`(document.querySelectorAll('#geo-status button')[1].click(), true)`);
  const declined = await t.evaluate(`document.querySelector('#geo-status').hidden`);
  if (!empty.shown || !empty.inView || empty.banner || !asked.shown || !asked.inView || asked.buttons !== 2 || asked.banner || !declined) fail(`address search messages: ${JSON.stringify({ empty, asked, declined })}`);
  else ok('address search: "enter an address" and the consent question appear in view under the button, declining hides it');

  // All day: the duration select counts days; a preset sets the end date, a typed end date is read back.
  phase = 'days';
  const days = await t.evaluate(`(async () => {
    const q = (s) => document.querySelector(s); const tick = () => new Promise((r) => setTimeout(r, 50));
    const set = (s, v) => { const e = q(s); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); };
    set('#f-date', '2030-10-20'); await tick();
    q('#f-allday').click(); await tick();
    const rows = [!q('#dur-row').hidden, !q('#day-dur-row').hidden];
    set('#f-day-duration', '3'); await tick();
    const preset = q('#f-end-date').value;
    set('#f-end-date', '2030-10-26'); await tick();
    const week = q('#f-day-duration').value;
    set('#f-end-date', '2030-10-29'); await tick();
    const other = q('#f-day-duration').value;
    // A typed span selects both days; a preset then shrinks the grid to the start day (the end lives in the field).
    set('#f-day-duration', '2'); await tick();
    const shrunk = [[...document.querySelectorAll('#calendar [aria-pressed="true"]')].map((b) => b.dataset.date), q('#f-end-date').value];
    // The grid stays the user's: a preset neither pulls a day into the selection nor blocks "each" or "Clear".
    const day = async (d) => { q('[data-date="' + d + '"]').click(); await tick(); };
    const picked = () => [...document.querySelectorAll('#calendar [aria-pressed="true"]')].map((b) => b.dataset.date);
    // "other" sets nothing: a day picked then is a one-day event, read back as "1".
    q('#clear-sel').click(); await tick();
    set('#f-day-duration', 'custom'); await tick();
    await day('2030-10-05');
    const otherPick = [q('#f-date').value, q('#f-end-date').value, q('#f-day-duration').value];
    q('#clear-sel').click(); await tick();
    set('#f-day-duration', '3'); await tick();
    const noPull = picked().length;
    await day('2030-10-10');
    const oneDay = [q('#f-date').value, q('#f-end-date').value];
    await day('2030-10-15');
    const two = picked();
    q('input[name="days-mode"][value="each"]').click(); await tick();
    const eachHides = q('#day-dur-row').hidden;
    q('#clear-sel').click(); await tick();
    const cleared = q('#clear-sel').hidden;
    q('#f-allday').click(); await tick();
    return { rows, preset, week, other, shrunk, otherPick, noPull, oneDay, two, eachHides, cleared, back: [!q('#dur-row').hidden, !q('#day-dur-row').hidden] };
  })()`);
  const want = { rows: [false, true], preset: '2030-10-22', week: '7', other: 'custom', shrunk: [['2030-10-20'], '2030-10-21'], otherPick: ['2030-10-05', '2030-10-05', '1'], noPull: 0, oneDay: ['2030-10-10', '2030-10-12'], two: ['2030-10-10', '2030-10-15'], eachHides: true, cleared: true, back: [true, false] };
  if (JSON.stringify(days) !== JSON.stringify(want)) fail(`all-day duration: ${JSON.stringify(days)}`);
  else ok('all day: the duration counts days ("3 days" sets the end date, a typed end date is read back); a day picked in the grid takes the preset, a second pick adds to the selection instead of a rewritten one, "each" hides the day count, Clear clears');

  // Calendar defaults: moving the start keeps the event's length; unticking All day falls back to one day of 1 h;
  // a typed span reports the days it covers.
  phase = 'defaults';
  const defs = await t.evaluate(`(async () => {
    const q = (s) => document.querySelector(s); const tick = () => new Promise((r) => setTimeout(r, 50));
    // A headless window has no focus, so focus() fires no event: dispatch it, as a tap into the field would.
    const set = (s, v, ev = 'change') => { const e = q(s); e.dispatchEvent(new FocusEvent('focus')); e.value = v; e.dispatchEvent(new Event(ev, { bubbles: true })); };
    q('#clear-sel').click(); await tick();
    if (q('#f-allday').checked) { q('#f-allday').click(); await tick(); }
    set('#f-date', '2030-10-10'); await tick();
    set('#f-start', '09:00', 'input'); await tick();
    set('#f-duration', 'custom'); await tick();
    set('#f-end-date', '2030-10-12'); await tick();
    set('#f-end', '10:00', 'input'); await tick();
    set('#f-date', '2030-10-15'); await tick();
    const timed = [q('#f-end-date').value, q('#f-end').value];
    q('#f-allday').click(); await tick();
    set('#f-date', '2030-10-10'); await tick();
    set('#f-end-date', '2030-10-18'); await tick();
    set('#f-date', '2030-10-12'); await tick();
    const allDay = [q('#f-end-date').value, q('#f-day-duration').value];
    set('#f-date', '2030-10-20'); await tick();
    set('#f-end-date', '2030-11-02'); await tick();
    const label = /^14 /.test(q('#sel-info').textContent) ? 14 : q('#sel-info').textContent;
    q('#f-allday').click(); await tick();
    const picked = () => [...document.querySelectorAll('#calendar [aria-pressed="true"]')].map((b) => b.dataset.date);
    const untick = [q('#f-end-date').value, q('#f-duration').value, picked().join()];
    set('#f-start', '09:00', 'input'); await tick();
    untick.push(q('#f-end').value);
    // The grid sets the dates without the field's focus: the next typed start still moves from the grid's date.
    q('#clear-sel').click(); await tick();
    q('[data-date="2030-10-05"]').click(); await tick();
    q('[data-date="2030-10-06"]').click(); await tick();
    q('input[name="days-mode"][value="span"]').click(); await tick();
    set('#f-date', '2030-10-08'); await tick();
    const afterGrid = [q('#f-end-date').value];
    // A second change without a new focus (arrow keys in the field) moves on from the first.
    const d = q('#f-date'); d.value = '2030-10-10'; d.dispatchEvent(new Event('change', { bubbles: true })); await tick();
    afterGrid.push(q('#f-end-date').value);
    // Ticking again reads the one day unticking left; a blank start leaves the selection as it is.
    q('#clear-sel').click(); await tick();
    set('#f-date', '2030-10-10'); await tick();
    set('#f-end-date', '2030-10-14'); await tick();
    q('#f-allday').click(); await tick();
    const ticked = q('#f-day-duration').value;
    q('#f-allday').click(); await tick();
    q('#f-allday').click(); await tick();
    const retick = [ticked, q('#f-end-date').value];
    q('#f-allday').click(); await tick();
    set('#f-date', '2030-10-11'); await tick();
    q('#f-allday').click(); await tick();
    retick.push(q('#f-end-date').value);
    q('#clear-sel').click(); await tick();
    q('[data-date="2030-10-05"]').click(); await tick();
    q('[data-date="2030-10-06"]').click(); await tick();
    q('input[name="days-mode"][value="span"]').click(); await tick();
    set('#f-date', ''); await tick();
    q('#f-allday').click(); await tick();
    retick.push(picked().join());
    return { timed, allDay, label, untick, afterGrid, retick };
  })()`);
  const wantDefs = { timed: ['2030-10-17', '10:00'], allDay: ['2030-10-20', 'custom'], label: 14, untick: ['2030-10-20', '60', '2030-10-20', '10:00'], afterGrid: ['2030-10-09', '2030-10-11'], retick: ['5', '2030-10-10', '2030-10-11', '2030-10-05,2030-10-06'] };
  if (JSON.stringify(defs) !== JSON.stringify(wantDefs)) fail(`calendar defaults: ${JSON.stringify(defs)}`);
  else ok('defaults: moving the start keeps the length (timed and all day, preset or not), unticking All day gives one day of 1 h, a typed span counts its days');

  // Real keys: typing a year into From reports every stage (0002, 0020, 0202, 2029) as a change; the event must
  // keep its length across them and land on the final year (a synthetic .value write never shows the stages).
  await t.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await t.evaluate(`(async () => {
    const q = (s) => document.querySelector(s); const tick = () => new Promise((r) => setTimeout(r, 50));
    const set = (s, v, ev = 'change') => { const e = q(s); e.dispatchEvent(new FocusEvent('focus')); e.value = v; e.dispatchEvent(new Event(ev, { bubbles: true })); };
    q('#clear-sel').click(); await tick();
    set('#f-date', '2030-10-10'); await tick();
    set('#f-start', '09:00', 'input'); await tick();
    set('#f-duration', 'custom'); await tick();
    set('#f-end-date', '2030-10-12'); await tick();
    set('#f-end', '10:00', 'input'); await tick();
    q('#f-date').focus();
    return true;
  })()`);
  const key = async (k, code, vk, text) => {
    await t.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
    await t.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  };
  await key('ArrowRight', 'ArrowRight', 39); await key('ArrowRight', 'ArrowRight', 39); // to the year segment (last in every locale)
  for (const ch of '2029') await key(ch, 'Digit' + ch, 48 + Number(ch), ch);
  await new Promise((r) => setTimeout(r, 200));
  const typed = await t.evaluate(`[document.querySelector('#f-date').value, document.querySelector('#f-end-date').value]`);
  await t.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  if (JSON.stringify(typed) !== JSON.stringify(['2029-10-10', '2029-10-12'])) fail(`typing a year into From: ${JSON.stringify(typed)}`);
  else ok('defaults: typing a year key by key moves the event to that year with its length (no jump across the stages)');

  await loadView(true);
  phase = 'editor';
  await t.evaluate(`document.querySelector('#view-edit').click(), true`);
  if (!await waitFor(`document.querySelectorAll('[data-qr-panel] .qr svg').length >= ${EVENTS.length}`)) throw new Error('editor codes not rendered');
  await t.evaluate(`(() => { const c = document.querySelector('#combined-toggle'); if (!c.checked) c.click(); return true; })()`);
  if (!await waitFor(`!!document.querySelector('#combined-panel .qr svg')`)) throw new Error('combined code not rendered');
  await t.evaluate(probeSrc);

  const self = await t.evaluate('__probe.selfTest()');
  if (self.genuine && self.mutatedTextFlagged && self.blankNoDetection) ok('probe self-test: genuine text matches, a changed byte is flagged, a blank canvas yields nothing');
  else fail(`probe self-test: ${JSON.stringify(self)}`);

  phase = 'probe';
  const results = { base: BASE, fragment, modes: {}, ecc: [] };
  for (const mode of ['ics', 'link']) {
    await t.evaluate(`(() => { const r = document.querySelector('#payload input[value="${mode}"]'); if (!r.checked) r.click(); return true; })()`);
    await sleep(200);
    if (!await waitFor(`document.querySelectorAll('[data-qr-panel] .qr svg').length >= ${EVENTS.length + 1}`)) throw new Error(`codes not rendered in ${mode} mode`);
    const panels = await t.evaluate(`__probe.probePanels({ sweep: ${SWEEP} })`);
    results.modes[mode] = panels;
    if (panels.length !== EVENTS.length + 1) fail(`${mode}: ${panels.length} codes rendered, expected ${EVENTS.length + 1}`);
    for (const p of panels) {
      const label = `${mode} ${p.where} "${p.title}" ${p.bytes} B v${p.version} ${p.ecc}`;
      if (p.roundTrip.ok && p.detections === 1) ok(`${label}: decodes byte for byte`);
      else fail(`${label}: ${JSON.stringify(p.roundTrip)} (detections: ${p.detections})`);
      if (!p.text.startsWith(mode === 'link' ? BASE + '#' : 'BEGIN:VCALENDAR\r\n')) fail(`${label}: text does not look like a ${mode} payload`);
    }
    if (SWEEP) {
      phase = 'sweep';
      for (const p of panels) {
        log('ECC alternatives', mode, p.where, p.title);
        results.ecc.push({ mode, where: p.where, title: p.title, ...(await t.evaluate(`__probe.eccAlternatives(${JSON.stringify(p.text)})`)) });
      }
      phase = 'probe';
    }
  }

  // import.html: a pasted list becomes a pick list, "Open in calqrii" lands in the view with exactly those events.
  phase = 'import';
  const IMPORT_TEXT = ['Termine', 'Sa, 05.10.2030, 19:00 Uhr', 'Grillfest am Vereinsheim', 'Ort: Vereinsheim, Am Sportplatz 3',
    '17.–18.10.2030', 'Hüttenwochenende', 'Mi 21.10.2030 18:30–20:00 Vorstandssitzung', 'Fr 12.09.2020 Sommerfest (vorbei)'].join('\n');
  const IMPORT_TITLES = ['Grillfest am Vereinsheim', 'Hüttenwochenende', 'Vorstandssitzung']; // the 2020 event is past: hidden and not selected
  // Boot check: applyLang() sets the placeholder, so an empty one means a module load was reset by the dev server.
  const bootMark = mark();
  for (let attempt = 1; ; attempt++) {
    rewind(bootMark);
    if (attempt === 1) await t.send('Page.navigate', { url: BASE + 'import.html' });
    else await t.send('Page.reload', { ignoreCache: true });
    if (await ready(`!!document.querySelector('#imp-text') && document.querySelector('#imp-text').placeholder !== ''`)) break;
    if (!loadFailed(bootMark)) throw new Error('import page did not boot and no load failed -- not retried');
    if (attempt === 5) throw new Error('import page did not boot');
    log('import page not booted, retry', attempt, '--', failedSince(bootMark));
  }
  const paste = (text) => t.evaluate(`(() => { const ta = document.querySelector('#imp-text'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  // Per-event codes: a calendar event that names its page gets two (its calqrii link, its page), both decoded;
  // a second event in the file proves the link holds this card's event, not the selection.
  await t.evaluate(probeSrc);
  const EVENT_URL = 'https://example.org/termine/grillfest?id=7&lang=de';
  await paste(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART:20301005T170000Z', 'DTEND:20301005T190000Z', 'SUMMARY:Grillfest', `URL:${EVENT_URL}`, 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20301006T170000Z', 'DTEND:20301006T190000Z', 'SUMMARY:Flohmarkt', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
  await waitFor(`document.querySelectorAll('#imp-list > li').length === 2`);
  await t.evaluate(`(document.querySelector('.imp-codes').open = true, true)`);
  if (!await waitFor(`document.querySelectorAll('.imp-code .qr svg').length === 2`)) fail(`import codes: ${await t.evaluate(`document.querySelectorAll('.imp-code').length`)} codes rendered, 2 expected`);
  else {
    const codes = await t.evaluate('__probe.probeImportCodes()');
    const bad = codes.filter((c) => !c.roundTrip.ok);
    const own = codes.length ? await decodeFragment(codes[0].text.slice(codes[0].text.indexOf('#') + 1)) : null;
    const ownTitles = own && own.status === 'ok' ? own.events.map((e) => e.title) : null;
    if (codes.length !== 2 || bad.length || !codes[0].text.startsWith(BASE + '#') || codes[1].text !== EVENT_URL || JSON.stringify(ownTitles) !== '["Grillfest"]') fail(`import codes: ${JSON.stringify(codes)}, link events ${JSON.stringify(ownTitles)}`);
    else ok('import: an event opens two codes, its own calqrii link (that event only) and its page, both decoded byte for byte');
    await t.evaluate(`(document.querySelector('#imp-none').click(), true)`); // re-renders every card
    if (!await waitFor(`document.querySelector('.imp-codes').open && !document.querySelectorAll('.imp-codes')[1].open && document.querySelectorAll('.imp-code .qr svg').length === 2`)) fail('import codes: an open card closed on re-render');
    else ok('import: open codes stay open when the list re-renders');
    const attrs = await t.evaluate(`(() => {
      const links = document.querySelectorAll('.imp-code-link');
      dispatchEvent(new Event('beforeprint'));
      const printOpen = document.querySelectorAll('.imp-codes')[1].open;
      dispatchEvent(new Event('afterprint'));
      return { label: document.querySelector('.imp-codes > summary').getAttribute('aria-label'),
        hidden: [...document.querySelectorAll('.imp-code svg')].map((e) => e.getAttribute('aria-hidden')),
        own: links[0].target, page: links[1].target, rel: links[1].rel, printOpen };
    })()`);
    if (!/Grillfest$/.test(attrs.label) || attrs.hidden.join() !== 'true,true' || attrs.own !== '' || attrs.page !== '_blank' || attrs.rel !== 'noopener noreferrer' || attrs.printOpen) fail(`import codes attributes: ${JSON.stringify(attrs)}`);
    else ok('import: codes are named per event, hidden from readers behind their links, the source page opens apart, print leaves them shut');
  }
  await paste(IMPORT_TEXT);
  if (!await waitFor(`document.querySelectorAll('#imp-list > li').length === ${IMPORT_TITLES.length}`) || await t.evaluate(`document.querySelectorAll('.imp-codes[open]').length`) !== 0) fail('import codes: a new list opened codes of the previous one');
  else ok('import: a new list starts with every card\'s codes shut');
  if (!await waitFor(`document.querySelectorAll('#imp-list > li').length === ${IMPORT_TITLES.length} && (document.querySelector('#imp-open').getAttribute('href') || '').startsWith(${JSON.stringify(BASE + '#')})`)) {
    fail(`import: ${await t.evaluate(`document.querySelectorAll('#imp-list > li').length`)} cards, link ${await t.evaluate(`document.querySelector('#imp-open').getAttribute('href')`)}`);
  } else {
    const cards = await t.evaluate(`[...document.querySelectorAll('.imp-title')].map((e) => e.textContent)`);
    if (JSON.stringify(cards) !== JSON.stringify(IMPORT_TITLES)) fail(`import cards: ${JSON.stringify(cards)}`);
    else ok(`import: ${cards.length} upcoming events listed from the pasted text, the past one hidden`);
    // The click navigates to index.html, a fresh module graph. When a load of it failed, the retry goes to the
    // link's URL again: a reload if the tab already shows it, a navigation if the first one never committed.
    const openHref = await t.evaluate(`document.querySelector('#imp-open').href`);
    const openMark = mark();
    let opened = false;
    for (let attempt = 1; attempt <= 3 && !opened; attempt++) {
      rewind(openMark);
      if (attempt === 1) await t.evaluate(`document.querySelector('#imp-open').click(), true`);
      else if (await t.evaluate('location.href').catch(() => '') === openHref) await t.send('Page.reload', { ignoreCache: true });
      else await t.send('Page.navigate', { url: openHref });
      opened = await ready(`document.querySelectorAll('#view-list > li').length === ${IMPORT_TITLES.length} && !document.querySelector('#view-section').hidden`, 6000);
      if (!opened && !loadFailed(openMark)) break; // no failed load: a fault of the page, not retried
      if (!opened && attempt < 3) log('import: "Open in calqrii" did not reach the view, retry', attempt, '--', failedSince(openMark));
    }
    if (!opened) fail(`import: "Open in calqrii" did not reach the view (${failedSince(openMark)})`);
    else {
      const titles = await t.evaluate(`[...document.querySelectorAll('.view-title')].map((e) => e.textContent)`);
      const where = await t.evaluate(`document.querySelector('.view-where .where-text').textContent`);
      if (JSON.stringify(titles) !== JSON.stringify(IMPORT_TITLES) || where !== 'Vereinsheim, Am Sportplatz 3') fail(`import view: ${JSON.stringify(titles)}, where "${where}"`);
      else ok('import: the link opens the view with exactly the chosen events (titles and location intact)');
    }
  }

  phase = 'hygiene';
  const offOrigin = requests.filter((r) => !r.url.startsWith(BASE) && !r.url.startsWith('data:'));
  if (offOrigin.length) fail(`requests beyond the dev server: ${offOrigin.map((r) => r.url).join(', ')}`);
  else ok(`${requests.filter((r) => !r.url.startsWith('data:')).length} requests, all to ${BASE}`);
  const loud = logEntries.filter((e) => e.level === 'error' || e.level === 'warning');
  if (loud.length) fail(`console errors/warnings: ${loud.map((e) => e.text).join(' | ')}${failedLoads.length ? ` -- failed loads: ${failedLoads.join(', ')}` : ''}`);
  else ok('no console error or warning (no CSP violation)');
  if (exceptions.length) fail(`uncaught exceptions: ${exceptions.map((e) => e.text).join(' | ')}`);
  else ok('no uncaught exception');
  results.hygiene = { requests, logEntries, exceptions };
  if (OUT) { await writeFile(OUT, JSON.stringify(results, null, 1)); log('results written to', OUT); }
  await t.close();
} catch (e) {
  fail(`gate aborted: ${e.message}`);
} finally {
  await cleanup();
}
console.log(failures.length ? `browser gate: ${failures.length} failure(s)` : 'browser gate: all checks passed');
process.exit(failures.length ? 1 : 0);
