'use strict';
// Makes small PDFs with invented papers, for test.js and look.js. Not part of the program.
// pages: per page a list of [size, x, y, text]
function makePdf(pages, title = '') {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Title (${title}) >>`];
  pages.forEach((lines, i) => {
    const text = lines.map(([size, x, y, s]) => `BT /F ${size} Tf ${x} ${y} Td (${s.replace(/[\\()]/g, '\\$&')}) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), end = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${at.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${end}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const front = (title, who, foot) => [[9, 60, 800, foot], ...title.map((s, i) => [18, 60, 740 - i * 22, s]), [11, 60, 680, who], [10, 60, 640, 'This paper was invented to test a program. Nothing in it was measured.']];
const rows = (from, list) => list.map(([x, s], i) => [10, x, from - i * 13, s]);
const folder = {
  'Aalders 2019.pdf': [
    [...front(['Touch DNA recovery from braided nylon rope', 'after seven days outdoors'], 'Marit Aalders and Pim Vinkesteijn', 'Journal of Invented Forensics 12 (2019) 201-209   https://doi.org/10.5555/jif.2019.0201'), [12, 60, 200, 'References'],
      ...rows(180, [[60, 'Brontsema, L. (2021). A practical guide to laboratory notebooks (2nd ed.). Verzonnen'], [80, 'Uitgeverij.'], [60, 'Castelijns, R., Oduya, T., & Meerbeek, S. (2020). Rapid body fluid identification with a paper'], [80, 'based lateral flow strip. Imaginary Reports in Biochemistry, 8(1), 14-27.']]), [9, 60, 40, 'Page 1 of 2']],
    [[9, 60, 800, 'Journal of Invented Forensics 12 (2019) 201-209'], ...rows(760, [[60, 'Dorrestijn, K., & Halloway, J. (2018). Blowfly development on frozen and thawed tissue at 18'], [80, 'degrees. Fictional Entomology Letters, 5(2), 88-97. https://doi.org/10.5555/'], [80, 'fel.2018.0088'], [60, 'Hoogervorst, D., & Santini, E. (2023). Luminol interference by household bleach on ceramic tiles.'], [80, 'Imaginary Reports in Biochemistry, 11(2), 120-131. https://doi.org/10.5555/irb.2023.0120']]), [9, 60, 40, 'Page 2 of 2']],
  ],
  'Pruim 2024.pdf': [[...front(['Teaching mixture interpretation with', 'invented case files'], 'Tess Pruim', 'Teaching Imaginary Science 11 (2024) 101-109   https://doi.org/10.5555/tis.2024.0101'), [12, 60, 300, 'REFERENCES'],
    ...rows(280, [[60, '1. Eikenaar F, Lindqvist A, Pruim N. Storage temperature and the stability of cathinones in whole'], [75, 'blood. Annals of Made-up Toxicology. 2022;31(4):310-322. https://doi.org/10.5555/amt.2022.0310'], [60, '2. Feenstra W, Okparaocha C. Comparison of three silica column kits for degraded bone samples.'], [75, 'Journal of Invented Forensics. 2017;10(1):33-41.'], [60, '3. Grevelink I. Mixture interpretation with a peak height threshold: A classroom study. Teaching'], [75, 'Imaginary Science. 2016;3(2):55-63. https://doi.org/10.5555/tis.2016.0055'], [60, 'Cite this article: Pruim T. Teaching mixture interpretation with invented case files. Teaching'], [60, 'Imaginary Science. 2024;11:101-109. https://doi.org/10.5555/tis.2024.0101']])]],
  'Santini 2023.pdf': [[...front(['Luminol interference by household bleach', 'on ceramic tiles'], 'Dirk Hoogervorst and Elena Santini', 'Imaginary Reports in Biochemistry 11 (2023) 120-131   https://doi.org/10.5555/irb.2023.0120'), [12, 60, 300, 'References'],
    ...rows(280, [[60, '1. Feenstra W, Okparaocha C. Comparison of three silica column kits for degraded bone samples.'], [75, 'Journal of Invented Forensics. 2017;10(1):33-41.'], [60, '2. Brontsema L. A practical guide to laboratory notebooks. Verzonnen Uitgeverij; 2021.'], [60, '3. Dorrestijn K, Halloway J. Blowfly development on frozen and thawed tissue at 18 degrees.'], [75, 'Fictional Entomology Letters. 2018;5(2):88-97.']])]],
  'Scan.pdf': [[]],
};
module.exports = { makePdf, folder };
