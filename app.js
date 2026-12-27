'use strict';
// The screen. kit.js supplies $, el, t, num, download, readText, onFiles, recall and remember.
const API = 'https://gitlab.com/api/v4/projects/61336882/repository/', DAY = 864e5;
let list = null;    // { records, date, fetched } and later .index
let work = null;    // { refs, results, name, from, failed, example, asked, stale }
let message = null, busy = null, running = 0;

// ---------- the list, kept in the browser between visits ----------
const store = (mode, act) => new Promise((ok, no) => {
  const open = indexedDB.open(TOOL.id, 1);
  open.onupgradeneeded = () => open.result.createObjectStore('list');
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const db = open.result, tx = db.transaction('list', mode), r = act(tx.objectStore('list'));
    tx.oncomplete = () => { db.close(); ok(r.result); };
    tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
  };
});
const breathe = () => new Promise((r) => { setTimeout(r, 0); });
const setBusy = (key, part = null) => { busy = key && { key, part }; renderBusy(); };

function setList(records, date, fetched) {
  list = { records, date, fetched, index: Retract.index(records) };
  renderSource();
}
async function downloadList() {
  setBusy('busyList', 0);
  const options = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' };
  const commits = await fetch(`${API}commits?ref_name=main&path=retraction_watch.csv&per_page=1`, { ...options, signal: AbortSignal.timeout(30000) });
  if (!commits.ok) throw new Error(commits.status);
  const [{ id, created_at: made }] = await commits.json();
  if (list?.date === made) { list.fetched = Date.now(); } else {
    const r = await fetch(`${API}files/retraction_watch.csv/raw?ref=${encodeURIComponent(id)}`, options);
    if (!r.ok) throw new Error(r.status);
    const size = +r.headers.get('X-Gitlab-Size') || 7e7, reader = Retract.listReader(), body = r.body.getReader(), text = new TextDecoder();
    let done = 0;
    for (;;) {
      const { value, done: end } = await body.read();
      if (end) break;
      done += value.length;
      reader.push(text.decode(value, { stream: true }));
      setBusy('busyList', Math.min(1, done / size));
    }
    reader.push(text.decode());
    const records = reader.end();
    if (records.length < 50000 || (r.headers.has('X-Gitlab-Size') && done !== size)) throw new Error('incomplete list');
    setBusy('busyLoad');
    await breathe();
    setList(records, made, Date.now());
  }
  await saveList();
}
const saveList = () => store('readwrite', (s) => s.put({ records: list.records.map(({ letters, words, ...r }) => r), date: list.date, fetched: list.fetched }, 'now')).catch(() => {}); // without storage it is downloaded again next time

// Returns true if the list is there but could not be refreshed.
async function needList() {
  if (!list) {
    setBusy('busyLoad');
    await breathe();
    const kept = await store('readonly', (s) => s.get('now')).catch(() => null);
    if (kept?.records?.length) setList(kept.records, kept.date, kept.fetched);
  }
  if (list && Date.now() - list.fetched < 7 * DAY) return false;
  try { await downloadList(); return false; } catch (e) {
    if (list) return true;
    throw Object.assign(e, { code: 'listFail' });
  }
}

// ---------- checking ----------
async function run(refs, name, from) {
  if (!refs.length) { message = ['noRefs']; return render(); }
  const turn = ++running;
  message = null; work = null;
  render();
  try {
    const stale = await needList();
    setBusy('busyCheck');
    await breathe();
    let results = refs.map((r) => Retract.check(r, list.index)), failed = [];
    const asked = recall('online', true);
    if (asked && results.some((r) => r.dois.length || r.pmid)) { setBusy('busyOnline'); ({ results, failed } = await Online.add(results)); }
    if (turn === running) work = { refs, results, name, from, failed, asked, stale };
  } catch (e) { if (turn === running) message = [e.code in TEXT.nl ? e.code : 'failed']; }
  if (turn === running) { setBusy(null); render(); }
}
async function openFile(file) {
  message = null;
  try {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer()), sign = String.fromCharCode(...head);
    if (sign === '%PDF') throw { code: 'pdf' };
    if (sign.startsWith('PK') || sign === '\xd0\xcf\x11\xe0') {
      const { blocks } = await Docx.read(new Uint8Array(await file.arrayBuffer())), { refs, from } = Refs.fromWord(blocks);
      return await run(refs, file.name, from);
    }
    const text = await readText(file);
    if (/^\uFEFF?Record ID,/.test(text)) { // the list itself, downloaded by hand
      const reader = Retract.listReader();
      reader.push(text);
      setList(reader.end(), new Date(file.lastModified).toISOString(), Date.now());
      await saveList();
      message = ['refreshed'];
      return render();
    }
    await run(Refs.fromAny(text), file.name, 'list');
  } catch (e) { message = [e.code in TEXT.nl ? e.code : 'failed']; setBusy(null); render(); }
}
function example() {
  running++;
  const reader = Retract.listReader();
  reader.push(Example.list);
  const index = Retract.index(reader.end()), refs = Refs.fromAny(Example.text);
  message = null;
  work = { refs, results: refs.map((r) => Retract.check(r, index)), name: null, from: 'list', failed: [], example: true };
  setBusy(null);
  render();
}

