const fs = require('fs/promises');
const Tesseract = require('tesseract.js');
const { renderPdfPagesToPngBuffers } = require('./pdfCoordinateExtractor');

async function extractOcrCoordinatesFromBuffer(buffer) {
  const renderedPages = await renderPdfPagesToPngBuffers(buffer, 2.0);
  const pages = [];
  let totalNonSpaceChars = 0;

  for (const rendered of renderedPages) {
    const result = await Tesseract.recognize(rendered.pngBuffer, 'eng');
    const words = result?.data?.words || [];
    const scale = rendered.scale || 2.0;
    const pageHeight = rendered.height;

    const items = [];
    for (const w of words) {
      const text = String(w?.text || '').trim();
      if (!text) continue;
      const bbox = w.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
      const x = bbox.x0 / scale;
      // Convert image top-down Y to PDF bottom-up Y so downstream coordinate clustering is identical
      const yTop = bbox.y0 / scale;
      const yBottom = bbox.y1 / scale;
      const height = Math.max(6, yBottom - yTop);
      const y = pageHeight - yBottom;
      const width = Math.max(4, (bbox.x1 - bbox.x0) / scale);

      totalNonSpaceChars += text.replace(/\s+/g, '').length;
      items.push({
        str: text,
        x,
        y,
        width,
        height,
        pageNumber: rendered.pageNumber
      });
    }

    pages.push({
      pageNumber: rendered.pageNumber,
      width: rendered.width,
      height: rendered.height,
      items
    });
  }

  return {
    numPages: renderedPages.length,
    totalNonSpaceChars,
    pages
  };
}

async function extractOcrCoordinatesFromFile(filePath) {
  const buffer = await fs.readFile(filePath);
  return extractOcrCoordinatesFromBuffer(buffer);
}

module.exports = {
  extractOcrCoordinatesFromBuffer,
  extractOcrCoordinatesFromFile
};
