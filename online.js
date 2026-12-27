'use strict';
// Asks Crossref and PubMed about DOIs and PubMed numbers. Only those numbers are sent, never the text of a reference.
// The Retraction Watch list misses part of the retractions, and publishers report some only here.
const Online = (() => {
  const CROSSREF = 'https://api.crossref.org/works', PUBMED = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
  const TYPES = { retraction: 'retracted', withdrawal: 'retracted', removal: 'retracted', partial_retraction: 'concern', expression_of_concern: 'concern', correction: 'corrected', corrigendum: 'corrected', erratum: 'corrected' };
  const blank = { id: '', title: '', journal: '', authors: [], urls: [], reasons: [], year: null, noticeDoi: '', noticePmid: '', date: '' };
  const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

  async function json(url, get) {
    for (let turn = 0; ; turn++) {
      let r = null;
      try { r = await get(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000) }); } catch (e) { if (turn === 2) throw e; }
      if (r?.ok) return r.json();
      if (r?.status === 404) return null;
      if ((r && r.status !== 429 && r.status < 500) || turn === 2) throw new Error(`${new URL(url).host}: ${r?.status}`);
      await wait(1500 * (turn + 1)); // too busy, or a hiccup in the connection
    }
  }

  // -> Map: DOI -> records
  async function crossref(dois, get) {
    const out = new Map();
    let first = true;
    const pause = async () => { if (!first) await wait(1100); first = false; }; // Crossref allows one question per second
    const take = (item) => {
      const list = (item['updated-by'] || []).filter((u) => TYPES[u.type]).map((u) => ({
        ...blank, nature: TYPES[u.type], by: 'doi', source: 'crossref', doi: item.DOI.toLowerCase(), noticeDoi: Retract.cleanDoi(u.DOI),
        date: (u.updated?.['date-parts']?.[0] || []).filter(Boolean).map((n) => String(n).padStart(2, '0')).join('-'), title: item.title?.[0] || '',
      }));
      // Some publishers only change the title.
      if (/^\W*retracted(?: article| paper)?\s*:/i.test(item.title?.[0] || '') && !list.some((r) => r.nature === 'retracted')) list.push({ ...blank, nature: 'retracted', by: 'doi', source: 'crossref', doi: item.DOI.toLowerCase(), title: item.title[0] });
      if (list.length) out.set(item.DOI.toLowerCase(), list);
    };
    // A comma separates filters, so a DOI with a comma has to be asked for by itself.
    for (const part of chunks(dois.filter((d) => !d.includes(',')), 40)) {
      await pause();
      const r = await json(`${CROSSREF}?filter=${part.map((d) => `doi:${encodeURIComponent(d)}`).join(',')}&select=DOI,title,updated-by&rows=${part.length}`, get);
      (r?.message?.items || []).forEach(take);
    }
    for (const d of dois.filter((x) => x.includes(','))) { await pause(); const r = await json(`${CROSSREF}/${encodeURIComponent(d)}`, get); if (r?.message) take(r.message); }
    return out;
  }

  // -> Map: DOI or PubMed number -> records. One question for many papers: which of these are retracted?
  async function pubmed(dois, pmids, get) {
    const out = new Map(), terms = [...dois.map((d) => `"${d}"[doi]`), ...pmids.map((p) => `${p}[uid]`)];
    for (const part of chunks(terms, 20)) {
      const ask = (tool, q) => json(`${PUBMED}${tool}.fcgi?db=pubmed&retmode=json&tool=retraction-checker&${q}`, get);
      const found = (await ask('esearch', `retmax=100&term=${encodeURIComponent(`(${part.join(' OR ')}) AND "retracted publication"[pt]`)}`))?.esearchresult?.idlist || [];
      await wait(400); // PubMed allows three questions per second
      if (!found.length) continue;
      const r = (await ask('esummary', `id=${found.join(',')}`))?.result || {};
      await wait(400);
      for (const id of r.uids || []) {
        const doi = Retract.cleanDoi(r[id].articleids?.find((a) => a.idtype === 'doi')?.value), rec = { ...blank, nature: 'retracted', by: doi ? 'doi' : 'pmid', source: 'pubmed', doi, pmid: id, title: r[id].title || '' };
        out.set(id, [rec]);
        if (doi) out.set(doi, [rec]);
      }
    }
    return out;
  }

  // results: from Retract.check. -> { results, failed: ['Crossref', 'PubMed'] }
  async function add(results, get = (...a) => fetch(...a)) {
    const dois = [...new Set(results.flatMap((r) => r.dois.flatMap(Retract.doiForms)))], pmids = [...new Set(results.map((r) => r.pmid).filter(Boolean))], failed = [];
    const [c, p] = await Promise.all([
      crossref(dois, get).catch(() => { failed.push('Crossref'); return new Map(); }),
      pubmed(dois, pmids, get).catch(() => { failed.push('PubMed'); return new Map(); }),
    ]);
    const merged = results.map((r) => { const keys = [...r.dois.flatMap(Retract.doiForms), r.pmid].filter(Boolean); return Retract.merge(r, [c, p].flatMap((m) => [...new Set(keys.flatMap((k) => m.get(k) || []))])); });
    return { results: merged, failed: failed.sort() };
  }
  return { add, crossref, pubmed };
})();
if (typeof module !== 'undefined') module.exports = Online;
globalThis.Online = Online;
