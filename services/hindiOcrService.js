const fs = require('fs');
const path = require('path');
const Tesseract = require('tesseract.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const TESSDATA_CACHE_DIR = path.resolve(__dirname, '../tessdata');
fs.mkdirSync(TESSDATA_CACHE_DIR, { recursive: true });

let pdfjsLibPromise = null;
async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsLibPromise;
}

class NodeCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(c, width, height) {
    c.canvas.width = Math.max(1, Math.ceil(width));
    c.canvas.height = Math.max(1, Math.ceil(height));
  }
  destroy(c) {
    c.canvas.width = 0;
    c.canvas.height = 0;
    c.canvas = null;
    c.context = null;
  }
}

function hasDevanagari(text) {
  return /[\u0900-\u097F]/.test(String(text || ''));
}

function hasCorruptedDevanagari(text) {
  if (!text) return false;
  const s = String(text);
  // NUL bytes (\x00), replacement chars (\uFFFD), or Private Use Area glyphs (\uE000-\uF8FF)
  if (/[\x00\uFFFD\uE000-\uF8FF]/.test(s)) return true;
  // Visual-order short-i matra (U+093F 'ि') placed BEFORE a consonant/word start (e.g., 'िहंदी', 'िवकास')
  if (/(?:^|[\s(['"“])\u093F[\u0915-\u0939]/.test(s)) return true;
  // Detached/orphan dependent vowel sign at the start of a token or halant followed by space
  if (/(?:^|\s)[\u093E-\u094C]/.test(s) || /\u094D\s+[\u0915-\u0939]/.test(s)) return true;
  return false;
}

function normalizeExtractedHindi(text) {
  if (!text) return '';
  return String(text)
    .normalize('NFC')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.:;|])/g, '$1')
    .trim();
}

async function renderSpecificPdfPages(pdfBuffer, pageNumbers, scale = 3.0) {
  const uniquePages = Array.from(new Set(pageNumbers)).sort((a, b) => a - b);
  const rendered = new Map();
  if (uniquePages.length === 0) return rendered;

  const pdfjs = await getPdfJs();
  const data = new Uint8Array(pdfBuffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });

  const pdfDoc = await loadingTask.promise;
  const factory = new NodeCanvasFactory();

  try {
    for (const pageNum of uniquePages) {
      if (pageNum < 1 || pageNum > pdfDoc.numPages) continue;
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      const canvasAndContext = factory.create(viewport.width, viewport.height);

      await page.render({
        canvasContext: canvasAndContext.context,
        viewport,
        canvasFactory: factory
      }).promise;

      const pngBuffer = canvasAndContext.canvas.toBuffer('image/png');
      rendered.set(pageNum, {
        pageNumber: pageNum,
        width: viewport.width / scale,
        height: viewport.height / scale,
        scale,
        pngBuffer
      });

      factory.destroy(canvasAndContext);
      if (typeof page.cleanup === 'function') {
        page.cleanup();
      }
    }
  } finally {
    if (typeof pdfDoc?.cleanup === 'function') await pdfDoc.cleanup();
    if (typeof loadingTask?.destroy === 'function') await loadingTask.destroy();
  }

  return rendered;
}

/**
 * Runs targeted bilingual (hin+eng) OCR on cropped PDF bounding boxes
 * for rows where PDF ToUnicode extraction yielded corrupted/visual-order Hindi.
 *
 * @param {Buffer} pdfBuffer
 * @param {Array<{ key: string, pageNumber: number, bbox: { minX, maxX, minY, maxY } }>} targets
 * @returns {Promise<Map<string, { text: string, confidence: number }>>}
 */
async function recoverHindiCellsWithOcr(pdfBuffer, targets = []) {
  const results = new Map();
  if (!pdfBuffer || targets.length === 0) return results;

  const scale = 3.0;
  const neededPages = targets.map((t) => t.pageNumber);
  const renderedPages = await renderSpecificPdfPages(pdfBuffer, neededPages, scale);

  const loadedImages = new Map();
  for (const [pageNum, pageData] of renderedPages.entries()) {
    loadedImages.set(pageNum, {
      img: await loadImage(pageData.pngBuffer),
      pageHeight: pageData.height,
      pageWidth: pageData.width
    });
  }

  const worker = await Tesseract.createWorker('hin+eng', 1, {
    cachePath: TESSDATA_CACHE_DIR
  });

  try {
    for (const target of targets) {
      const pageEntry = loadedImages.get(target.pageNumber);
      if (!pageEntry || !target.bbox) continue;

      const { img, pageHeight, pageWidth } = pageEntry;
      const cellHeight = Math.max(8, target.bbox.maxY - target.bbox.minY);
      const isTightSingleLine = cellHeight <= 13;
      const padLeft = isTightSingleLine ? 1.5 : 8;
      const padRight = isTightSingleLine ? 6 : 14;
      const padTop = isTightSingleLine ? 1.5 : 5;
      const padBottom = isTightSingleLine ? 1.5 : 5;

      if (isTightSingleLine) {
        await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE });
      } else {
        await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK });
      }

      const x0 = Math.max(0, target.bbox.minX - padLeft);
      const x1 = Math.min(pageWidth, target.bbox.maxX + padRight);
      const yBottom = Math.max(0, target.bbox.minY - padBottom);
      const yTop = Math.min(pageHeight, target.bbox.maxY + padTop);

      const sx = Math.floor(x0 * scale);
      const sy = Math.floor((pageHeight - yTop) * scale);
      const sw = Math.max(20, Math.ceil((x1 - x0) * scale));
      const sh = Math.max(20, Math.ceil((yTop - yBottom) * scale));

      const margin = 16;
      const canvas = createCanvas(sw + margin * 2, sh + margin * 2);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, sx, sy, sw, sh, margin, margin, sw, sh);

      const cropPng = canvas.toBuffer('image/png');
      const ocrOut = await worker.recognize(cropPng);
      const text = normalizeExtractedHindi(ocrOut?.data?.text || '');
      const confidence = Math.round(Number(ocrOut?.data?.confidence ?? 0));

      results.set(target.key, { text, confidence });
    }
  } finally {
    await worker.terminate();
  }

  return results;
}

module.exports = {
  hasDevanagari,
  hasCorruptedDevanagari,
  normalizeExtractedHindi,
  renderSpecificPdfPages,
  recoverHindiCellsWithOcr
};
