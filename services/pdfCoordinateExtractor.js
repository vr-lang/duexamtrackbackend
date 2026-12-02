const fs = require('fs/promises');
const { createCanvas } = require('@napi-rs/canvas');

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsLibPromise;
}

class NodeCanvasFactory {
  create(width, height) {
    const safeW = Math.max(1, Math.ceil(width));
    const safeH = Math.max(1, Math.ceil(height));
    const canvas = createCanvas(safeW, safeH);
    const context = canvas.getContext('2d');
    return { canvas, context };
  }

  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }

  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

async function extractPdfCoordinatesFromBuffer(buffer) {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });

  const pdfDoc = await loadingTask.promise;
  const pages = [];
  let totalNonSpaceChars = 0;

  try {
    for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.0 });
      const content = await page.getTextContent();

      const items = [];
      for (const item of content.items) {
        if (!item || typeof item.str !== 'string') continue;
        const trimmed = item.str.replace(/\u00A0/g, ' ').trim();
        if (!trimmed) continue;

        const x = Number(item.transform?.[4] ?? 0);
        const y = Number(item.transform?.[5] ?? 0);
        const width = Number(item.width ?? 0);
        const height = Math.abs(Number(item.height ?? item.transform?.[3] ?? 10)) || 10;

        totalNonSpaceChars += trimmed.replace(/\s+/g, '').length;
        items.push({
          str: trimmed,
          x,
          y,
          width,
          height,
          pageNumber
        });
      }

      pages.push({
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        items
      });

      // Release per-page PDF.js structures immediately to keep memory low on large PDFs
      if (typeof page.cleanup === 'function') {
        page.cleanup();
      }
    }
  } finally {
    if (typeof pdfDoc?.cleanup === 'function') {
      await pdfDoc.cleanup();
    }
    if (typeof loadingTask?.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  return {
    numPages: pages.length,
    totalNonSpaceChars,
    pages
  };
}

async function extractPdfCoordinatesFromFile(filePath) {
  const buffer = await fs.readFile(filePath);
  return extractPdfCoordinatesFromBuffer(buffer);
}

async function renderPdfPagesToPngBuffers(buffer, scale = 2.0) {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });

  const pdfDoc = await loadingTask.promise;
  const factory = new NodeCanvasFactory();
  const renderedPages = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale });
      const canvasAndContext = factory.create(viewport.width, viewport.height);

      await page.render({
        canvasContext: canvasAndContext.context,
        viewport,
        canvasFactory: factory
      }).promise;

      const pngBuffer = canvasAndContext.canvas.toBuffer('image/png');
      renderedPages.push({
        pageNumber,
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
    if (typeof pdfDoc?.cleanup === 'function') {
      await pdfDoc.cleanup();
    }
    if (typeof loadingTask?.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  return renderedPages;
}

module.exports = {
  extractPdfCoordinatesFromBuffer,
  extractPdfCoordinatesFromFile,
  renderPdfPagesToPngBuffers
};
