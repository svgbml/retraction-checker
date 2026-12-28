'use strict';
// The screen. kit.js supplies $, el, t, num, download, readText, onFiles, recall and remember.
const API = 'https://gitlab.com/api/v4/projects/61336882/repository/', DAY = 864e5;
let list = null;    // { records, date, fetched } and later .index
let work = null;    // { refs, results, name, from, failed, example, asked, stale } for one list, or { docs, failed, asked, stale, skipped, busy } for PDFs and folders
                    // docs: [{ name, title, paper, refs, listed, error, res, results }]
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

// ---------- PDFs and folders ----------
const READS = /\.(?:pdf|docx|bib|ris|nbib)$/i;
const isPdf = async (file) => (await file.slice(0, 1024).text()).includes('%PDF-');
async function readDoc({ path, file }) {
  const doc = { name: path, refs: [], results: [] };
  try {
    if (await isPdf(file)) return Object.assign(doc, Pdf.doc(await Pdf.read(new Uint8Array(await file.arrayBuffer()))));
    if (/\.docx$/i.test(path)) { const { blocks } = await Docx.read(new Uint8Array(await file.arrayBuffer())); doc.refs = Refs.fromWord(blocks).refs; } else doc.refs = Refs.fromAny(await readText(file));
    doc.listed = doc.refs.length > 0;
  } catch (e) { doc.error = e.code in TEXT.nl ? e.code : 'failed'; }
  return doc;
}
// files: [{ path, file }]. The papers themselves come first, because that answer is short to get; then all their references.
async function runDocs(files) {
  const turn = ++running, alive = () => { if (turn !== running) throw { code: 'stopped' }; };
  const wanted = files.filter(({ path }) => !/(?:^|\/)(?:\.|~\$)/.test(path)), readable = wanted.filter(({ path }) => files.length === 1 || READS.test(path)).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  message = null; work = null;
  if (!readable.length) { message = ['noFiles']; return render(); }
  try {
    setBusy('busyRead', 0);
    render();
    const docs = [];
    for (const f of readable) { docs.push(await readDoc(f)); alive(); setBusy('busyRead', docs.length / readable.length); }
    if (docs.length === 1 && docs[0].error) { message = [docs[0].error]; setBusy(null); return render(); }
    const stale = await needList(), asked = recall('online', true), failed = new Set();
    alive();
    setBusy('busyCheck');
    for (const d of docs) { await breathe(); alive(); if (d.paper) d.res = Retract.check(d.paper.ref, list.index); d.results = d.refs.map((r) => Retract.check(r, list.index)); }
    work = { docs, failed: [], asked, stale, skipped: wanted.length - readable.length, busy: asked };
    render();
    if (asked) {
      const ask = async (key, results) => {
        setBusy(key, 0);
        const r = await Online.add(results, undefined, (part) => { alive(); setBusy(key, part); });
        alive();
        r.failed.forEach((f) => failed.add(f));
        return r;
      };
      const papers = docs.filter((d) => d.paper);
      const own = await ask('busyPapers', papers.map((d) => d.res));
      papers.forEach((d, i) => { d.res = own.results[i]; d.paper.title = own.titles.get(d.paper.doi) || d.paper.title; });
      render();
      const all = await ask('busyOnline', docs.flatMap((d) => d.results));
      let at = 0;
      for (const d of docs) { d.results = all.results.slice(at, at + d.results.length); at += d.results.length; }
      Object.assign(work, { failed: [...failed].sort(), busy: false });
    }
  } catch (e) {
    if (turn !== running) return;
    message = [e.code in TEXT.nl ? e.code : 'failed'];
  }
  setBusy(null);
  render();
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
const count = (results, ...s) => results.filter((r) => s.includes(r.status)).length;
const plural = (key, n, vars) => t(n === 1 ? `${key}1` : `${key}N`, { n: num(n), ...vars });

// One paper: a stamp when the paper itself has a notice, and below it the references that have one.
function docItem(d) {
  const own = d.res && d.res.status !== 'none', bad = count(d.results, 'retracted'), flags = d.refs.map((ref, i) => ({ ref, res: d.results[i] })).filter((p) => p.res.status !== 'none').sort(byRank);
  const body = own ? flaggedItem({ text: d.paper.title || d.name }, { ...d.res, marks: [] }) : el('li', { className: bad ? 'cites' : 'mild' }, el('div', { className: 'tally' }, el('b', {}, num(bad || flags.length)), t(bad ? 'ofRefs' : 'ofRefsMild', { total: num(d.refs.length) })), el('div', {}, el('p', { className: 'ref' }, d.paper?.title || d.name)));
  const main = body.lastElementChild;
  if (d.paper?.title) main.firstElementChild.after(el('p', { className: 'dim name' }, d.name));
  if (own && d.refs.length) main.append(el('p', { className: 'also' }, t('cites', { n: num(bad), total: num(d.refs.length) })));
  else if (own) main.append(el('p', { className: 'also dim' }, t('noList')));
  if (flags.length) main.append(el('details', { open: work.docs.length === 1 || !own && flags.length < 4 }, el('summary', {}, plural('showRefs', flags.length)), el('ol', { className: 'flags' }, ...flags.map((p) => flaggedItem(p.ref, p.res)))));
  return body;
}
const byRank = (a, b) => Retract.ORDER.indexOf(a.res.status) - Retract.ORDER.indexOf(b.res.status);
function renderDocs() {
  const { docs } = work, read = docs.filter((d) => !d.error), papers = read.filter((d) => d.paper), refs = read.flatMap((d) => d.results), own = papers.filter((d) => d.res.status === 'retracted').length, cited = count(refs, 'retracted');
  const single = docs.length === 1;
  $('verdict').textContent = single ? (own ? t('oneRetracted') : t(cited > 1 ? 'verdictN' : `verdict${cited}`, { n: num(cited) })) : papers.length ? t(own > 1 ? 'papersN' : `papers${own}`, { n: num(own), total: num(papers.length) }) : t(cited > 1 ? 'verdictN' : `verdict${cited}`, { n: num(cited) });
  const citing = read.filter((d) => count(d.results, 'retracted')).length, missing = docs.length - read.length;
  $('scope').textContent = [single ? t('scopeFile', { total: num(refs.length), name: docs[0].name }) : t('scopeDocs', { total: num(refs.length), files: num(read.length) }), !single && citing && plural('citing', citing), missing && t('unread', { n: num(missing) }), work.skipped && t('skipped', { n: num(work.skipped) })].filter(Boolean).join(' ');
  const flagged = read.filter((d) => (d.res && d.res.status !== 'none') || d.results.some((r) => r.status !== 'none'));
  // First papers with a notice of their own, by how serious it is; then by the number of retracted references.
  const rank = (d) => [d.res && d.res.status !== 'none' ? Retract.ORDER.indexOf(d.res.status) : 50, -count(d.results, 'retracted'), -count(d.results, 'concern', 'possible')];
  flagged.sort((a, b) => { const p = rank(a), q = rank(b); return p[0] - q[0] || p[1] - q[1] || p[2] - q[2]; });
  $('flagged').replaceChildren(...flagged.map(docItem));
  const bad = docs.filter((d) => d.error), clean = read.filter((d) => !flagged.includes(d));
  $('badBox').hidden = !bad.length;
  $('badTitle').textContent = plural('badFiles', bad.length);
  $('bad').replaceChildren(...bad.map((d) => el('li', {}, el('p', { className: 'ref' }, d.name), el('span', { className: 'dim' }, t(d.error)))));
  $('cleanBox').hidden = !clean.length;
  $('cleanTitle').textContent = plural('cleanDocs', clean.length);
  $('cleanNote').textContent = t('cleanNote', { n: num(count(refs, 'none') - refs.filter((r) => r.status === 'none' && r.checkedBy !== 'title').length) });
  $('clean').replaceChildren(...clean.map((d) => el('li', {}, el('p', { className: 'ref' }, d.paper?.title || d.name), el('span', { className: 'dim' }, [d.paper?.title && d.name, d.paper && !d.paper.doi && t('noDoi'), d.refs.length ? plural('refs', d.refs.length) : t('noList')].filter(Boolean).join('. ').replace(/\.?$/, '.')))));
}

function render() { // called at the start and after a change of language
  $('start').hidden = !!work;
  $('work').hidden = !work;
  $('clear').disabled = !work && !busy;
  $('status').textContent = message ? t(...message) : '';
  $('online').checked = recall('online', true);
  renderBusy();
  renderSource();
  if (!work) return;
  const trouble = [work.example && t('exampleNote'), work.busy && t('stillAsking'), work.failed.length && t('trouble', { names: work.failed.join(` ${t('and')} `) }), !work.example && !work.asked && t('notAsked'), work.stale && t('oldList', { date: day(list.date.slice(0, 10)) })].filter(Boolean);
  $('trouble').hidden = !trouble.length;
  $('trouble').textContent = trouble.join(' ');
  $('save').disabled = !!work.busy;
  $('badBox').hidden = true;
  if (work.docs) return renderDocs();
  const { refs, results } = work, total = refs.length, n = count(results, 'retracted'), extra = [['alsoConcern', count(results, 'concern')], ['alsoPossible', count(results, 'possible')], ['alsoOther', count(results, 'corrected', 'reinstated', 'misc', 'notice')]];
  $('verdict').textContent = t(n > 1 ? 'verdictN' : `verdict${n}`, { n: num(n) });
  $('scope').textContent = [work.from === 'loose' ? t('scopeLoose', { total: num(total) }) : total === 1 ? t('scopeOne') : work.name ? t('scopeFile', { total: num(total), name: work.name }) : t('scopePaste', { total: num(total) }), ...extra.filter(([, k]) => k).map(([key, k]) => t(key, { n: num(k) }))].join(' ');
  const pairs = refs.map((ref, i) => ({ ref, res: results[i] }));
  $('flagged').replaceChildren(...pairs.filter((p) => p.res.status !== 'none').sort(byRank).map((p) => flaggedItem(p.ref, p.res)));
  const clean = pairs.filter((p) => p.res.status === 'none');
  $('cleanBox').hidden = !clean.length;
  $('cleanTitle').textContent = t(clean.length === 1 ? 'clean1' : 'cleanN', { n: num(clean.length) });
  $('cleanNote').textContent = t('cleanNote', { n: num(clean.filter((p) => p.res.checkedBy === 'title').length) });
  $('clean').replaceChildren(...clean.map(({ ref, res }) => el('li', {}, refLine(ref, []), ...(res.checkedBy === 'title' ? [el('span', { className: 'dim' }, t('byTitle'))] : []))));
}

function save() {
  const row = (ref, res) => {
    const main = res.records.find((r) => r.nature === (res.maybe || res.status)) || res.records[0];
    return [ref.n || '', ref.text, t(res.status), main?.date || '', (main?.reasons || []).join('; '), main?.noticeDoi ? doiUrl(main.noticeDoi) : '', t(by[res.by] || by[res.checkedBy])];
  };
  const head = ['colNo', 'colRef', 'colStatus', 'colDate', 'colReason', 'colNotice', 'colBy'].map((k) => t(k));
  const rows = work.docs ? [[t('colFile'), t('colWhat'), ...head], ...work.docs.flatMap((d) => (d.error ? [[d.name, t('whatPaper'), '', '', t(d.error)]] : [
    ...(d.paper ? [[d.name, t('whatPaper'), ...row({ text: [d.paper.title, d.paper.doi && doiUrl(d.paper.doi)].filter(Boolean).join(' ') }, d.res)]] : []), ...d.refs.map((r, i) => [d.name, t('whatRef'), ...row(r, d.results[i])])]))]
    : [head, ...work.refs.map((ref, i) => row(ref, work.results[i]))];
  download(t('outFile'), Kit.toCsv(rows, lang));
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

// ---------- opening files and folders ----------
async function walkHandle(handle, path = handle.name) {
  if (handle.kind === 'file') return [{ path, file: await handle.getFile() }];
  const out = [];
  for await (const child of handle.values()) out.push(...await walkHandle(child, `${path}/${child.name}`));
  return out;
}
async function walkEntry(entry) {
  if (entry.isFile) return [{ path: entry.fullPath.slice(1), file: await new Promise((ok, no) => { entry.file(ok, no); }) }];
  const reader = entry.createReader(), out = [];
  for (;;) { // readEntries gives at most 100 at a time
    const part = await new Promise((ok, no) => { reader.readEntries(ok, no); });
    if (!part.length) return out;
    for (const e of part) out.push(...await walkEntry(e));
  }
}
let dropped = null; // what was dropped, when a folder is part of it
addEventListener('drop', (e) => { // before the one in the kit, which only knows files
  const items = [...(e.dataTransfer?.items || [])].filter((i) => i.kind === 'file'), entries = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((x) => x.isDirectory)) return;
  // On a page opened from disk Chrome refuses to list a dropped folder in the older way, so the newer way goes first.
  const handles = items.map((i) => i.getAsFileSystemHandle?.());
  dropped = Promise.all(handles).then((hs) => Promise.all(hs.map((h) => walkHandle(h)))).catch(() => Promise.all(entries.map(walkEntry))).then((x) => x.flat());
});
onFiles(async (picked) => {
  const drop = dropped;
  dropped = null;
  let files = picked.map((file) => ({ path: file.webkitRelativePath || file.name, file }));
  if (drop) { setBusy('busyRead'); try { files = await drop; } catch { message = ['noFolder']; setBusy(null); return render(); } }
  if (files.length === 1 && !drop && !files[0].file.webkitRelativePath && !await isPdf(files[0].file).catch(() => false)) return openFile(files[0].file);
  await runDocs(files);
});
$('folder').onchange = (e) => $('files').onchange(e);
start();
store('readonly', (s) => s.get('now')).then((kept) => { if (!list && kept?.records?.length) setList(kept.records, kept.date, kept.fetched); }).catch(() => {}); // so that the date shows at once
