// node --test    (only invented data)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const TOOL = require('./tool.js');
for (const f of ['kit-text', 'kit', 'calc', 'refs', 'pdf', 'online', 'example', 'text']) require(`./${f}.js`);
const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');

// ---------- this tool: only invented papers, no internet ----------
const Docx = require('./docx.js');
const indexOf = (csv) => { const r = Retract.listReader(); r.push(csv); return Retract.index(r.end()); };
const idx = indexOf(Example.list);
const look = (text, more = {}) => Retract.check({ text, ...more }, idx);
const rec = (nature, date, more = {}) => ({ nature, date, reasons: [], urls: [], authors: [], doi: '', noticeDoi: '', ...more });

test('the list is read the same way in pieces of any size, with quotes and line breaks', () => {
  const csv = '\uFEFFa,b,c\r\n"x, 1","say ""hi""\nagain",\r\n,,"last"';
  for (const size of [1, 2, 3, 7, 100]) {
    const rows = [], r = Retract.csvReader((x) => rows.push(x));
    for (let i = 0; i < csv.length; i += size) r.push(csv.slice(i, i + size));
    r.end();
    assert.deepEqual(rows, [['a', 'b', 'c'], ['x, 1', 'say "hi"\nagain', ''], ['', '', 'last']]);
  }
  assert.throws(() => indexOf('a,b\n1,2\n'), { code: 'badList' });
  const [first] = [...idx.doi.values()][0];
  assert.equal(first.date, '2022-06-14');
  assert.equal(first.year, 2019);
});

test('DOIs are cleaned', () => {
  const same = { '10.5555/ABC.1': '10.5555/abc.1', 'https://doi.org/10.5555/s0140-6736(97)11096-0).': '10.5555/s0140-6736(97)11096-0', '(doi:10.5555/x.y)': '10.5555/x.y', 'http://dx.doi.org/10.5555%2Fx': '10.5555/x', '10.5555/a‐b,': '10.5555/a-b', Unavailable: '' };
  for (const [from, to] of Object.entries(same)) assert.equal(Retract.cleanDoi(from), to, from);
  assert.ok(Retract.doiForms('10.5555/x.1/full').includes('10.5555/x.1'));
  assert.ok(Retract.doiForms('10.5555/2020.01.01.1234v2').includes('10.5555/2020.01.01.1234'));
});

