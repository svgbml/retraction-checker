# Intrekkingscheck

Controleert een literatuurlijst op ingetrokken artikelen, voor verslagen en scripties.

*English: checks a reference list for retracted papers. Click English at the top right. Your document stays on your computer; only DOIs and PubMed numbers are looked up online.*

## Gebruiken

1. Download `Retraction-Checker.html` bij [Releases](../../releases/latest).
2. Dubbelklik op het bestand. Het opent in je browser.
3. Open je verslag of plak je literatuurlijst.

Installeren is niet nodig. Op het startscherm staat een verzonnen voorbeeld.

## Wat het kan

- Leest Word-bestanden (.docx), BibTeX (.bib), RIS (.ris), PubMed-exports (.nbib) en geplakte tekst.
- Zoekt op DOI, PubMed-nummer en titel. Een titel telt alleen als auteur en jaar ook kloppen; anders staat er *Zelf nakijken*.
- Laat intrekkingen, geuite zorgen, correcties en herstelde artikelen zien, met datum en link naar de melding. De reden staat erbij als Retraction Watch die geeft.
- Slaat het resultaat op als CSV.

## Waar de gegevens vandaan komen

| Bron | Hoe | Wat er wordt verstuurd |
| --- | --- | --- |
| [Retraction Watch, via Crossref](https://gitlab.com/crossref/retraction-watch-data) | de hele lijst (15 MB) wordt gedownload en hoogstens één keer per week vernieuwd | niets uit je document |
| [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) | meldingen van uitgevers | de DOI's uit je lijst |
| [PubMed](https://www.ncbi.nlm.nih.gov/books/NBK25499/) | artikelen met het label *Retracted Publication* | de DOI's en PubMed-nummers uit je lijst |

Crossref en PubMed zijn uit te zetten op het startscherm. Dan mist het programma meer intrekkingen, zie hieronder.

Het programma kijkt hoogstens één keer per dag bij GitHub of er een nieuwe versie is; uitzetten kan bij *Uitleg*. Met *Bijwerken* vervangt het zichzelf in Chrome en Edge. In andere browsers download je zo het nieuwe bestand. De browser staat alleen verbindingen met deze adressen toe.

## Getest op 27 december 2026

- **70 ingetrokken artikelen met een DOI.** 40 kwamen uit PubMed (12 uit 2025 en 2026, 28 uit 2018 tot en met 2022) en 30 uit een openbaar BibTeX-bestand met ingetrokken artikelen. Alle 70 werden herkend. Met alleen de lijst van Retraction Watch waren dat er 29. De 40 uit PubMed zeggen weinig over PubMed zelf, omdat ze daar vandaan komen.
- **4.000 artikelen uit de lijst van Retraction Watch, zonder DOI.** Als APA-bron opgeschreven werden er 3.980 op titel gevonden. De titels waren letterlijk overgenomen, dus met tikfouten ligt dit lager. Gemist werden vooral heel korte titels, zoals *Vorwort*.
- **Ruim 3.600 bronnen uit 26 openbare BibTeX-bestanden en 3.567 uit een bestand over cryptografie,** alleen met Retraction Watch. Elke melding die verscheen, hoorde bij het juiste artikel. Of er intrekkingen zijn gemist, is niet nagegaan.

## Waar je op moet letten

- Geen van de bronnen is compleet. *Geen melding* betekent niet dat een artikel betrouwbaar is.
- Zonder DOI wordt alleen in Retraction Watch gezocht. Zet dus DOI's in je lijst.
- Pdf-bestanden kan het programma niet openen. Plak dan de tekst.
- Niet getest in Firefox en Safari.
- Het [ICMJE](https://www.icmje.org/recommendations/) schrijft dat auteurs zelf controleren dat ze geen ingetrokken artikelen citeren, behalve om naar de intrekking te verwijzen.

## Voor ontwikkelaars

Het programma is geschreven in JavaScript, omdat het dan zonder installatie als één bestand in de browser werkt. Er zijn geen dependencies. `calc.js` leest de lijst en zoekt bronnen op, `refs.js` haalt bronnen uit bestanden en tekst, `online.js` vraagt Crossref en PubMed, `docx.js` leest Word en komt uit [report-checker](https://github.com/svgbml/report-checker). De bestanden die met `kit` beginnen zijn in elke tool uit [tool-starter](https://github.com/svgbml/tool-starter) hetzelfde.

```
node --test       # tests, zonder internet
node build.js     # maakt dist/Retraction-Checker.html
node look.js      # opent het programma in een browser en maakt schermafbeeldingen (heeft Playwright nodig)
```

Nieuwe versie uitbrengen: verhoog `version` in `tool.js` en start bij *Actions* de workflow *Release*. Die maakt de release en zet het programma op de branch `program`, waar de updater kijkt. De updater werkt alleen als de repository openbaar is.
