const fs = require('fs/promises');

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsLibPromise;
}

async function extractPdfTextFromFile(filePath) {
  const buffer = await fs.readFile(filePath);
  return extractPdfTextFromBuffer(buffer);
}

async function extractPdfTextFromBuffer(buffer) {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });
  const pdfDoc = await loadingTask.promise;
  const pageTexts = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();

    // Group text items into logical lines by Y coordinate
    const linesMap = new Map();
    for (const item of content.items) {
      if (!item || typeof item.str !== 'string') continue;
      const y = Math.round((item.transform?.[5] || 0) * 2) / 2;
      const x = item.transform?.[4] || 0;
      if (!linesMap.has(y)) linesMap.set(y, []);
      linesMap.get(y).push({ x, str: item.str });
    }

    const sortedYs = Array.from(linesMap.keys()).sort((a, b) => b - a);
    const lines = sortedYs.map((y) => {
      const items = linesMap.get(y).sort((a, b) => a.x - b.x);
      return items
        .map((i) => i.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    });

    pageTexts.push(lines.filter(Boolean).join('\n'));
  }

  return {
    text: pageTexts.join('\n'),
    numPages: pdfDoc.numPages
  };
}

module.exports = {
  extractPdfTextFromFile,
  extractPdfTextFromBuffer
};
