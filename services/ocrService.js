const fs = require('fs/promises');
const path = require('path');
const Tesseract = require('tesseract.js');
const { renderFirstPageToPng } = require('./pdfTextExtractor');

const TESSDATA_CACHE_DIR = path.resolve(__dirname, '../tessdata');

function wordsToCoordinateItems(words, pageNumber = 1, pageHeight = 842, scale = 1.0) {
  const items = [];
  let nonSpaceChars = 0;

  for (const w of words || []) {
    const text = String(w?.text || '').trim();
    if (!text) continue;
    const bbox = w.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
    const x = bbox.x0 / scale;
    const yTop = bbox.y0 / scale;
    const yBottom = bbox.y1 / scale;
    const height = Math.max(6, yBottom - yTop);
    const y = pageHeight - yBottom;
    const width = Math.max(4, (bbox.x1 - bbox.x0) / scale);

    nonSpaceChars += text.replace(/\s+/g, '').length;
    items.push({
      str: text,
      x,
      y,
      width,
      height,
      pageNumber
    });
  }

  return { items, nonSpaceChars };
}

async function ocrImageBufferToCoordinates(imageBuffer, pageNumber = 1, pageHeight = 842, scale = 1.0) {
  const result = await Tesseract.recognize(imageBuffer, 'eng+hin', {
    cachePath: TESSDATA_CACHE_DIR
  });
  const rawText = result?.data?.text || '';
  const { items, nonSpaceChars } = wordsToCoordinateItems(
    result?.data?.words || [],
    pageNumber,
    pageHeight,
    scale
  );

  return {
    rawText,
    nonSpaceChars,
    page: {
      pageNumber,
      width: 595,
      height: pageHeight,
      items
    }
  };
}

async function ocrImageFileToCoordinates(filePath) {
  const buffer = await fs.readFile(filePath);
  return ocrImageBufferToCoordinates(buffer, 1, 1000, 1.0);
}

async function ocrScannedPdfFirstPage(pdfBuffer) {
  const rendered = await renderFirstPageToPng(pdfBuffer, 2.0);
  if (!rendered) {
    return {
      rawText: '',
      nonSpaceChars: 0,
      page: { pageNumber: 1, width: 595, height: 842, items: [] }
    };
  }
  const ocrResult = await ocrImageBufferToCoordinates(
    rendered.pngBuffer,
    1,
    rendered.height,
    rendered.scale
  );
  ocrResult.page.width = rendered.width;
  return ocrResult;
}

module.exports = {
  ocrImageBufferToCoordinates,
  ocrImageFileToCoordinates,
  ocrScannedPdfFirstPage
};