test('the example gives the expected outcomes', () => {
  const refs = Refs.fromAny(Example.text);
  assert.deepEqual(refs.map((r) => Retract.check(r, idx)).map((r) => r.status), ['retracted', 'none', 'retracted', 'none', 'concern', 'none', 'corrected', 'none']);
  assert.deepEqual(refs.map((r) => r.n), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('a title without a DOI counts only if author and year fit too', () => {
  const title = 'Rapid body fluid identification with a paper based lateral flow strip';
  assert.equal(look(`Castelijns R, Oduya T. ${title}. Imag Rep. 2020;8:14.`).status, 'retracted');
  assert.equal(look(`Someone A. ${title}. Imag Rep. 2020;8:14.`).status, 'possible');
  assert.equal(look(`Castelijns R. Comment on: ${title}. Imag Rep. 2020;8:14.`).status, 'possible');
  assert.equal(look(`Someone A. ${title}. Imag Rep. 1999;8:14.`).status, 'none');
  assert.equal(look(`Castelijns R. ${title.replace('strip', 'strlp')}. Imag Rep. 2020;8:14.`).status, 'possible');
  assert.equal(look('Aalders M. Touch DNA recovery from braided nylon rope after seven days outdoors. 2019. doi:10.5555/other.1').why, 'otherDoi');
});

test('numbers in a title are never seen as typing errors', () => {
  const i = indexOf(Example.list + '9,Expression of invented marker miR-21 in stored blood samples of volunteers over time,,,J,,,Ann Bee,,,1/1/2022 0:00,,0,1/1/2020 0:00,,0,Retraction,,No,\n');
  assert.equal(Retract.check({ text: 'Bee A. (2020). Expression of invented marker miR-21 in stored blood samples of volunteers over time. J.' }, i).status, 'retracted');
  assert.equal(Retract.check({ text: 'Bee A. (2020). Expression of invented marker miR-22 in stored blood samples of volunteers over time. J.' }, i).status, 'none');
});

test('the latest word counts, and a notice is not the paper', () => {
  assert.equal(Retract.statusOf([rec('corrected', '2024-01-01'), rec('retracted', '2020-01-01')]), 'retracted');
  assert.equal(Retract.statusOf([rec('reinstated', '2021-01-01'), rec('retracted', '2020-01-01')]), 'reinstated');
  assert.equal(Retract.statusOf([rec('reinstated', '2021-01-01'), rec('retracted', '2022-01-01')]), 'retracted');
  assert.equal(look('Retraction notice. J Inv. 2022. https://doi.org/10.5555/jif.2022.0999').status, 'notice');
  assert.equal(look('RETRACTED: Something unknown. J Inv. 2022.').status, 'possible');
});

test('pasted lists: numbers, blank lines, one per line and lines broken by a PDF', () => {
  const a = 'Aalders, M. (2019). A first invented title about ropes. Journal, 1, 2-3.', b = 'Brontsema, L. (2021). A second invented title about notebooks. Publisher.', c = 'Castelijns, R. (2020). A third invented title. https://doi.org/10.5555/abc';
  const texts = (s) => Refs.fromText(s).map((r) => r.text);
  assert.deepEqual(texts([a, b, c].join('\n')), [a, b, c]);
  assert.deepEqual(texts([a, b, c].join('\n\n')), [a, b, c]);
  assert.deepEqual(texts([a, b, c].map((x, i) => `[${i + 1}] ${x}`).join('\n')), [a, b, c]);
  assert.deepEqual(texts('My report\nReferences\n' + [a, b, c].map((x) => x.replace('invented title', 'invented\ntitle')).join('\n')), [a, b, c]);
  assert.deepEqual(texts([a, b, c].map((x, i) => `${i + 1}. ${x.replace('invented title', 'invented\ntitle')}`).join('\n')), [a, b, c]);
  assert.deepEqual(texts('10.5555/a1b\n10.5555/a2b'), ['10.5555/a1b', '10.5555/a2b']);
});

test('BibTeX, RIS and PubMed exports', () => {
  const [bib] = Refs.fromAny('@string{x = "y"}\n@article{k,\n author = {M{\\"u}ller, J. and {De Vries}, K.}, title = "{DNA} in {R}ope \\& more", year = 2019, journal = {J}, doi = {10.5555/a\\_b}}\n');
  assert.equal(bib.text, 'Müller, J.; De Vries, K. (2019). DNA in Rope & more. J. https://doi.org/10.5555/a_b');
  assert.equal(bib.doi, '10.5555/a_b');
  const [ris, two] = Refs.fromAny('TY  - JOUR\r\nAU  - Aalders, M.\r\nTI  - Rope\r\nPY  - 2019/05/02\r\nDO  - 10.5555/x\r\nER  - \r\nTY  - BOOK\r\nTI  - Notes\r\nER  - \r\n');
  assert.equal(ris.text, 'Aalders, M. (2019). Rope. https://doi.org/10.5555/x');
  assert.equal(two.text, 'Notes.');
  const [nbib] = Refs.fromAny('PMID- 12345678\nDP  - 2020 Jan\nTI  - A long invented title that\n      goes on.\nFAU - Aalders, Marit\nLID - S0000 [pii]\nLID - 10.5555/y [doi]\nJT  - Journal\n');
  assert.deepEqual([nbib.doi, nbib.pmid, nbib.text.includes('title that goes on.')], ['10.5555/y', '12345678', true]);
});

function docx(body, rels = '') { // a zip without compression
  const files = { 'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>`, 'word/_rels/document.xml.rels': `<Relationships>${rels}</Relationships>` }, parts = [], dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = Buffer.from(text), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const e = Buffer.alloc(22), size = Buffer.concat(dir).length;
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(2, 8); e.writeUInt16LE(2, 10); e.writeUInt32LE(size, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, ...dir, e]));
}
const p = (s) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;

test('Word: the list under its heading, and a DOI that is only behind a link', async () => {
  const linked = '<w:p><w:r><w:t>Someone, A. (2019). A shortened title. </w:t></w:r><w:hyperlink r:id="r1"><w:r><w:t>Link</w:t></w:r></w:hyperlink></w:p>';
  const { blocks } = await Docx.read(docx(p('Tekst uit 2020.') + p('Literatuurlijst') + p('Brontsema, L. (2021). Notebooks. Publisher.') + linked + p('Bijlage 1') + p('Iets uit 2022'), '<Relationship Id="r1" Target="https://doi.org/10.5555/jif.2019.0201" TargetMode="External"/>'));
  const { refs, from } = Refs.fromWord(blocks);
  assert.equal(from, 'list');
  assert.deepEqual(refs.map((r) => Retract.check(r, idx).status), ['none', 'retracted']);
});

test('Word without a list: paragraphs with a DOI', async () => {
  const { blocks } = await Docx.read(docx(p('Nothing here from 2020.') + p('See https://doi.org/10.5555/jif.2019.0201 for this.')));
  const { refs, from } = Refs.fromWord(blocks);
  assert.deepEqual([from, refs.length], ['loose', 1]);
});

test('Crossref and PubMed add what the list misses, and a failure is reported', async () => {
  const asked = [], reply = (body) => ({ ok: true, status: 200, json: async () => body });
  const get = async (url) => {
    asked.push(url);
    if (url.includes('crossref')) return reply({ message: { items: [{ DOI: '10.5555/FEL.2018.0088', title: ['Blowfly'], 'updated-by': [{ type: 'retraction', DOI: '10.5555/n1', source: 'publisher', updated: { 'date-parts': [[2026, 3, 4]] } }] }] } });
    if (url.includes('esearch')) return reply({ esearchresult: { idlist: ['77'] } });
    return reply({ result: { uids: ['77'], 77: { title: 'Three', articleids: [{ idtype: 'doi', value: '10.5555/jif.2017.0033' }] } } });
  };
  const refs = Refs.fromAny(Example.text), first = refs.map((r) => Retract.check(r, idx));
  const { results, failed } = await Online.add(first, get);
  assert.deepEqual(results.map((r) => r.status), ['retracted', 'none', 'retracted', 'retracted', 'concern', 'retracted', 'corrected', 'none']);
  assert.deepEqual(failed, []);
  assert.equal(results[3].records[0].date, '2026-03-04');
  assert.ok(asked.every((u) => !/Blowfly|Dorrestijn|Aalders/i.test(u)), 'only numbers are sent');
  let turn = 0;
  const many = Array.from({ length: 200 }, (_, i) => look(`10.5555/many.${i}`)), partly = await Online.add(many, async (url) => (url.includes('crossref') && ++turn === 2 ? { ok: false, status: 400 } : reply({ message: { items: [{ DOI: '10.5555/many.185', title: ['x'], 'updated-by': [{ type: 'retraction', DOI: '10.5555/n2' }] }] } })));
  assert.deepEqual(partly.failed, ['Crossref']);
  assert.equal(partly.results[185].status, 'retracted', 'one missed question does not lose the others');
  const down = await Online.add(first, async () => ({ ok: false, status: 403 }));
  assert.deepEqual(down.failed, ['Crossref', 'PubMed']);
  assert.deepEqual(down.results.map((r) => r.status), first.map((r) => r.status));
});

// ---------- PDFs: made here, with invented papers ----------
const { makePdf, folder } = require('./test-pdf.js');
const openPdf = async (pages, info) => {
  const lib = `${__dirname}/vendor/pdfjs/`, pdfjs = await import(`${lib}pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${lib}pdf.worker.min.mjs`;
  Pdf.use(pdfjs);
  return Pdf.doc(await Pdf.read(new Uint8Array(makePdf(pages, info))));
};

test('a PDF gives its own DOI and title, and the references with hanging indent over two pages', async () => {
  const d = await openPdf(folder['Aalders 2019.pdf']);
  assert.equal(d.paper.title, 'Touch DNA recovery from braided nylon rope after seven days outdoors');
  assert.equal(d.paper.doi, '10.5555/jif.2019.0201');
  assert.equal(Retract.check(d.paper.ref, idx).status, 'retracted');
  assert.deepEqual(d.refs.map((r) => r.text.split(',')[0]), ['Brontsema', 'Castelijns', 'Dorrestijn', 'Hoogervorst']);
  assert.deepEqual(d.refs.map((r) => Retract.check(r, idx).status), ['none', 'retracted', 'none', 'none']);
  assert.match(d.refs[2].text, /10\.5555\/fel\.2018\.0088/, 'a DOI that was broken off at the end of a line');
});
test('a PDF with a numbered list: notes behind the list and the DOI of the paper itself are not references', async () => {
  const d = await openPdf(folder['Pruim 2024.pdf']);
  assert.equal(d.paper.doi, '10.5555/tis.2024.0101');
  assert.equal(Retract.check(d.paper.ref, idx).status, 'none', 'its reference list is on page 1 as well');
  assert.deepEqual(d.refs.map((r) => r.n), [1, 2, 3]);
  assert.ok(!JSON.stringify(d.refs).includes('tis.2024.0101'));
  assert.deepEqual(d.refs.map((r) => Retract.check(r, idx).status), ['concern', 'none', 'corrected']);
});
test('a PDF that calls itself retracted, one without text and a damaged one', async () => {
  const said = await openPdf([[[18, 60, 760, 'RETRACTED ARTICLE: An invented study of lamp oil on glass'], [10, 60, 700, 'Tess Pruim, 2020']]]);
  assert.equal(Retract.check(said.paper.ref, idx).why, 'says');
  const about = await openPdf([[[18, 60, 760, 'How often are retracted papers cited in theses?'], [10, 60, 700, 'We looked at 40 (retracted) papers, such as 10.5555/jif.2019.0201.']]]);
  assert.equal(Retract.check({ ...about.paper.ref, doi: undefined }, idx).status, 'none');
  assert.equal((await openPdf([[]])).error, 'pdfScan');
  await assert.rejects(Pdf.read(new Uint8Array([37, 80, 68, 70, 45, 49])), { code: 'pdfBad' });
});
test('a notice stays a notice, also when Crossref shows "Retracted:" in its title', () => {
  const res = look('Notice. https://doi.org/10.5555/irb.2023.0040');
  assert.equal(res.status, 'notice');
  assert.equal(Retract.merge(res, [rec('retracted', '2023-02-20', { source: 'crossref', by: 'doi' })]).status, 'notice');
});

// ---------- the same in every tool: keep these ----------

test('tables: separators, quotes and numbers', () => {
  assert.deepEqual(Kit.parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n\r\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(Kit.parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(['12,4', '1.234,5', '1,234.5', '1.234.567', '-0.5', '1e-3', 'A1', '', '1,2,3'].map(Kit.number), [12.4, 1234.5, 1234.5, 1234567, -0.5, 0.001, null, null, null]);
  assert.equal(Kit.toCsv([['a;b', 1.5, '=1+1', '-3', null]], 'nl'), `\uFEFF"a;b";1,5;'=1+1;-3;\r\n`);
  assert.ok(Kit.isNewer('1.10.0', '1.9.3') && !Kit.isNewer('1.0.0', '1.0.0') && !Kit.isNewer('0.9.9', '1.0.0'));
});

test('Dutch and English have the same texts, and every text that is used exists', () => {
  const gaps = (s) => [...JSON.stringify(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const T of [TEXT, KIT_TEXT]) {
    assert.deepEqual(Object.keys(T.nl).sort(), Object.keys(T.en).sort());
    for (const k of Object.keys(T.nl)) {
      assert.deepEqual(gaps(T.nl[k]), gaps(T.en[k]), k);
      assert.equal(Array.isArray(T.nl[k]) && T.nl[k].length, Array.isArray(T.en[k]) && T.en[k].length, k);
    }
  }
  const source = read('index.html') + read('app.js') + read('kit.js');
  for (const [, k] of source.matchAll(/(?:data-t="|\bt\(')(\w+)["']/g)) if (!k.endsWith('_')) assert.ok(k in TEXT.nl || k in KIT_TEXT.nl, k);
});

test('every element that the code asks for is on the page', () => {
  const html = read('index.html');
  for (const [, id] of (read('app.js') + read('kit.js')).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('the build is one file that loads nothing from elsewhere', () => {
  execFileSync(process.execPath, [`${__dirname}/build.js`]);
  const html = read(`dist/${TOOL.file}`);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="(?!data:)|@import/);
});
