'use strict';
// Reads a .docx (a zip with XML) into a flat list of paragraphs. No dependencies, works in the browser and in Node.
// Taken from svgbml/report-checker; added here: the addresses behind links (paragraph.links).
const Docx = (() => {
  const fail = (code) => Object.assign(new Error(code), { code });

  function entries(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length > 8 && v.getUint32(0) === 0xD0CF11E0) throw fail('oldDoc'); // .doc, or a .docx with a password
    let e = bytes.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw fail('notDocx');
    const out = new Map();
    let p = v.getUint32(e + 16, true);
    for (let n = v.getUint16(e + 10, true); n--;) {
      if (v.getUint32(p, true) !== 0x02014b50) throw fail('damaged');
      const nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      out.set(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)), { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at });
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    const read = async (name) => {
      const f = out.get(name);
      if (!f) return null;
      const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = bytes.subarray(from, from + f.size);
      if (!f.method) return raw;
      if (f.method !== 8) throw fail('damaged');
      return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    };
    return { names: [...out.keys()], read, text: async (n) => { const b = await read(n); return b ? new TextDecoder().decode(b) : ''; } };
  }

  const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const unescape = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : NAMED[n] ?? all);
  const attr = (s, name) => { const m = s.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)); return m ? unescape(m[1] ?? m[2]) : null; };

  // Calls open(name, attributes), close(name) and text(string) in document order.
  function walk(xml, { open, close, text = () => {} }) {
    for (const m of xml.matchAll(/<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g)) {
      if (m[5] !== undefined) text(m[5]);
      else if (m[2]) { if (!m[1]) open(m[2], m[3]); if (m[1] || m[4]) close(m[2]); }
    }
  }

  // Style id -> { kind: 'heading' | 'caption' | 'toc' | 'bibl', level }. Names are English in every Word language; ids are not.
  function styles(xml) {
    const all = new Map();
    let s = null;
    walk(xml, {
      open(n, a) {
        if (n === 'w:style') { s = { name: '', base: null, level: null }; all.set(attr(a, 'w:styleId'), s); }
        else if (!s) return;
        else if (n === 'w:name') s.name = (attr(a, 'w:val') || '').toLowerCase();
        else if (n === 'w:basedOn') s.base = attr(a, 'w:val');
        else if (n === 'w:outlineLvl') s.level = +attr(a, 'w:val') + 1;
        else if (n === 'w:numPr') s.numbered = true;
      },
      close(n) { if (n === 'w:style') s = null; },
    });
    const kindOf = (id, depth = 0) => {
      const st = all.get(id);
      if (!st || depth > 10) return {};
      const h = st.name.match(/^heading (\d)/);
      if (h) return { kind: 'heading', level: +h[1] };
      if (st.name === 'title') return { kind: 'title' };
      if (/^caption$/.test(st.name)) return { kind: 'caption' };
      if (/^(toc|contents|index) ?\d|^table of (figures|authorities)|^toc heading/.test(st.name)) return { kind: 'toc' };
      if (/^bibliography/.test(st.name)) return { kind: 'bibl', numbered: st.numbered };
      if (st.level && st.level < 10) return { kind: 'heading', level: st.level };
      const up = kindOf(st.base, depth + 1);
      return st.numbered ? { ...up, numbered: true } : up;
    };
    return kindOf;
  }

  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻', '–': '⁻', '−': '⁻', '+': '⁺' };

  // One XML part into blocks: { text, kind, level, numbered, images, seq, table, row, cell }
  function blocks(xml, kindOf, rels, ids, note) {
    const out = [], paras = [], fields = [], tables = [], skipped = [], sdt = [];
    let inText = false, inInstr = false, sup = false;
    const SKIP = new Set(['w:del', 'w:moveFrom', 'mc:Fallback', 'w:rubyPr', 'w:rt']);
    const cur = () => paras[paras.length - 1];
    const put = (s) => { const p = cur(); if (p) p.text += s; };
    const inField = (re) => fields.some((f) => re.test(f.instr));
    walk(xml, {
      open(n, a) {
        if (SKIP.has(n)) skipped.push(n);
        if (skipped.length) return;
        const p = cur(), t = tables[tables.length - 1];
        switch (n) {
          case 'w:tbl': tables.push({ id: ids.table = (ids.table || 0) + 1, row: -1, cell: -1 }); break;
          case 'w:tr': if (t) { t.row++; t.cell = -1; } break;
          case 'w:tc': if (t) t.cell++; break;
          case 'w:p': paras.push({ text: '', images: [], ...(t && { table: t.id, row: t.row, cell: t.cell }), ...(note && { note }) }); sup = false; break;
          case 'w:pStyle': if (p) Object.assign(p, kindOf(attr(a, 'w:val'))); break;
          case 'w:outlineLvl': if (p && !p.kind && +attr(a, 'w:val') < 9) { p.kind = 'heading'; p.level = +attr(a, 'w:val') + 1; } break;
          case 'w:numId': if (p) p.numbered = attr(a, 'w:val') !== '0'; break;
          case 'w:r': sup = false; break;
          case 'w:hyperlink': if (p) (p.links ||= []).push(rels.get(attr(a, 'r:id')) || ''); break;
          case 'w:vertAlign': sup = attr(a, 'w:val') === 'superscript'; break;
          case 'w:t': inText = true; break;
          case 'w:instrText': inInstr = true; break;
          case 'w:tab': if (p && !inPr) put('\t'); break;
          case 'w:br': case 'w:cr': put('\n'); break;
          case 'w:noBreakHyphen': put('-'); break;
          case 'w:sym': { const c = parseInt(attr(a, 'w:char') || '', 16) & 0xff; put({ 0x6d: 'µ', 0xb0: '°', 0xb1: '±', 0xb4: '×' }[c] || '□'); break; } // Symbol font
          case 'w:fldChar': {
            const type = attr(a, 'w:fldCharType');
            if (type === 'begin') fields.push({ instr: '' });
            else if (type === 'end') { mark(); fields.pop(); } else mark();
            break;
          }
          case 'w:fldSimple': fields.push({ instr: attr(a, 'w:instr') || '' }); mark(); break;
          case 'w:sdt': sdt.push(''); break;
          case 'w:docPartGallery': if (sdt.length) sdt[sdt.length - 1] = attr(a, 'w:val') || ''; break;
          case 'w:tag': if (sdt.length && /MENDELEY_BIBLIOGRAPHY/.test(attr(a, 'w:val') || '')) sdt[sdt.length - 1] = 'Bibliographies'; break;
          case 'w:bibliography': if (sdt.length) sdt[sdt.length - 1] = 'Bibliographies'; break;
          case 'a:blip': if (p) p.images.push(rels.get(attr(a, 'r:embed')) || ''); break;
          case 'v:imagedata': if (p) p.images.push(rels.get(attr(a, 'r:id')) || ''); break;
          case 'c:chart': case 'dgm:relIds': if (p) p.images.push(''); break;
        }
        if (n === 'w:pPr') inPr = true;
      },
      close(n) {
        if (skipped.length) { if (n === skipped[skipped.length - 1]) skipped.pop(); return; }
        if (n === 'w:t') inText = false;
        else if (n === 'w:instrText') inInstr = false;
        else if (n === 'w:pPr') inPr = false;
        else if (n === 'w:fldSimple') fields.pop();
        else if (n === 'w:sdt') sdt.pop();
        else if (n === 'w:tbl') tables.pop();
        else if (n === 'w:p') {
          const p = paras.pop();
          if (!p) return;
          if (p.toc || inField(/^\s*TOC\b/) || sdt.includes('Table of Contents')) p.kind = 'toc';
          else if (p.bibl || inField(/BIBLIOGRAPHY|ZOTERO_BIBL|EN\.REFLIST/) || sdt.includes('Bibliographies') && p.kind !== 'heading') p.kind = 'bibl';
          delete p.toc; delete p.bibl;
          out.push(p);
        }
      },
      text(s) {
        if (skipped.length) return;
        if (inInstr && fields.length) fields[fields.length - 1].instr += unescape(s);
        else if (inText) { s = unescape(s); put(sup ? s.replace(/[\d+\-–−]/g, (c) => SUP[c]) : s); }
      },
    });
    function mark() { // remember on the paragraph what kind of field it holds
      const p = cur(), i = fields[fields.length - 1]?.instr || '';
      if (!p) return;
      if (/^\s*SEQ\b/.test(i)) p.seq = true;
      const link = i.match(/^\s*HYPERLINK\s+"([^"]+)"/);
      if (link && !p.links?.includes(link[1])) (p.links ||= []).push(link[1]);
      if (/^\s*TOC\b/.test(i)) p.toc = true;
      if (/BIBLIOGRAPHY|ZOTERO_BIBL|EN\.REFLIST/.test(i)) p.bibl = true;
    }
    return out;
  }
  let inPr = false;

  async function read(bytes) {
    const zip = entries(bytes);
    const relMap = async (name) => {
      const m = new Map();
      walk(await zip.text(name), { open(n, a) { if (n === 'Relationship') m.set(attr(a, 'Id'), attr(a, 'TargetMode') === 'External' ? attr(a, 'Target') : 'word/' + (attr(a, 'Target') || '').replace(/^\/word\//, '')); }, close() {} });
      return m;
    };
    const main = await zip.text('word/document.xml');
    if (!main) throw fail('notDocx');
    const kindOf = styles(await zip.text('word/styles.xml')), ids = {};
    inPr = false;
    const out = blocks(main, kindOf, await relMap('word/_rels/document.xml.rels'), ids);
    for (const part of ['footnotes', 'endnotes']) {
      const xml = await zip.text(`word/${part}.xml`);
      if (xml) out.push(...blocks(xml, kindOf, await relMap(`word/_rels/${part}.xml.rels`), ids, part).filter((b) => b.text.trim()));
    }
    if (!out.some((b) => b.text.trim())) throw fail('empty');
    return { blocks: out, image: zip.read };
  }
  return { read };
})();
if (typeof module !== 'undefined') module.exports = Docx;
