'use strict';
// Gets the separate references out of a Word file, a BibTeX, RIS or PubMed export, or pasted text.
// Every reference: { text, n?, doi?, pmid?, links? }
const Refs = (() => {
  const Y = /(?<!\d)(?:1[5-9]|20)\d\d[a-z]?(?![\d\p{L}])|\b[zn]\.\s?d\.|in druk|in press/u;
  const DOI = /10\.\d{4,9}(?:\/|%2f)\S/i;
  const HEAD = /^(?:(?:hoofdstuk|chapter)?\s*[\d.]+\s*)?(?:literatuur(?:lijst|opgave|verwijzingen)?|bronnen(?:lijst)?|bronvermelding(?:en)?|referenties?|referentielijst|bibliografie|geraadpleegde (?:bronnen|literatuur)|references?|reference list|bibliography|works cited|literature(?: cited)?)\s*:?\s*$/i;
  const APPENDIX = /^(?:[\d.]+\s*)?(?:bijlagen?|appendix|appendices)\b.{0,100}$/i;
  const OWN = /^\[?(\d{1,3})(?:\]|[.)](?=\s)|\t)\s*/;
  const WEB = /^(?:https?:|www\.|doi|geraadpleegd|retrieved|available|beschikbaar)/i;
  const tidy = (s) => s.replace(/\s+/g, ' ').trim();

  function numbered(refs) { return refs.map((r, i) => ({ ...r, n: r.n ?? i + 1 })); }

  // ---------- Word ----------
  function findList(blocks) { // the same rules as in svgbml/report-checker
    const body = blocks.map((b, i) => ({ b, i })).filter(({ b }) => !b.note && b.kind !== 'toc');
    const heads = body.filter(({ b }) => b.table === undefined && HEAD.test(b.text.trim()));
    const head = heads.filter(({ b }) => b.kind === 'heading').pop() || heads.pop();
    const bibl = body.filter(({ b }) => b.kind === 'bibl' && b.text.trim());
    if (!head) return bibl.length ? { from: bibl[0].i, to: bibl[bibl.length - 1].i + 1 } : null;
    let to = blocks.length;
    for (let i = head.i + 1; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.note || (b.kind === 'heading' && !(head.b.kind === 'heading' && b.level > head.b.level)) || (APPENDIX.test(b.text.trim()) && !Y.test(b.text))) { to = i; break; }
    }
    return { from: head.i + 1, to };
  }
  // -> { refs, from: 'list' | 'loose' }. Without a list: every paragraph and note that holds a DOI, and every note with a year.
  function fromWord(blocks) {
    const list = findList(blocks), out = [];
    const entry = (b) => { const text = tidy(b.text), own = text.match(OWN); return { text: own ? text.slice(own[0].length) : text, ...(own && { n: +own[1] }), ...(b.links?.length && { links: [...b.links] }) }; };
    if (list) for (let i = list.from; i < list.to; i++) {
      const b = blocks[i], text = tidy(b.text), last = out[out.length - 1];
      if (!text || b.kind === 'heading' || b.kind === 'toc') continue;
      const dated = Y.test(text);
      if (last && WEB.test(text) && !b.numbered) { last.text += ' ' + text; if (b.links) last.links = [...(last.links || []), ...b.links]; continue; }
      if (!dated && !OWN.test(b.text.trim()) && !b.numbered && !DOI.test(text) && text.length < 40) continue; // "Websites"
      out.push(entry(b));
    }
    const main = out.length > 0;
    blocks.forEach((b, i) => {
      if (main && i >= list.from && i < list.to) return;
      if (b.kind === 'toc' || b.kind === 'heading') return;
      const hasDoi = DOI.test(b.text) || b.links?.some((l) => DOI.test(l));
      if (b.note ? hasDoi || (Y.test(b.text) && b.text.trim().length > 40) : !main && hasDoi) out.push({ ...entry(b), n: null });
    });
    return { refs: main ? out.map((r, i) => ({ ...r, n: r.n === null ? null : r.n ?? i + 1 })) : numbered(out.map(({ n, ...r }) => r)), from: main ? 'list' : 'loose' };
  }

  // ---------- pasted text ----------
  const START = /^\s*(?:[-•*]\s*)?(?:(?:van|von|de|den|der|het|ter|ten|la|le|du|di|da|del|al|el)\s+)*\p{Lu}[\p{L}'’\-]+(?:\s\p{Lu}[\p{L}'’\-]+)?,?\s+(?:\p{Lu}{1,3}\b|\p{Lu}\.)/u;
  function fromText(text) {
    text = text.replace(/\r\n?/g, '\n').replace(/\u00ad/g, '');
    let lines = text.split('\n').map((l) => l.trim());
    const at = lines.findLastIndex((l) => HEAD.test(l));
    if (at >= 0 && lines.slice(at + 1).some(Boolean)) lines = lines.slice(at + 1);
    const full = lines.filter(Boolean), groups = [];
    // Joins lines that a PDF broke off; a line that ends inside an address goes on without a space.
    const join = (a, b) => (/(?:https?:\/\/\S*[/.\-_]|10\.\d{4,9}\/\S*[/.\-_(]|10\.\d{4,9}\/?)$/i.test(a) && !START.test(b) ? a + b : /\p{Ll}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a + b : `${a} ${b}`);
    const group = (isStart) => { full.forEach((l, k) => { if (!groups.length || isStart(l, k)) groups.push(l); else groups[groups.length - 1] = join(groups[groups.length - 1], l); }); };
    // Numbers count as reference numbers only if they go up one by one.
    let next = null;
    const marks = new Set();
    full.forEach((l, i) => { const n = l.match(OWN)?.[1]; if (n && (next === null || +n === next)) { marks.add(i); next = +n + 1; } });
    const parts = lines.join('\n').trim().split(/\n{2,}/);
    const dated = full.filter((l) => Y.test(l) || DOI.test(l)).length;
    if (marks.size > 1 && marks.has(0)) group((l, k) => marks.has(k));
    else if (parts.length > 1 && parts.length >= full.length / 6) {
      for (const part of parts) { const ls = part.split('\n'); if (ls.length > 1 && ls.every((l) => START.test(l) && Y.test(l))) groups.push(...ls); else groups.push(ls.reduce(join)); }
    } else if (dated >= full.length * 0.7) group((l) => (Y.test(l) || DOI.test(l)) && !WEB.test(l) || /^10\.\d{4}/.test(l) || /^https?:\S+$/.test(l) && dated === full.length);
    else group((l) => START.test(l));
    return numbered(groups.map(tidy).filter((g) => g.length > 6).map((g) => { const own = g.match(OWN); return own && marks.size > 1 ? { text: g.slice(own[0].length), n: +own[1] } : { text: g }; }));
  }

  // ---------- exports of reference managers ----------
  const compose = ({ authors = [], year, title, journal, doi, pmid }) => {
    const who = authors.length > 6 ? authors.slice(0, 6).join('; ') + ' et al.' : authors.join('; ');
    const stop = (s) => (/[.?!]$/.test(s) ? s : s + '.');
    return { text: tidy([who && (year ? who : stop(who)), year && `(${year}).`, title && stop(title), journal && stop(journal), doi && `https://doi.org/${doi}`, pmid && `PMID: ${pmid}`].filter(Boolean).join(' ')), ...(doi && { doi }), ...(pmid && { pmid }) };
  };

  const ACCENT = { '`': '\u0300', "'": '\u0301', '^': '\u0302', '~': '\u0303', '"': '\u0308', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b', c: '\u0327', k: '\u0328', r: '\u030a' };
  const LATEX = { ss: 'ß', o: 'ø', O: 'Ø', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'i', j: 'j' };
  const latex = (s) => s
    .replace(/\\(["'`^~=.])\s*\{?\\?([a-zA-Z])\}?/g, (_, a, c) => (c + ACCENT[a]).normalize('NFC'))
    .replace(/\\([uvHckr])(?:\s+|\s*\{)([a-zA-Z])\}?/g, (_, a, c) => (c + ACCENT[a]).normalize('NFC'))
    .replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)(?![a-zA-Z])\s*/g, (_, c) => LATEX[c])
    .replace(/\\(alpha|beta|gamma|delta|epsilon|kappa|lambda|mu|omega|sigma|tau|zeta|theta|phi|psi|chi|rho|eta|pi)(?![a-zA-Z])/g, '$1')
    .replace(/\\(?:text\w+|emph|mathrm|mathit|rm|it|bf|em|sub|sup)(?![a-zA-Z])\s*/g, '').replace(/\\([&%$#_{}])/g, '$1').replace(/---?/g, '–').replace(/~/g, ' ').replace(/[{}$]/g, '').replace(/\\/g, '');

  function fromBib(src) {
    const out = [];
    let i = 0;
    const value = () => { // {...}, "..." or a bare word, joined with #
      let s = '';
      for (;;) {
        while (/\s/.test(src[i] || '')) i++;
        if (src[i] === '{' || src[i] === '"') {
          const close = src[i] === '{' ? '}' : '"', from = ++i;
          let depth = 0;
          for (; i < src.length; i++) {
            const c = src[i];
            if (c === '\\') { i++; continue; }
            if (c === close && depth === 0) break;
            if (c === '{') depth++; else if (c === '}') depth--;
          }
          s += src.slice(from, i++);
        } else { const m = /^[^\s,#}]+/.exec(src.slice(i, i + 200)); s += m ? m[0] : ''; i += m ? m[0].length : 0; }
        while (/\s/.test(src[i] || '')) i++;
        if (src[i] !== '#') return s;
        i++;
      }
    };
    for (;;) {
      const re = /@(\w+)\s*[{(]\s*/g;
      re.lastIndex = i;
      const m = re.exec(src);
      if (!m) break;
      i = re.lastIndex;
      if (/^(?:comment|preamble|string)$/i.test(m[1])) continue;
      const key = /^[^,}\s]*/.exec(src.slice(i, i + 300))[0], f = {};
      i += key.length;
      while (i < src.length) {
        while (/[\s,]/.test(src[i] || '')) i++;
        const name = /^([\w:+-]+)\s*=\s*/.exec(src.slice(i, i + 200));
        if (!name) { i++; break; }
        i += name[0].length;
        f[name[1].toLowerCase()] = value();
      }
      const authors = (f.author || f.editor || '').replace(/\s+/g, ' ').split(/ and /i).map((a) => latex(a).trim()).filter(Boolean);
      const ref = compose({ authors, year: (f.year || f.date || '').match(/\d{4}/)?.[0], title: f.title && latex(f.title + (f.subtitle ? `: ${f.subtitle}` : '')), journal: latex(f.journal || f.journaltitle || f.booktitle || f.publisher || ''), doi: Retract.cleanDoi((f.doi || (DOI.test(f.url || '') ? f.url : '')).replace(/\\/g, '')), pmid: (f.pmid || (/pubmed/i.test(f.eprinttype || '') ? f.eprint : '') || '').match(/\d+/)?.[0] });
      if (ref.text) out.push(ref);
    }
    return numbered(out);
  }

  // RIS (Zotero, Mendeley, EndNote) and the PubMed format look alike: a short code, a dash and a value.
  function fromTagged(src) {
    const out = [];
    let f = {}, last = null;
    const done = () => {
      const one = (...tags) => tags.map((t) => f[t]?.[0]).find(Boolean) || '', any = Object.keys(f).length;
      if (any) {
        const nbib = !!f.PMID, lid = (f.LID || []).concat(f.AID || []).find((x) => /\[doi\]/.test(x));
        const ref = compose({
          authors: (f.FAU || f.AU || f.A1 || []).slice(0), year: one('DP', 'PY', 'Y1', 'DA', 'YR').match(/\d{4}/)?.[0], title: one('TI', 'T1', 'CT'),
          journal: one('JT', 'JO', 'JF', 'T2', 'JA', 'TA', 'BT'), doi: Retract.cleanDoi(nbib ? lid : one('DO') || (f.UR || []).find((u) => DOI.test(u)) || (f.M3 || []).find((u) => DOI.test(u))),
          pmid: nbib ? f.PMID[0].match(/\d+/)?.[0] : (/pubmed|medline|nlm/i.test(one('DB', 'DP')) && /^\d{4,9}$/.test(one('AN')) ? one('AN') : undefined),
        });
        if (ref.text) out.push(ref);
      }
      f = {}; last = null;
    };
    for (const l of src.split(/\r\n?|\n/)) {
      const m = l.match(/^([A-Z][A-Z0-9]{1,3}) {0,2}- ?(.*)$/);
      if (m) {
        if (m[1] === 'ER' || m[1] === 'TY' || m[1] === 'PMID') done();
        if (m[1] === 'ER' || m[1] === 'TY') continue;
        (f[m[1]] ||= []).push(m[2].trim());
        last = f[m[1]];
      } else if (last && l.trim()) last[last.length - 1] += ' ' + l.trim();
    }
    done();
    return numbered(out);
  }

  function fromAny(text) { // text files and pasted text: look at the content, not at the name
    if (/^\s*@\w+\s*[{(]/m.test(text)) return fromBib(text);
    if (/^TY {1,2}- /m.test(text) || /^PMID ?- ?\d/m.test(text)) return fromTagged(text);
    return fromText(text);
  }
  return { fromWord, fromText, fromBib, fromTagged, fromAny };
})();
if (typeof module !== 'undefined') module.exports = Refs;
globalThis.Refs = Refs;
