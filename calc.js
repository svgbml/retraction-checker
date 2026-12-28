'use strict';
// Reads the Retraction Watch list and looks up references in it. No screen, no internet.
const Retract = (() => {
  // ---------- the list ----------
  const COLUMNS = ['Record ID', 'Title', 'Journal', 'Author', 'URLS', 'RetractionDate', 'RetractionDOI', 'RetractionPubMedID', 'OriginalPaperDate', 'OriginalPaperDOI', 'OriginalPaperPubMedID', 'RetractionNature', 'Reason'];
  const NATURE = { retraction: 'retracted', 'expression of concern': 'concern', correction: 'corrected', reinstatement: 'reinstated' };

  // Comma separated text that arrives in pieces: 69 MB is too much to hold twice.
  function csvReader(onRow) {
    let row = [], cell = '', quoted = false, wasQuote = false, first = true;
    const endCell = () => { row.push(cell); cell = ''; };
    const endRow = () => { endCell(); if (row.length > 1 || row[0]) onRow(row); row = []; };
    return {
      push(s) {
        if (first && s) { s = s.replace(/^\uFEFF/, ''); first = false; }
        let i = 0;
        while (i < s.length) {
          const c = s[i];
          if (quoted) {
            if (wasQuote) { // the character after a quote decides what the quote meant
              wasQuote = false;
              if (c === '"') { cell += '"'; i++; } else quoted = false;
              continue;
            }
            const end = s.indexOf('"', i);
            if (end < 0) { cell += s.slice(i); break; }
            cell += s.slice(i, end);
            wasQuote = true;
            i = end + 1;
          } else if (c === '"' && cell === '') { quoted = true; i++; }
          else if (c === ',') { endCell(); i++; }
          else if (c === '\n') { if (cell.endsWith('\r')) cell = cell.slice(0, -1); endRow(); i++; }
          else {
            let j = i + 1;
            while (j < s.length && s[j] !== ',' && s[j] !== '\n') j++;
            cell += s.slice(i, j);
            i = j;
          }
        }
      },
      end() { quoted = wasQuote = false; if (cell || row.length) endRow(); },
    };
  }

  const isoDate = (s) => { const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : ''; };
  const pmidOf = (s) => (/^[1-9]\d*$/.test(s.trim()) ? s.trim() : '');

  // push(text) and end() like csvReader; end() returns the records and throws when this is not the list.
  function listReader() {
    const records = [];
    let at = null;
    const reader = csvReader((row) => {
      if (!at) {
        at = COLUMNS.map((c) => row.indexOf(c));
        if (at.includes(-1)) throw Object.assign(new Error('not the Retraction Watch list'), { code: 'badList' });
        return;
      }
      const [id, title, journal, authors, urls, date, noticeDoi, noticePmid, paperDate, doi, pmid, nature, reason] = at.map((i) => (row[i] ?? '').trim());
      records.push({
        id, title, journal, authors: authors.split(';').map((a) => a.trim()).filter(Boolean),
        urls: urls.split(';').filter((u) => /^https?:\/\//.test(u)), date: isoDate(date), noticeDoi: cleanDoi(noticeDoi), noticePmid: pmidOf(noticePmid),
        year: +isoDate(paperDate).slice(0, 4) || null, doi: cleanDoi(doi), pmid: pmidOf(pmid),
        nature: NATURE[nature.toLowerCase()] || 'misc', reasons: reason.split(';').map((r) => r.replace(/^\+/, '').trim()).filter(Boolean),
      });
    });
    return {
      push: reader.push,
      end() {
        reader.end();
        if (!records.length) throw Object.assign(new Error('empty list'), { code: 'badList' });
        return records;
      },
    };
  }

  // ---------- text ----------
  const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', ο: 'omicron', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega' };
  const plain = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[α-ω]/g, (c) => GREEK[c] ?? c).replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ı/g, 'i').replace(/&/g, 'and');
  const letters = (s) => plain(s).replace(/[^\p{L}\p{N}]+/gu, '');
  // The same letters, with the place of each one in the original text.
  function lettersAt(text) {
    let s = '';
    const from = [], starts = [];
    let word = false;
    for (let i = 0; i < text.length;) {
      const ch = String.fromCodePoint(text.codePointAt(i)), l = letters(ch);
      if (l) { if (!word) starts.push(s.length); word = true; for (let k = 0; k < l.length; k++) from.push(i); s += l; } else if (!/\p{M}/u.test(ch)) word = false;
      i += ch.length;
    }
    return { s, from, starts };
  }

  // Lower case, without address, version or closing punctuation around it.
  function cleanDoi(s) {
    s = String(s || '').trim();
    if (/%2f|%28|%3c/i.test(s)) { try { s = decodeURIComponent(s); } catch { /* keep it as it was */ } }
    const m = s.match(/10\.\d{4,9}\/[^\s"<>{}|\\^`]+/);
    if (!m) return '';
    let d = m[0].toLowerCase().replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/[‐‑‒–]/g, '-');
    d = d.replace(/^(10\.\d{4,9}\/.{4,}?)\.?\1$/, '$1'); // the text and the address behind it, stuck together
    for (let before = ''; before !== d;) {
      before = d;
      d = d.replace(/[.,;:'’”*]+$/, '');
      if (/\)$/.test(d) && d.split(')').length > d.split('(').length) d = d.slice(0, -1);
      if (/\]$/.test(d) && d.split(']').length > d.split('[').length) d = d.slice(0, -1);
    }
    return d;
  }
  const doisIn = (text) => {
    const out = [], seen = new Set();
    for (const m of text.matchAll(/10\.\d{4,9}(?:\/|%2f)[^\s"<>{}|\\^`]+/gi)) {
      const doi = cleanDoi(m[0]);
      if (doi && !seen.has(doi)) { seen.add(doi); out.push({ doi, at: m.index, end: m.index + Math.min(m[0].length, doi.length) }); }
    }
    return out;
  };
  // A web address can hold more than the DOI itself.
  const doiForms = (d) => {
    const cut = d.replace(/[?#&].*$/, '').replace(/\/(?:full|abstract|pdf|epdf|fulltext|html|meta|summary)(?:\/.*)?$/, '').replace(/\.(?:full|abstract)?(?:\.?pdf|\.full|\.abstract)$/, '');
    return [...new Set([d, cut, cut.replace(/v\d+$/, '')])];
  };

  // ---------- index ----------
  const KEY = 14;
  function index(records) {
    const add = (map, key, r) => { if (key) { const a = map.get(key); if (a) a.push(r); else map.set(key, [r]); } };
    const doi = new Map(), pmid = new Map(), notice = new Map(), title = new Map();
    for (const r of records) {
      add(doi, r.doi, r);
      add(pmid, r.pmid, r);
      if (r.noticeDoi !== r.doi) add(notice, r.noticeDoi, r);
      const t = letters(r.title.replace(/^\s*(?:retracted(?: article)?|withdrawn(?: article)?)\s*:\s*/i, ''));
      r.words = r.title.split(/\s+/).length;
      if (t.length >= KEY && r.words > 2) { r.letters = t; add(title, t.slice(0, KEY), r); }
    }
    return { size: records.length, doi, pmid, notice, title };
  }

  // Small typing differences only; numbers must be the same (miR-21 is not miR-22).
  function almost(a, b) {
    const max = Math.min(4, Math.floor(a.length * 0.04));
    if (!max || Math.abs(a.length - b.length) > max) return false;
    if (a.replace(/\D+/g, ' ') !== b.replace(/\D+/g, ' ')) return false;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      let low = i;
      for (let j = 1; j <= b.length; j++) { next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); if (next[j] < low) low = next[j]; }
      if (low > max) return false;
      row = next;
    }
    return row[b.length] <= max;
  }

  // Titles from the list that occur in the text of a reference.
  function titlesIn(text, idx) {
    const { s, from, starts } = lettersAt(text), hits = [];
    for (const p of starts) {
      for (const r of idx.title.get(s.slice(p, p + KEY)) || []) {
        const n = r.letters.length;
        let size = s.startsWith(r.letters, p) ? n : 0;
        const exact = !!size;
        for (const d of exact ? [] : [0, 1, -1, 2, -2]) if (!size && p + n + d <= s.length && almost(s.slice(p, p + n + d), r.letters)) size = n + d;
        if (!size) continue;
        const start = from[p], end = from[p + size - 1] + 1, after = text.slice(end).match(/^[\s"'”’*_]*(.?)/su)[1];
        hits.push({ r, start, end, exact, whole: !after || /[.,;?!()[\]–—|/]/.test(after) });
      }
    }
    return hits;
  }

  const wordsOf = (s) => new Set(plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  function authorFits(r, words) {
    return r.authors.slice(0, 3).some((a) => { const w = plain(a).split(/[^\p{L}]+/u).filter(Boolean); return w.some((x, i) => (x.length > 2 || i === w.length - 1) && x.length > 1 && words.has(x)); });
  }
  const yearsIn = (s) => [...s.matchAll(/(?<!\d)(?:19|20)\d\d(?!\d)/g)].map((m) => +m[0]);

  // ---------- one reference ----------
  // The latest word counts: a paper can be corrected, then retracted, then reinstated.
  function statusOf(records) {
    const last = (nature) => records.filter((r) => r.nature === nature).map((r) => r.date).sort().pop();
    const retracted = last('retracted'), back = last('reinstated');
    if (retracted !== undefined && !(back !== undefined && back >= retracted)) return 'retracted';
    if (back !== undefined) return 'reinstated';
    return ['concern', 'corrected'].find((n) => last(n) !== undefined) || 'misc';
  }
  const newestFirst = (rs) => [...new Set(rs)].sort((a, b) => b.date.localeCompare(a.date));

  // ref: { text, links?, doi?, pmid?, says? }  ->  { status, by, records, marks, checkedBy }
  // status: retracted, concern, corrected, reinstated, misc, notice (the reference is the notice itself), possible, none
  // by: doi, pmid or title. checkedBy: what a reference without a match could be looked up by.
  function check(ref, idx) {
    const found = doisIn(ref.text), dois = [...new Set([...(ref.doi ? [cleanDoi(ref.doi)] : []), ...found.map((f) => f.doi), ...(ref.links || []).flatMap((l) => doisIn(l).map((f) => f.doi))])].filter(Boolean);
    const pm = ref.text.match(/\bPMID\s*:?\s*(\d{4,9})|pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,9})|ncbi\.nlm\.nih\.gov\/pubmed\/(\d{4,9})/i), pmid = ref.pmid || pm?.[1] || pm?.[2] || pm?.[3] || '';
    const checkedBy = dois.length ? 'doi' : pmid ? 'pmid' : 'title';
    const says = ref.says ?? /(?:^|[\s.([])(?:retracted(?: article)?|withdrawn|ingetrokken)\s*[:)\]]|\[retracted\b/i.test(ref.text);
    const result = (status, by, records, marks, extra) => ({ status, by, records: newestFirst(records), marks, checkedBy, says, dois, pmid, ...extra });
    const markDoi = (d) => found.filter((f) => f.doi === d).map((f) => [f.at, f.end]);

    for (const d of dois) for (const form of doiForms(d)) {
      const rs = idx.doi.get(form);
      if (rs) return result(statusOf(rs), 'doi', rs, markDoi(d));
    }
    if (pmid && idx.pmid.has(pmid)) { const rs = idx.pmid.get(pmid); return result(statusOf(rs), 'pmid', rs, []); }

    // A title inside a longer one ("Comment on ...", "Retraction notice to ...") is weaker than a title of its own.
    const words = (h) => wordsOf(ref.text.slice(0, h.start) + ' ' + ref.text.slice(h.end)), years = yearsIn(ref.text);
    const hits = titlesIn(ref.text, idx).map((h) => {
      const author = authorFits(h.r, words(h)), year = !!h.r.year && years.some((y) => Math.abs(y - h.r.year) <= 1);
      const otherDoi = dois.length > 0 && !!h.r.doi, prefix = /(?:\bon|\bto|\bof|\bre|\bvan|\bop|\bnotice|\bcorrection|\berratum|\bretraction|\bcorrigendum|\bcomment|\breply)\s*:?\s*["“'‘]?\s*$/i.test(ref.text.slice(0, h.start));
      return { ...h, author, year, otherDoi, sure: h.exact && h.whole && author && year && !otherDoi && !prefix, score: h.end - h.start + (author ? 1000 : 0) + (year ? 500 : 0) + (h.exact ? 100 : 0) };
    }).filter((h) => (h.r.words > 4 && h.r.letters.length >= 25) ? h.author || h.year || !years.length : h.author && h.year && h.exact && h.whole)
      .sort((a, b) => b.score - a.score);
    if (hits.length) {
      const top = hits[0], same = (r) => (top.r.doi ? r.doi === top.r.doi : r.letters === top.r.letters && !r.doi);
      const rs = [...hits.map((h) => h.r).filter(same), ...(idx.doi.get(top.r.doi) || [])], marks = [[top.start, top.end]];
      if (top.sure) return result(statusOf(rs), 'title', rs, marks);
      const noticed = dois.flatMap((d) => doiForms(d)).find((d) => idx.notice.has(d));
      if (!noticed) return result('possible', 'title', rs, marks, { maybe: statusOf(rs), why: top.otherDoi ? 'otherDoi' : 'loose' });
    }
    for (const d of dois) for (const form of doiForms(d)) if (idx.notice.has(form)) return result('notice', 'doi', idx.notice.get(form), markDoi(d));
    if (says) return result('possible', 'text', [], [], { why: 'says' });
    return result('none', null, [], []);
  }

  // Adds what Crossref and PubMed answered to a result from the list. extra: records with a source.
  function merge(res, extra) {
    if (!extra.length || res.status === 'notice') return res; // publishers also put "Retracted:" above the notice, and that is not the paper
    const known = ['possible', 'none'].includes(res.status) ? [] : res.records;
    const records = newestFirst([...known, ...extra.filter((e, i) => !known.some((k) => k.nature === e.nature) && extra.findIndex((x) => x.nature === e.nature) === i)]);
    return { ...res, status: statusOf(records), by: known.length ? res.by : extra[0].by, records, why: undefined, marks: known.length ? res.marks : [] };
  }
  const ORDER = ['retracted', 'concern', 'possible', 'corrected', 'reinstated', 'misc', 'notice', 'none'];
  return { csvReader, listReader, index, check, statusOf, merge, cleanDoi, doisIn, doiForms, letters, ORDER };
})();
if (typeof module !== 'undefined') module.exports = Retract;
globalThis.Retract = Retract;
