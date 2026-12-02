const fs = require('fs/promises');
const {
  extractPdfCoordinatesFromBuffer,
  extractPdfCoordinatesFromFile,
  renderPdfPagesToPngBuffers
} = require('./pdfCoordinateExtractor');

async function extractPageCoordinatesFromPdfBuffer(buffer, pageNumbers = null) {
  const result = await extractPdfCoordinatesFromBuffer(buffer);
  const filteredPages = Array.isArray(pageNumbers)
    ? result.pages.filter((p) => pageNumbers.includes(p.pageNumber))
    : result.pages;

  const nonSpaceChars = filteredPages.reduce(
    (sum, page) =>
      sum + page.items.reduce((acc, it) => acc + it.str.replace(/\s+/g, '').length, 0),
    0
  );

  return {
    numPages: result.numPages,
    pages: filteredPages,
    nonSpaceChars
  };
}

async function extractPageCoordinatesFromPdfFile(filePath, pageNumbers = null) {
  const buffer = await fs.readFile(filePath);
  return extractPageCoordinatesFromPdfBuffer(buffer, pageNumbers);
}

async function renderFirstPageToPng(buffer, scale = 2.0) {
  const rendered = await renderPdfPagesToPngBuffers(buffer, scale);
  return rendered[0] || null;
}

module.exports = {
  extractPageCoordinatesFromPdfBuffer,
  extractPageCoordinatesFromPdfFile,
  extractPdfCoordinatesFromBuffer,
  extractPdfCoordinatesFromFile,
  renderPdfPagesToPngBuffers,
  renderFirstPageToPng
};