// ---------- screen ----------
const day = (s) => { const p = s.split('-').map(Number); return !p[0] ? '' : new Date(Date.UTC(p[0], (p[1] || 1) - 1, parseInt(s.slice(8, 10), 10) || 1)).toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', { timeZone: 'UTC', year: 'numeric', ...(p[1] && { month: 'long' }), ...(s.length >= 10 && { day: 'numeric' }) }); };
const doiUrl = (d) => `https://doi.org/${encodeURI(d).replace(/[?#]/g, encodeURIComponent)}`;
const link = (key, href) => el('a', { href, target: '_blank', rel: 'noreferrer', textContent: t(key) });
const by = { doi: 'byDoi', pmid: 'byPmid', title: 'byTitleShort' };

function renderBusy() {
  $('busy').hidden = !busy;
  $('refresh').disabled = $('go').disabled = !!busy;
  if (!busy) return;
  if ($('busyText').textContent !== t(busy.key)) $('busyText').textContent = t(busy.key);
  if (busy.part === null) $('bar').removeAttribute('value'); else $('bar').value = busy.part;
}
function renderSource() { $('source').textContent = list ? t('source', { n: num(list.records.length), date: day(list.date.slice(0, 10)) }) : t('sourceNone'); }

function refLine(ref, marks) {
  const p = el('p', { className: 'ref' });
  if (ref.n) p.append(el('b', {}, `${ref.n}. `));
  let at = 0;
  for (const [s, e] of marks) { p.append(ref.text.slice(at, s), el('mark', {}, ref.text.slice(s, e))); at = e; }
  p.append(ref.text.slice(at));
  return p;
}
function flaggedItem(ref, res) {
  const { status, records } = res, main = records.find((r) => r.nature === (res.maybe || status)) || records[0], why = el('div', { className: 'why' });
  const say = (key, vars) => why.append(el('p', {}, t(key, vars)));
  if (status === 'notice') say('noticeWhy', { title: main.title });
  if (res.why) say(res.why, { maybe: res.maybe && t(res.maybe).toLowerCase() });
  if (status === 'possible' && main) say('paper', { title: main.title, who: main.authors[0] || '?', year: main.year || '?' });
  if (main?.reasons.length) { why.append(el('p', {}, t('reason', { reasons: '\u0000' }).split('\u0000')[0], el('span', { lang: 'en' }, main.reasons.join('; ')), '.')); }
  if (status === 'retracted' && main.reasons.some((r) => /^retract and replace/i.test(r))) say('replaced');
  const earlier = records.filter((r) => r !== main && status !== 'possible' && status !== 'notice');
  if (earlier.length) say('history', { items: earlier.map((r) => `${t(r.nature).toLowerCase()}${r.date ? ` (${day(r.date)})` : ''}`).join(', ') });
  if (res.by === 'title' && status !== 'possible') say('foundTitle');
  if (main?.source) say('foundAt', { source: main.source === 'pubmed' ? 'PubMed' : 'Crossref' });
  const links = el('div', { className: 'links' });
  if (main) {
    if (main.noticeDoi) links.append(link('linkNotice', doiUrl(main.noticeDoi)));
    if (main.doi && main.doi !== main.noticeDoi) links.append(link('linkPaper', doiUrl(main.doi)));
    if (main.source === 'pubmed') links.append(link('linkPubmed', `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(main.pmid)}/`));
    const blog = records.flatMap((r) => r.urls).find((u) => /^https?:\/\/(?:www\.)?retractionwatch\.com\//.test(u));
    if (blog) links.append(link('linkBlog', blog));
  }
  if (links.childElementCount && !work.example) why.append(links); // the DOIs of the example do not exist
  const date = status !== 'possible' && status !== 'notice' && main?.date;
  return el('li', { className: status }, el('div', { className: 'stamp' }, t(status), ...(date ? [el('small', {}, day(date))] : [])), el('div', {}, refLine(ref, res.marks), why));
}
const count = (...s) => work.results.filter((r) => s.includes(r.status)).length;

function render() { // called at the start and after a change of language
  $('start').hidden = !!work;
  $('work').hidden = !work;
  $('clear').disabled = !work && !busy;
  $('status').textContent = message ? t(...message) : '';
  $('online').checked = recall('online', true);
  renderBusy();
  renderSource();
  if (!work) return;
  const { refs, results } = work, total = refs.length, n = count('retracted'), extra = [['alsoConcern', count('concern')], ['alsoPossible', count('possible')], ['alsoOther', count('corrected', 'reinstated', 'misc', 'notice')]];
  $('verdict').textContent = t(n > 1 ? 'verdictN' : `verdict${n}`, { n: num(n) });
  $('scope').textContent = [work.from === 'loose' ? t('scopeLoose', { total: num(total) }) : total === 1 ? t('scopeOne') : work.name ? t('scopeFile', { total: num(total), name: work.name }) : t('scopePaste', { total: num(total) }), ...extra.filter(([, k]) => k).map(([key, k]) => t(key, { n: num(k) }))].join(' ');
  const trouble = [work.example && t('exampleNote'), work.failed.length && t('trouble', { names: work.failed.join(` ${t('and')} `) }), !work.example && !work.asked && t('notAsked'), work.stale && t('oldList', { date: day(list.date.slice(0, 10)) })].filter(Boolean);
  $('trouble').hidden = !trouble.length;
  $('trouble').textContent = trouble.join(' ');
  const pairs = refs.map((ref, i) => ({ ref, res: results[i] })), rank = (p) => Retract.ORDER.indexOf(p.res.status);
  $('flagged').replaceChildren(...pairs.filter((p) => p.res.status !== 'none').sort((a, b) => rank(a) - rank(b)).map((p) => flaggedItem(p.ref, p.res)));
  const clean = pairs.filter((p) => p.res.status === 'none');
  $('cleanBox').hidden = !clean.length;
  $('cleanTitle').textContent = t(clean.length === 1 ? 'clean1' : 'cleanN', { n: num(clean.length) });
  $('cleanNote').textContent = t('cleanNote', { n: num(clean.filter((p) => p.res.checkedBy === 'title').length) });
  $('clean').replaceChildren(...clean.map(({ ref, res }) => el('li', {}, refLine(ref, []), ...(res.checkedBy === 'title' ? [el('span', { className: 'dim' }, t('byTitle'))] : []))));
}

function save() {
  const rows = work.refs.map((ref, i) => {
    const res = work.results[i], main = res.records.find((r) => r.nature === (res.maybe || res.status)) || res.records[0];
    return [ref.n || '', ref.text, t(res.status), main?.date || '', (main?.reasons || []).join('; '), main?.noticeDoi ? doiUrl(main.noticeDoi) : '', t(by[res.by] || by[res.checkedBy])];
  });
  download(t('outFile'), Kit.toCsv([['colNo', 'colRef', 'colStatus', 'colDate', 'colReason', 'colNotice', 'colBy'].map((k) => t(k)), ...rows], lang));
}

$('go').onclick = () => { const text = $('paste').value; if (!text.trim()) { message = ['pasteFirst']; render(); return $('paste').focus(); } run(Refs.fromAny(text), null, 'list'); };
$('example').onclick = example;
$('save').onclick = save;
$('online').onchange = () => remember('online', $('online').checked);
$('refresh').onclick = async () => {
  message = null;
  try { await downloadList(); message = ['refreshed']; } catch { message = ['listFail']; }
  setBusy(null);
  render();
};
onFiles(([file]) => openFile(file));
start();
store('readonly', (s) => s.get('now')).then((kept) => { if (!list && kept?.records?.length) setList(kept.records, kept.date, kept.fetched); }).catch(() => {}); // so that the date shows at once
