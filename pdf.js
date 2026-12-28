'use strict';
// Reads what the check needs from a PDF: the first page, the reference list and the links in it. Uses pdf.js from Mozilla (vendor/pdfjs).
// In the finished program the two files of pdf.js sit compressed in #pack and are unpacked when the first PDF is opened.
const Pdf = (() => {
  const HEAD = /^\W*(?:\d{1,2}\.?\s+)?(?:literatuur(?:lijst|opgave|verwijzingen)?|bronnen(?:lijst)?|bronvermelding(?:en)?|referenties|referentielijst|bibliografie|(?:additional |cited |other )?references?(?: and (?:further )?(?:notes|reading))?(?: list)?|references?\s+cited|bibliography|works cited|literature(?: cited)?)\s*:?\s*$/i;
  const unspace = (t) => (/^(?:\S ){4,}\S$/.test(t.trim()) ? t.replace(/ /g, '') : t); // "R E F E R E N C E S"
  const isHead = (l) => l.text.length < 60 && HEAD.test(unspace(l.text));
  // "References" can also be the heading of a table column: a list has long lines with years, DOIs or numbers soon after it.
  const listLike = (next) => next.slice(0, 12).filter((l) => l.text.length > 25).length >= Math.min(next.length, 12) / 3 && next.slice(0, 15).some((l) => /(?:1[89]|20)\d\d|10\.\d{4}|https?:/.test(l.text));
  let lib = null;
  async function start() {
    const pack = JSON.parse(document.getElementById('pack').textContent);
    const code = async (name) => {
      const raw = Uint8Array.from(atob(pack[name]), (c) => c.charCodeAt(0));
      const bytes = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      return URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
    };
    const pdfjs = await import(await code('pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = await code('pdf.worker.min.mjs');
    return pdfjs;
  }

  // The lines of a page in the order of the PDF: { text, x, y, end, size, page, links }
  async function linesOf(page, n) {
    const { items } = await page.getTextContent(), lines = [];
    let line = null;
    for (const i of items) {
      if (i.str === undefined) continue;
      if (i.str) {
        const [, , c, d, x, y] = i.transform, size = Math.hypot(c, d) || i.height;
        // A jump to another height or back to the left is a new line, also when the PDF does not say so.
        if (line && line.text.trim() && i.str.trim() && (Math.abs(y - line.y) > Math.max(size, line.size) * 0.75 || x < line.end - 3 * size)) line = null;
        if (!line) lines.push(line = { text: '', x, y, end: x, size: 0, page: n, links: [] });
        else if (i.str.trim() && x - line.end > size * 0.18 && !/\s$/.test(line.text)) line.text += ' ';
        if (!line.text.trim() && i.str.trim()) { line.x = x; line.y = y; }
        line.text += i.str;
        if (i.str.trim()) { line.end = x + i.width; line.size = Math.max(line.size, size); }
      }
      if (i.hasEOL) line = null;
    }
    // Italics and small print can break one line into pieces.
    const out = [];
    for (const l of lines.filter((k) => k.text.trim())) {
      const b = out[out.length - 1];
      if (b && Math.abs(b.y - l.y) < 1.5 && l.x > b.end - 2 && l.x < b.end + 1.5 * l.size) { b.text = `${b.text.trimEnd()}${l.x > b.end + l.size * 0.18 ? ' ' : ''}${l.text}`; b.end = l.end; b.size = Math.max(b.size, l.size); } else out.push(l);
    }
    for (const a of await page.getAnnotations().catch(() => [])) {
      const url = a.unsafeUrl || a.url;
      if (a.subtype !== 'Link' || !url || !/^https?:/i.test(url)) continue;
      const [x1, y1, x2, y2] = a.rect, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      const near = out.filter((l) => cx >= l.x - 5 && cx <= l.end + 5).map((l) => [Math.abs(l.y + l.size * 0.3 - cy), l]).sort((p, q) => p[0] - q[0])[0];
      if (near && near[0] < near[1].size * 1.5) near[1].links.push(url);
    }
    page.cleanup();
    return out;
  }

  // -> { meta: { title, doi }, first: lines of page 1, list: lines after the last heading such as References (null if there is none), tail, pages }
  async function read(bytes) {
    lib ??= start();
    const pdfjs = await lib, task = pdfjs.getDocument({ data: bytes, verbosity: 0, isEvalSupported: false, enableXfa: false, useSystemFonts: false, useWorkerFetch: false });
    try {
      const doc = await task.promise;
      let first = await linesOf(await doc.getPage(1), 1), top = 1;
      // PubMed Central has many PDFs with a page of Elsevier about COVID-19 in front of the paper.
      if (doc.numPages > 1 && first.length < 30 && /Elsevier has created a COVID-19 resource/i.test(first.map((l) => l.text).join(' '))) first = await linesOf(await doc.getPage(top = 2), 2);
      const second = doc.numPages > top ? await linesOf(await doc.getPage(top + 1), top + 1) : [];
      const { info = {}, metadata } = await doc.getMetadata().catch(() => ({})), one = (k) => { const v = metadata?.get(k); return Array.isArray(v) ? v.join(' ') : v || ''; };
      const meta = { title: String(one('dc:title') || info.Title || ''), doi: [one('prism:doi'), one('dc:identifier'), one('pdfx:doi'), info.doi, info.Subject, info.Title].filter((s) => typeof s === 'string').join(' ') };
      let list = null, after = [];
      // From the back, because the list is near the end; a long report is not read as a whole.
      for (let n = doc.numPages; n >= 1 && !list; n--) {
        const lines = n === top ? first : n === top + 1 ? second : await linesOf(await doc.getPage(n), n), at = lines.findLastIndex((l, i) => isHead(l) && listLike([...lines.slice(i + 1), ...after]));
        if (at >= 0) list = [...lines.slice(at + 1), ...after]; else after = [...lines, ...after];
      }
      list ??= unheaded(after);
      return { meta, first, second, list, pages: doc.numPages, text: first.length + after.length > 0 };
    } catch (e) { throw Object.assign(new Error(e.message), { code: e.name === 'PasswordException' ? 'pdfLocked' : 'pdfBad' }); } finally { task.destroy(); }
  }
  // Some journals print a numbered list without a heading: at least 8 lines that count up from [1] or 1.
  const NUM = /^\s*[\[(]?(\d{1,3})(?:[\])]\.?\s*|\.\s+|\s+(?=[\p{Lu}"“]))/u;
  function unheaded(lines) {
    for (let i = lines.length - 1; i >= 0; i--) if (/^\s*(?:\[1\]|1\.\s)/.test(lines[i].text)) { const m = counting(lines.slice(i)); if (m.size >= 8) return lines.slice(i); }
    return null;
  }
  // Lines that start a reference, by the number in front of them. Columns can be out of order, a few numbers can be missing.
  function counting(lines) {
    const marks = new Map();
    let last = 0;
    lines.forEach((l, i) => {
      const n = +(l.text.match(NUM)?.[1] || 0);
      if (!n || n <= last || n > last + (marks.size > 3 ? 3 : 1)) return;
      if (n > last + 1 && lines.slice(i + 1, i + 40).some((k) => +(k.text.match(NUM)?.[1] || 0) === last + 1)) return;
      marks.set(i, n); last = n;
    });
    return marks;
  }

  // The lines after the heading -> references for Retract.check
  function refs(list, others = []) { // others: lines of pages 1 and 2, to recognise a running header that is in the list only once
    if (!list?.length) return [];
    // Running headers and footers: the same text, apart from numbers, at the same height on more than one page; and page numbers.
    const seen = new Map(), key = (l) => `${Math.round(l.y / 4)} ${l.text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()}`;
    for (const l of [...list, ...others]) { const k = key(l); if (!seen.has(k)) seen.set(k, new Set()); seen.get(k).add(l.page); }
    const ends = new Map();
    for (const l of list) { const e = ends.get(l.page) || [l.y, l.y]; ends.set(l.page, [Math.min(e[0], l.y), Math.max(e[1], l.y)]); }
    const edge = (l) => l.y < ends.get(l.page)[0] + 30 || l.y > ends.get(l.page)[1] - 30;
    const lines = list.filter((l) => !(edge(l) && (seen.get(key(l)).size > 1 || (l.text.length > 8 && others.some((o) => o.page !== l.page && o.text.includes(l.text.trim()))) || /^\W*(?:page\s*)?\d{1,5}(?:\s*(?:of|\/)\s*\d+)?\W*$/i.test(l.text))));
    let starts = counting(lines);
    const numbered = starts.size >= 3 && [...starts.keys()][0] <= 3;
    if (!numbered) starts = hanging(lines) || spaced(lines);
    if (!starts) return Refs.fromText(lines.map((l) => l.text).join('\n')).map((r) => ({ ...r, links: [] }));
    const out = [];
    let over = false; // past the end of the list, or at a note in between
    lines.forEach((l, i) => {
      if (starts.has(i)) { over = false; out.push({ n: numbered ? starts.get(i) : out.length + 1, text: numbered ? l.text.replace(NUM, '') : l.text, links: [...l.links] }); }
      else if (AFTER.test(l.text)) over = true;
      else if (out.length && !over) { const r = out[out.length - 1]; if (r.text.length < 1500) { r.text = join(r.text, l.text); r.links.push(...l.links); } }
    });
    return out.map((r) => ({ ...r, text: r.text.replace(/\s+/g, ' ').trim() })).filter((r) => r.text.length > 12 && (numbered || (DATED.test(r.text) && !AFTER.test(r.text))));
  }
  // What can follow a list without numbers: biographies, a summary in another language, notes of the publisher.
  const DATED = /(?<!\d)(?:1[5-9]|20)\d\d(?!\d)|10\.\d{4}|https?:|www\.|\b[nz]\.\s?d\.|in press|in druk|forthcoming/i;
  const AFTER = /^\W*(?:conflicts? of interest|disclaimer|publisher.s note|copyright|©|received:?\s|citation:|cite this|how to cite|supplementary|supporting information|electronic supplementary|open access|this article|author (?:biograph|contribution)|acknowledge?ments?|funding)/i;
  const join = (a, b) => { a = a.trimEnd(); b = b.trimStart(); return /(?:https?:\/\/\S*[/.\-_=]|10\.\d{4,9}\/\S*[/.\-_(]|10\.\d{4,9}\/?)$/i.test(a) || (/10\.\d{4,9}\/\S+$/.test(a) && /^[\da-z][\w.\-()/]*\d[\w.\-()/]*\.?$/.test(b)) ? a + b : /\p{Ll}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a.slice(0, -1) + b : `${a} ${b}`; };

  // Columns: lines of one page whose left edges lie close together.
  function columns(lines) {
    const cols = [];
    let col = null;
    lines.forEach((l, i) => {
      if (!col || col.page !== l.page || Math.abs(l.x - col.x) > 60 || l.y > col.y + 40) cols.push(col = { page: l.page, x: l.x, y: l.y, at: [] });
      col.at.push(i); col.y = l.y; col.x = Math.min(col.x, l.x);
    });
    return cols;
  }
  // References whose first line sticks out to the left, or starts a little to the right.
  function hanging(lines) {
    const cols = columns(lines), left = [], right = [];
    for (const c of cols) for (const i of c.at) (lines[i].x < c.x + 2.5 ? left : right).push(i);
    if (Math.min(left.length, right.length) < lines.length * 0.12) return null;
    // A reference starts with a capital or a digit, after a line that ends a sentence, a page number or a DOI.
    const fits = (set) => set.filter((i) => /^\W*[\p{Lu}\d]|^(?:van|von|de|den|der|la|le|du|di|da|del)\s/u.test(lines[i].text) && (!i || /[.\d)\]]\s*$/.test(lines[i - 1].text))).length / set.length;
    const [set, share] = fits(left) >= fits(right) ? [left, fits(left)] : [right, fits(right)];
    return set.length > 2 && share > 0.6 ? new Map(set.sort((p, q) => p - q).map((i) => [i, 0])) : null;
  }
  // References with white space between them, or that start after a line that is not full.
  function spaced(lines) {
    const starts = new Map([[0, 0]]), cols = columns(lines), gaps = cols.flatMap((c) => c.at.slice(1).map((i, k) => lines[c.at[k]].y - lines[i].y)).filter((g) => g > 0).sort((a, b) => a - b), usual = gaps[Math.floor(gaps.length * 0.25)];
    for (const c of cols) {
      const edge = Math.max(...c.at.map((i) => lines[i].end));
      for (const i of c.at) {
        const above = lines[i - 1], same = i !== c.at[0];
        if (!above || !/^\W*[\p{Lu}\d]/u.test(lines[i].text) || !/[.\d)\]]\s*$/.test(above.text)) continue;
        if (same ? above.y - lines[i].y > usual * 1.25 || above.end < edge - (edge - c.x) * 0.12 : /^\W*\p{Lu}/u.test(lines[i].text)) starts.set(i, 0);
      }
    }
    return starts.size > Math.max(2, lines.length / 12) ? starts : null;
  }

  // The paper itself: its DOI and its title.
  const findDoi = (s) => Retract.cleanDoi(s.replace(/(10\.\d{4,9}\/)\s+/g, '$1'));
  const badTitle = (s) => !s || s.trim().split(/\s+/).length < 3 || /\d\.\.\d|\.(docx?|indd|pdf|tex|qxd)\b|^microsoft|^untitled/i.test(s);
  function paper({ meta, first, second = [] }) {
    // A short paper has its reference list on page 1 too; what is cited there is not about the paper itself.
    const head = first.findIndex(isHead), tops = first.map((l) => l.y), high = Math.max(...tops) - 30, low = Math.min(...tops) + 30;
    const text = (head < 5 ? first : first.filter((l, i) => i < head || l.y > high || l.y < low)).map((l) => l.text).join('\n');
    let big = '';
    const sizes = [...new Set(first.filter((l) => (l.text.match(/\p{L}/gu) || []).length > 2).map((l) => Math.round(l.size * 2)))].sort((a, b) => b - a);
    for (const s of sizes) { // the title is the largest text of more than three words
      const i = first.findIndex((l) => Math.round(l.size * 2) === s && /\p{L}/u.test(l.text));
      let j = i;
      while (first[j + 1] && Math.abs(first[j + 1].size / (s / 2) - 1) < 0.08) j++;
      const run = first.slice(i, j + 1).map((l) => l.text.trim()).reduce(join).replace(/\s+/g, ' ').trim();
      if (run.split(' ').length > 3 && run.length < 400) { big = run; break; }
    }
    // A DOI that was broken off at the end of a line is complete in the link behind it.
    const linked = first.flatMap((l) => l.links).map((l) => Retract.doiForms(findDoi(l)).pop()).filter(Boolean), whole = (d) => (d && !linked.includes(d) && linked.find((k) => k.startsWith(d) && /[\da-z]/.test(k[d.length]))) || d;
    // Without a DOI on page 1: the header or footer of the next page. A DOI in its text can be of another paper.
    const heights = second.map((l) => l.y), margin = second.filter((l) => l.y > Math.max(...heights) - 30 || l.y < Math.min(...heights) + 30).map((l) => l.text).join('\n');
    // Dove Medical Press leaves the DOI off page 1, but its file title holds the parts: JPR_A_416142 is 10.2147/jpr.s416142.
    const dove = meta.title.replace(/^\s*([A-Z]{2,8})_A_(\d{4,7})\b.*$|^.*$/s, (_, j, n) => (j ? `10.2147/${j.toLowerCase()}.s${n}` : ''));
    const given = meta.title.replace(/<[^>]+>/g, '').replace(/&#x0*([0-9a-f]{1,5});/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\s+/g, ' ').trim();
    return { title: badTitle(given) ? big : given, big, doi: whole(findDoi(meta.doi) || findDoi(text)) || dove || findDoi(margin), text };
  }
  // What to check for one PDF: { paper: { title, doi, ref }, refs } or { error }
  function doc(data) {
    if (!data.text) return { error: 'pdfScan', refs: [] };
    const { title, big, doi, text } = paper(data), mine = (d) => doi && Retract.doiForms(d).includes(doi);
    // Other DOIs on page 1 are of papers it cites; the title and the names are what counts there.
    const rest = text.replace(/10\.\d{4,9}\s?\/\s?\S+/g, ' ');
    const says = /^\W*(?:retracted|withdrawn)\b(?=\s*:|\s+article|\s+paper|\W*$)/i.test(big) || /^\W*(?:retracted|withdrawn)(?:\s+(?:article|paper))?\W*$/im.test(text) || /^\W*retracted(?:\s+article)?\s*:/i.test(title);
    // A paper does not cite itself: its own DOI there comes from a line such as "Cite this article".
    const list = refs(data.list, [...data.first, ...data.second]).map((r) => ({ ...r, text: Retract.doisIn(r.text).reduceRight((t, f) => (mine(f.doi) ? t.slice(0, f.at) + t.slice(f.end) : t), r.text), links: r.links.filter((l) => !Retract.doisIn(l).some((f) => mine(f.doi))) }));
    return { paper: { title, doi, ref: { text: `${title}\n${rest}`, ...(doi && { doi }), says } }, refs: list, listed: !!data.list };
  }
  return { read, refs, paper, doc, use: (pdfjs) => { lib = Promise.resolve(pdfjs); } };
})();
if (typeof module !== 'undefined') module.exports = Pdf;
globalThis.Pdf = Pdf;
