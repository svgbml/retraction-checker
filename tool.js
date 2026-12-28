'use strict';
// Everything that differs per tool and is needed in more than one place.
const TOOL = {
  id: 'retraction-checker',          // name of the repository; also the prefix for everything stored in the browser
  version: '1.1.0',      // the release gets the same number, with a v in front
  file: 'Retraction-Checker.html',      // the finished program in dist/
  // The only addresses the browser lets the tool reach, besides its own updates.
  connect: [
    'https://gitlab.com/api/v4/projects/61336882/', // the Retraction Watch list, published by Crossref
    'https://api.crossref.org/works',
    'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/', // PubMed
  ],
};
if (typeof module !== 'undefined') module.exports = TOOL;
