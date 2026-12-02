const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const puppeteer = require('puppeteer-core');

const DEVANAGARI_400_WOFF = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff'
);
const DEVANAGARI_700_WOFF = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff'
);
const DEVANAGARI_LATIN_400_WOFF = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-latin-400-normal.woff'
);
const DEVANAGARI_LATIN_700_WOFF = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-latin-700-normal.woff'
);
const DEVANAGARI_LATIN_EXT_400_WOFF = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-latin-ext-400-normal.woff'
);
const DEVANAGARI_LATIN_EXT_700_WOFF = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-latin-ext-700-normal.woff'
);

const DEVANAGARI_400_WOFF2 = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff2'
);
const DEVANAGARI_700_WOFF2 = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2'
);
const DEVANAGARI_LATIN_400_WOFF2 = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-latin-400-normal.woff2'
);
const DEVANAGARI_LATIN_700_WOFF2 = path.resolve(
  __dirname,
  '../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-latin-700-normal.woff2'
);

let cachedFontFacesCss = null;

function toBase64DataUri(filePath) {
  if (!fs.existsSync(filePath)) return '';
  const b64 = fs.readFileSync(filePath).toString('base64');
  return `data:font/woff2;base64,${b64}`;
}

function getEmbeddedFontFacesCss() {
  if (cachedFontFacesCss !== null) return cachedFontFacesCss;
  const dev400 = toBase64DataUri(DEVANAGARI_400_WOFF2);
  const dev700 = toBase64DataUri(DEVANAGARI_700_WOFF2);
  const lat400 = toBase64DataUri(DEVANAGARI_LATIN_400_WOFF2);
  const lat700 = toBase64DataUri(DEVANAGARI_LATIN_700_WOFF2);

  cachedFontFacesCss = `
    ${dev400 ? `@font-face { font-family: 'Noto Sans Devanagari'; font-style: normal; font-weight: 400; font-display: block; src: url('${dev400}') format('woff2'); }` : ''}
    ${dev700 ? `@font-face { font-family: 'Noto Sans Devanagari'; font-style: normal; font-weight: 700; font-display: block; src: url('${dev700}') format('woff2'); }` : ''}
    ${lat400 ? `@font-face { font-family: 'Noto Sans Devanagari'; font-style: normal; font-weight: 400; font-display: block; src: url('${lat400}') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }` : ''}
    ${lat700 ? `@font-face { font-family: 'Noto Sans Devanagari'; font-style: normal; font-weight: 700; font-display: block; src: url('${lat700}') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }` : ''}
  `;
  return cachedFontFacesCss;
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_EXECUTABLE_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function formatDate(dateVal) {
  if (!dateVal) return '—';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return String(dateVal);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildTimetableHtml(timetable) {
  const matchedPapers = Array.isArray(timetable.matchedPapers) ? timetable.matchedPapers : [];
  const unmatched = Array.isArray(timetable.unmatchedPapers) ? timetable.unmatchedPapers : [];
  const sources = Array.isArray(timetable.sourceDatesheets) ? timetable.sourceDatesheets : [];
  const fontCss = getEmbeddedFontFacesCss();

  const matchedRowsHtml = matchedPapers.length === 0
    ? `<tr><td colspan="6" style="padding:14px;text-align:center;font-weight:700;">No matched examinations found.</td></tr>`
    : matchedPapers
        .map((p, i) => {
          const rowBg = p.isNextUpcoming ? '#FFD426' : i % 2 === 0 ? '#FFFFFF' : '#F2F1EC';
          const statusLabel = p.isNextUpcoming ? 'NEXT EXAM' : p.status || 'Upcoming';
          const semLabel = p.semester ? `Sem ${escapeHtml(p.semester)}` : '—';
          const typeLabel = escapeHtml(p.paperType || p.examinationType || 'Theory');
          const startT = escapeHtml(p.startTime || p.examinationStartTime || '');
          const endT = escapeHtml(p.endTime || p.examinationEndTime || '');
          return `
            <tr style="background:${rowBg};page-break-inside:avoid;">
              <td>
                <div style="font-weight:700;">${escapeHtml(formatDate(p.examinationDate))}</div>
                <div style="font-size:10px;text-transform:uppercase;color:#333;">${escapeHtml(p.examinationDay || '')}</div>
              </td>
              <td style="font-family:monospace;font-weight:700;">${escapeHtml(p.paperCode || '—')}</td>
              <td class="hindi-text" style="font-weight:700;">${escapeHtml(p.subjectName || p.paperName || '—')}</td>
              <td>
                <div style="font-weight:700;">${semLabel}</div>
                <div style="font-size:10px;color:#333;">${typeLabel}</div>
              </td>
              <td style="font-family:monospace;font-weight:700;">${startT}${endT ? ` – ${endT}` : ''}</td>
              <td style="font-weight:700;text-transform:uppercase;font-size:10px;">${escapeHtml(statusLabel)}</td>
            </tr>
          `;
        })
        .join('');

  const unmatchedHtml =
    unmatched.length === 0
      ? ''
      : `
        <div class="section-box" style="margin-top:16px;">
          <div class="section-title" style="background:#F45145;color:#FFFFFF;">
            UNMATCHED PAPERS (${unmatched.length}) — PLEASE CHECK OFFICIAL DU DATESHEET
          </div>
          <table class="data-table">
            <thead>
              <tr style="background:#F2F1EC;">
                <th style="width:110px;">PAPER CODE</th>
                <th>SUBJECT</th>
                <th style="width:70px;">SEM</th>
                <th style="width:210px;">STATUS</th>
              </tr>
            </thead>
            <tbody>
              ${unmatched
                .map(
                  (u) => `
                <tr style="background:#FFFFFF;page-break-inside:avoid;">
                  <td style="font-family:monospace;font-weight:700;">${escapeHtml(u.paperCode)}</td>
                  <td class="hindi-text" style="font-weight:700;">${escapeHtml(u.subjectName || u.paperName || '')}</td>
                  <td style="font-weight:700;">${u.semester ? escapeHtml(u.semester) : '—'}</td>
                  <td style="font-weight:700;color:#B91C1C;font-size:10px;">EXAM DATE NOT FOUND – PLEASE CHECK WITH THE OFFICIAL DU DATE SHEET.</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

  const sourcesHtml =
    sources.length === 0
      ? `<p style="font-size:11px;margin:4px 0 0;">No matching published datesheets linked.</p>`
      : `<ul style="margin:6px 0 0;padding-left:18px;font-size:11px;">
          ${sources
            .map(
              (s) =>
                `<li style="margin-bottom:3px;"><strong>${escapeHtml(s.title)}</strong> (Rev ${escapeHtml(
                  s.revisionNumber || 1
                )}, Last Updated: ${escapeHtml(formatDate(s.lastUpdated))})</li>`
            )
            .join('')}
        </ul>`;

  return `<!doctype html>
<html lang="hi">
<head>
  <meta charset="UTF-8" />
  <style>
    ${fontCss}
    @page {
      size: A4;
      margin: 14mm 12mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Noto Sans Devanagari', 'Kohinoor Devanagari', Arial, sans-serif;
      color: #000000;
      font-size: 12px;
      line-height: 1.45;
      background: #FFFFFF;
    }
    .hindi-text {
      font-family: 'Noto Sans Devanagari', 'Kohinoor Devanagari', sans-serif;
    }
    .hero-banner {
      background: #FFD426;
      border: 3px solid #000000;
      box-shadow: 5px 5px 0 #000000;
      padding: 14px 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px 16px;
      background: #F2F1EC;
      border: 2.5px solid #000000;
      padding: 10px 14px;
      margin-bottom: 16px;
      font-size: 11px;
    }
    .section-box {
      border: 2.5px solid #000000;
    }
    .section-title {
      padding: 7px 10px;
      font-weight: 700;
      font-size: 11px;
      text-transform: uppercase;
      border-bottom: 2.5px solid #000000;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    .data-table th, .data-table td {
      border: 1.5px solid #000000;
      padding: 7px 8px;
      text-align: left;
      vertical-align: top;
    }
    .data-table thead th {
      background: #B88AF5;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 10px;
    }
    .sources-box {
      margin-top: 16px;
      border: 2px solid #000000;
      background: #F2F1EC;
      padding: 10px 12px;
    }
  </style>
</head>
<body>
  <header class="hero-banner">
    <div>
      <div style="font-size:20px;font-weight:700;letter-spacing:-0.01em;">DU EXAM TRACKER</div>
      <div style="font-size:10px;font-weight:700;letter-spacing:0.06em;">UNIVERSITY OF DELHI • PERSONALIZED TIMETABLE</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:12px;font-weight:700;">VERIFIED SCHEDULE</div>
      <div style="font-size:10px;">Generated: ${escapeHtml(formatDate(new Date()))}</div>
    </div>
  </header>

  <section class="meta-grid">
    <div><strong>COURSE:</strong> ${escapeHtml(timetable.course || 'Not Specified')}</div>
    <div><strong>SEMESTER:</strong> ${escapeHtml(timetable.semester || 'Not Specified')}</div>
    <div><strong>SESSION:</strong> ${escapeHtml(timetable.examinationSession || 'Not Specified')}</div>
    <div><strong>PAPERS MATCHED:</strong> ${escapeHtml(timetable.matchedCount ?? 0)} / ${escapeHtml(timetable.totalPapers ?? 0)}</div>
  </section>

  <section class="section-box">
    <table class="data-table">
      <thead>
        <tr>
          <th style="width:92px;">DATE &amp; DAY</th>
          <th style="width:92px;">PAPER CODE</th>
          <th>SUBJECT</th>
          <th style="width:74px;">SEM / TYPE</th>
          <th style="width:118px;">TIME</th>
          <th style="width:78px;">STATUS</th>
        </tr>
      </thead>
      <tbody>
        ${matchedRowsHtml}
      </tbody>
    </table>
  </section>

  ${unmatchedHtml}

  <footer class="sources-box">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;">SOURCE OFFICIAL DATESHEETS</div>
    ${sourcesHtml}
  </footer>
</body>
</html>`;
}

async function generateTimetablePdfWithPuppeteer(timetable) {
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    throw new Error('No Chrome/Chromium executable found for HTML-to-PDF rendering.');
  }

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  try {
    const page = await browser.newPage();
    const html = buildTimetableHtml(timetable);
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const pdfUint8 = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true
    });
    return Buffer.from(pdfUint8);
  } finally {
    await browser.close();
  }
}

/* ============================================================================
 * Pure-Node Unicode PDFKit Renderer (Works identically on Render, Linux & Mac)
 * Supports full Hindi Devanagari + English mixed scripts via embedded fonts
 * ============================================================================ */

function registerUnicodeFonts(doc) {
  const registry = {
    hasUnicodeFonts: false,
    fontMaps: {}
  };

  const candidates = [
    ['DevRegular', DEVANAGARI_400_WOFF],
    ['DevBold', DEVANAGARI_700_WOFF],
    ['LatRegular', DEVANAGARI_LATIN_400_WOFF],
    ['LatBold', DEVANAGARI_LATIN_700_WOFF],
    ['LatExtRegular', DEVANAGARI_LATIN_EXT_400_WOFF],
    ['LatExtBold', DEVANAGARI_LATIN_EXT_700_WOFF]
  ];

  for (const [alias, filePath] of candidates) {
    if (fs.existsSync(filePath)) {
      doc.registerFont(alias, filePath);
      doc.font(alias);
      if (doc._font && doc._font.font) {
        registry.fontMaps[alias] = doc._font.font;
      }
    }
  }

  registry.hasUnicodeFonts = Boolean(registry.fontMaps.DevRegular && registry.fontMaps.LatRegular);
  return registry;
}

function pickFontAlias(registry, char, bold) {
  if (!registry.hasUnicodeFonts) {
    return bold ? 'Helvetica-Bold' : 'Helvetica';
  }

  const cp = char.codePointAt(0);
  const devAlias = bold && registry.fontMaps.DevBold ? 'DevBold' : 'DevRegular';
  const latAlias = bold && registry.fontMaps.LatBold ? 'LatBold' : 'LatRegular';
  const latExtAlias = bold && registry.fontMaps.LatExtBold ? 'LatExtBold' : 'LatExtRegular';

  // Route Devanagari block & joiners cleanly to Devanagari font
  if ((cp >= 0x0900 && cp <= 0x097f) || cp === 0x200c || cp === 0x200d) {
    if (registry.fontMaps[devAlias]?.hasGlyphForCodePoint(cp)) return devAlias;
  }

  if (registry.fontMaps[latAlias]?.hasGlyphForCodePoint(cp)) {
    return latAlias;
  }
  if (registry.fontMaps[devAlias]?.hasGlyphForCodePoint(cp)) {
    return devAlias;
  }
  if (registry.fontMaps[latExtAlias]?.hasGlyphForCodePoint(cp)) {
    return latExtAlias;
  }
  return bold ? 'Helvetica-Bold' : 'Helvetica';
}

function segmentUnicodeRuns(registry, text, bold) {
  const str = String(text ?? '');
  if (!str) return [];

  const runs = [];
  let currentFont = null;
  let currentText = '';

  for (const ch of str) {
    const fontAlias = pickFontAlias(registry, ch, bold);
    if (fontAlias !== currentFont) {
      if (currentText) {
        runs.push({ font: currentFont, text: currentText });
      }
      currentFont = fontAlias;
      currentText = ch;
    } else {
      currentText += ch;
    }
  }
  if (currentText) {
    runs.push({ font: currentFont, text: currentText });
  }
  return runs;
}

function measureMixedWidth(doc, registry, text, fontSize, bold) {
  const runs = segmentUnicodeRuns(registry, text, bold);
  let total = 0;
  for (const run of runs) {
    doc.font(run.font).fontSize(fontSize);
    total += doc.widthOfString(run.text);
  }
  return total;
}

function wrapMixedLines(doc, registry, rawText, maxWidth, fontSize, bold) {
  const str = String(rawText ?? '');
  if (!str) return [''];
  const safeMaxWidth = Math.max(maxWidth, 20);
  const paragraphs = str.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/).filter((t) => t.length > 0);
    let currentLine = '';

    for (const token of words) {
      const candidate = currentLine ? `${currentLine}${token}` : token.trimStart();
      if (!candidate) continue;

      if (measureMixedWidth(doc, registry, candidate, fontSize, bold) <= safeMaxWidth) {
        currentLine = candidate;
      } else if (currentLine && token.trim() === '') {
        // Skip trailing whitespace at line wrap
        lines.push(currentLine.trimEnd());
        currentLine = '';
      } else if (currentLine) {
        lines.push(currentLine.trimEnd());
        const trimmed = token.trimStart();
        if (measureMixedWidth(doc, registry, trimmed, fontSize, bold) <= safeMaxWidth) {
          currentLine = trimmed;
        } else {
          // Force-wrap overly long unbroken token (e.g. long code/URL)
          let chunk = '';
          for (const ch of trimmed) {
            if (chunk && measureMixedWidth(doc, registry, chunk + ch, fontSize, bold) > safeMaxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        }
      } else {
        // Single long token on empty line
        let chunk = '';
        for (const ch of token.trimStart()) {
          if (chunk && measureMixedWidth(doc, registry, chunk + ch, fontSize, bold) > safeMaxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        currentLine = chunk;
      }
    }

    if (currentLine) {
      lines.push(currentLine.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}

function drawMixedText(doc, registry, text, x, y, options = {}) {
  const {
    width = 300,
    fontSize = 9,
    bold = false,
    color = '#000000',
    lineGap = 2.5,
    align = 'left'
  } = options;

  const lines = wrapMixedLines(doc, registry, text, width, fontSize, bold);
  const lineHeight = fontSize * 1.32 + lineGap;

  doc.save();
  doc.fillColor(color);

  lines.forEach((line, idx) => {
    const lineY = y + idx * lineHeight;
    let cursorX = x;
    if (align === 'right' || align === 'center') {
      const lineW = measureMixedWidth(doc, registry, line, fontSize, bold);
      cursorX = align === 'right' ? x + width - lineW : x + Math.max(0, (width - lineW) / 2);
    }
    const runs = segmentUnicodeRuns(registry, line, bold);
    for (const run of runs) {
      doc.font(run.font).fontSize(fontSize);
      doc.text(run.text, cursorX, lineY, { lineBreak: false });
      cursorX += doc.widthOfString(run.text);
    }
  });

  doc.restore();
  return lines.length * lineHeight;
}

function measureMixedHeight(doc, registry, text, width, fontSize = 9, bold = false, lineGap = 2.5) {
  const lines = wrapMixedLines(doc, registry, text, width, fontSize, bold);
  const lineHeight = fontSize * 1.32 + lineGap;
  return lines.length * lineHeight;
}

function drawNeoBanner(doc, registry, { x, width, y, title, subtitle, rightTitle, rightSubtitle }) {
  const bannerHeight = 60;
  doc.save();
  doc.rect(x + 3, y + 3, width, bannerHeight).fill('#000000');
  doc.rect(x, y, width, bannerHeight).fillAndStroke('#FFD426', '#000000');
  doc.lineWidth(2).rect(x, y, width, bannerHeight).stroke('#000000');
  doc.restore();

  drawMixedText(doc, registry, title, x + 12, y + 11, {
    width: width * 0.62,
    fontSize: 16,
    bold: true
  });
  drawMixedText(doc, registry, subtitle, x + 12, y + 35, {
    width: width * 0.62,
    fontSize: 8.5,
    bold: true
  });

  drawMixedText(doc, registry, rightTitle, x + width * 0.62, y + 14, {
    width: width * 0.38 - 12,
    fontSize: 10,
    bold: true,
    align: 'right'
  });
  drawMixedText(doc, registry, rightSubtitle, x + width * 0.62, y + 32, {
    width: width * 0.38 - 12,
    fontSize: 8.5,
    bold: false,
    align: 'right'
  });

  return y + bannerHeight + 12;
}

function drawMetaBox(doc, registry, { x, width, y, items }) {
  const colW = (width - 24) / 2;
  const rows = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push([items[i], items[i + 1] || null]);
  }

  let contentHeight = 14;
  const rowHeights = rows.map(([left, right]) => {
    const hLeft = measureMixedHeight(doc, registry, `${left.label}: ${left.value}`, colW, 8.8, false, 1.5);
    const hRight = right
      ? measureMixedHeight(doc, registry, `${right.label}: ${right.value}`, colW, 8.8, false, 1.5)
      : 0;
    const h = Math.max(hLeft, hRight, 13) + 4;
    contentHeight += h;
    return h;
  });

  doc.save();
  doc.rect(x, y, width, contentHeight).fillAndStroke('#F2F1EC', '#000000');
  doc.lineWidth(1.5).rect(x, y, width, contentHeight).stroke('#000000');
  doc.restore();

  let cursorY = y + 8;
  rows.forEach(([left, right], idx) => {
    drawMixedText(doc, registry, `${left.label}: ${left.value}`, x + 10, cursorY, {
      width: colW,
      fontSize: 8.8,
      bold: true,
      lineGap: 1.5
    });
    if (right) {
      drawMixedText(doc, registry, `${right.label}: ${right.value}`, x + 14 + colW, cursorY, {
        width: colW,
        fontSize: 8.8,
        bold: true,
        lineGap: 1.5
      });
    }
    cursorY += rowHeights[idx];
  });

  return y + contentHeight + 14;
}

function drawTableSection({
  doc,
  registry,
  startX,
  totalWidth,
  startY,
  columns,
  rows,
  headerBg = '#B88AF5',
  headerTextColor = '#000000',
  sectionBanner = null,
  bottomLimit = 778
}) {
  let y = startY;
  const padX = 6;
  const padY = 6;

  const drawHeader = () => {
    if (sectionBanner) {
      const bannerH = 22;
      doc.save();
      doc.rect(startX, y, totalWidth, bannerH).fillAndStroke(sectionBanner.bg || '#F45145', '#000000');
      doc.lineWidth(1.5).rect(startX, y, totalWidth, bannerH).stroke('#000000');
      doc.restore();
      drawMixedText(doc, registry, sectionBanner.title, startX + 8, y + 6, {
        width: totalWidth - 16,
        fontSize: 9,
        bold: true,
        color: sectionBanner.color || '#FFFFFF'
      });
      y += bannerH;
    }

    const headerH = 22;
    let colX = startX;
    doc.save();
    doc.lineWidth(1.2);
    for (const col of columns) {
      doc.rect(colX, y, col.width, headerH).fillAndStroke(headerBg, '#000000');
      drawMixedText(doc, registry, col.label, colX + padX, y + 6, {
        width: col.width - padX * 2,
        fontSize: 8,
        bold: true,
        color: headerTextColor
      });
      colX += col.width;
    }
    doc.restore();
    y += headerH;
  };

  if (y + (sectionBanner ? 64 : 44) > bottomLimit) {
    doc.addPage();
    y = 40;
  }
  drawHeader();

  rows.forEach((row) => {
    const cellHeights = columns.map((col) => {
      const cell = row.cells[col.key] || {};
      const primaryH = measureMixedHeight(
        doc,
        registry,
        cell.text || '—',
        col.width - padX * 2,
        cell.fontSize || 8.5,
        Boolean(cell.bold),
        1.5
      );
      const subH = cell.subText
        ? measureMixedHeight(doc, registry, cell.subText, col.width - padX * 2, 7.5, false, 1.2) + 2
        : 0;
      return primaryH + subH;
    });
    const rowH = Math.max(...cellHeights, 16) + padY * 2;

    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = 40;
      drawHeader();
    }

    let colX = startX;
    for (const col of columns) {
      const cell = row.cells[col.key] || {};
      doc.save();
      doc.lineWidth(1).rect(colX, y, col.width, rowH).fillAndStroke(row.bg || '#FFFFFF', '#000000');
      doc.restore();

      const drawnPrimaryH = drawMixedText(doc, registry, cell.text || '—', colX + padX, y + padY, {
        width: col.width - padX * 2,
        fontSize: cell.fontSize || 8.5,
        bold: Boolean(cell.bold),
        color: cell.color || '#000000',
        lineGap: 1.5
      });

      if (cell.subText) {
        drawMixedText(doc, registry, cell.subText, colX + padX, y + padY + drawnPrimaryH + 1.5, {
          width: col.width - padX * 2,
          fontSize: 7.5,
          bold: false,
          color: cell.subColor || '#333333',
          lineGap: 1.2
        });
      }
      colX += col.width;
    }
    y += rowH;
  });

  return y + 14;
}

function addPageNumbers(doc, registry, footerLabel) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    drawMixedText(
      doc,
      registry,
      `${footerLabel} • Page ${i + 1} of ${range.count}`,
      36,
      804,
      { width: 523, fontSize: 7.8, bold: false, color: '#444444', align: 'center' }
    );
  }
}

function generateTimetablePdfWithPdfKit(timetable) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 36, size: 'A4', bufferPages: true });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const registry = registerUnicodeFonts(doc);
      const startX = 36;
      const totalWidth = 523.28; // A4 (595.28) - 72
      const matchedPapers = Array.isArray(timetable?.matchedPapers) ? timetable.matchedPapers : [];
      const unmatched = Array.isArray(timetable?.unmatchedPapers) ? timetable.unmatchedPapers : [];
      const sources = Array.isArray(timetable?.sourceDatesheets) ? timetable.sourceDatesheets : [];

      let y = drawNeoBanner(doc, registry, {
        x: startX,
        width: totalWidth,
        y: 36,
        title: 'DU EXAM TRACKER',
        subtitle: 'UNIVERSITY OF DELHI • PERSONALIZED TIMETABLE',
        rightTitle: 'VERIFIED SCHEDULE',
        rightSubtitle: `Generated: ${formatDate(new Date())}`
      });

      y = drawMetaBox(doc, registry, {
        x: startX,
        width: totalWidth,
        y,
        items: [
          { label: 'COURSE', value: timetable?.course || 'Not Specified' },
          { label: 'SEMESTER', value: timetable?.semester || 'Not Specified' },
          { label: 'SESSION', value: timetable?.examinationSession || 'Not Specified' },
          {
            label: 'PAPERS MATCHED',
            value: `${timetable?.matchedCount ?? matchedPapers.length} / ${
              timetable?.totalPapers ?? matchedPapers.length + unmatched.length
            }`
          }
        ]
      });

      if (timetable?.hasConflicts) {
        const alertText =
          'CONFLICT DETECTED: At least one paper code appears across multiple official datesheets with different dates/timings. Verify with your department.';
        const alertH = measureMixedHeight(doc, registry, alertText, totalWidth - 16, 8.5, true) + 14;
        doc.save();
        doc.rect(startX, y, totalWidth, alertH).fillAndStroke('#F45145', '#000000');
        doc.restore();
        drawMixedText(doc, registry, alertText, startX + 8, y + 7, {
          width: totalWidth - 16,
          fontSize: 8.5,
          bold: true,
          color: '#FFFFFF'
        });
        y += alertH + 12;
      }

      const matchedColumns = [
        { key: 'date', label: 'DATE & DAY', width: 78 },
        { key: 'code', label: 'PAPER CODE', width: 74 },
        { key: 'subject', label: 'SUBJECT', width: 159.28 },
        { key: 'semType', label: 'SEM / TYPE', width: 58 },
        { key: 'time', label: 'TIMING', width: 96 },
        { key: 'status', label: 'STATUS', width: 58 }
      ];

      const matchedRows =
        matchedPapers.length === 0
          ? [
              {
                bg: '#FFFFFF',
                cells: {
                  date: { text: '—' },
                  code: { text: '—' },
                  subject: {
                    text:
                      unmatched.length > 0
                        ? 'No matched datesheets found for the selected course/session. See Unmatched Papers below.'
                        : 'No matched examinations found.',
                    bold: true
                  },
                  semType: { text: '—' },
                  time: { text: '—' },
                  status: { text: 'INFO', bold: true }
                }
              }
            ]
          : matchedPapers.map((p, idx) => {
              const bg = p.isNextUpcoming ? '#FFD426' : idx % 2 === 0 ? '#FFFFFF' : '#F2F1EC';
              const statusLabel = p.hasConflict
                ? 'CONFLICT'
                : p.isNextUpcoming
                ? 'NEXT EXAM'
                : p.status || 'Upcoming';
              const startT = p.startTime || p.examinationStartTime || '';
              const endT = p.endTime || p.examinationEndTime || '';
              return {
                bg,
                cells: {
                  date: {
                    text: formatDate(p.examinationDate),
                    subText: String(p.examinationDay || '').toUpperCase(),
                    bold: true
                  },
                  code: { text: p.paperCode || '—', bold: true },
                  subject: {
                    text: p.subjectName || p.paperName || '—',
                    subText: p.sourceDatesheet?.title ? `Source: ${p.sourceDatesheet.title}` : '',
                    bold: true
                  },
                  semType: {
                    text: p.semester ? `Sem ${p.semester}` : '—',
                    subText: p.paperType || p.examinationType || 'Theory',
                    bold: true
                  },
                  time: {
                    text: `${startT}${endT ? ` – ${endT}` : ''}` || '—',
                    bold: true,
                    fontSize: 8
                  },
                  status: {
                    text: String(statusLabel).toUpperCase(),
                    bold: true,
                    fontSize: 7.5
                  }
                }
              };
            });

      y = drawTableSection({
        doc,
        registry,
        startX,
        totalWidth,
        startY: y,
        columns: matchedColumns,
        rows: matchedRows,
        headerBg: '#B88AF5'
      });

      if (unmatched.length > 0) {
        const unmatchedCols = [
          { key: 'code', label: 'PAPER CODE', width: 86 },
          { key: 'subject', label: 'SUBJECT', width: 223.28 },
          { key: 'sem', label: 'SEM / TYPE', width: 64 },
          { key: 'status', label: 'STATUS', width: 150 }
        ];
        const unmatchedRows = unmatched.map((u, idx) => ({
          bg: idx % 2 === 0 ? '#FFFFFF' : '#F2F1EC',
          cells: {
            code: { text: u.paperCode || '—', bold: true },
            subject: { text: u.subjectName || u.paperName || '—', bold: true },
            sem: {
              text: u.semester ? `Sem ${u.semester}` : '—',
              subText: u.paperType || '',
              bold: true
            },
            status: {
              text: u.message || 'EXAM DATE NOT FOUND – CHECK OFFICIAL DU DATESHEET.',
              bold: true,
              fontSize: 7.5,
              color: '#B91C1C'
            }
          }
        }));

        y = drawTableSection({
          doc,
          registry,
          startX,
          totalWidth,
          startY: y,
          columns: unmatchedCols,
          rows: unmatchedRows,
          headerBg: '#F2F1EC',
          sectionBanner: {
            bg: '#F45145',
            color: '#FFFFFF',
            title: `UNMATCHED PAPERS (${unmatched.length}) — PLEASE CHECK OFFICIAL DU DATESHEET`
          }
        });
      }

      // Source Official Datesheets Box
      const sourceLines =
        sources.length === 0
          ? ['No matching published datesheets linked.']
          : sources.map(
              (s) =>
                `• ${s.title} (Rev #${s.revisionNumber || 1}, Updated: ${formatDate(s.lastUpdated)})`
            );
      const sourceBoxH =
        24 +
        sourceLines.reduce(
          (acc, line) => acc + measureMixedHeight(doc, registry, line, totalWidth - 20, 8.2, false, 1.5) + 3,
          0
        ) +
        6;

      if (y + sourceBoxH > 778) {
        doc.addPage();
        y = 40;
      }

      doc.save();
      doc.rect(startX, y, totalWidth, sourceBoxH).fillAndStroke('#F2F1EC', '#000000');
      doc.lineWidth(1.5).rect(startX, y, totalWidth, sourceBoxH).stroke('#000000');
      doc.restore();

      drawMixedText(doc, registry, 'SOURCE OFFICIAL DATESHEETS USED', startX + 10, y + 8, {
        width: totalWidth - 20,
        fontSize: 8.8,
        bold: true
      });
      let srcY = y + 24;
      for (const line of sourceLines) {
        const h = drawMixedText(doc, registry, line, startX + 10, srcY, {
          width: totalWidth - 20,
          fontSize: 8.2,
          bold: false,
          lineGap: 1.5
        });
        srcY += h + 3;
      }

      addPageNumbers(doc, registry, 'DU Exam Tracker • Personalized Timetable');
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function generateDatesheetPdfBuffer(datesheet, examinations = []) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 36, size: 'A4', bufferPages: true });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const registry = registerUnicodeFonts(doc);
      const startX = 36;
      const totalWidth = 523.28;
      const courseName =
        datesheet?.courseId?.courseName || datesheet?.course || 'Delhi University';

      let y = drawNeoBanner(doc, registry, {
        x: startX,
        width: totalWidth,
        y: 36,
        title: String(datesheet?.university || 'University of Delhi').toUpperCase(),
        subtitle: `${courseName} • OFFICIAL EXAMINATION DATESHEET`,
        rightTitle: datesheet?.isRevised
          ? `REVISED (REV #${datesheet.revisionNumber || 2})`
          : 'OFFICIAL SCHEDULE',
        rightSubtitle: `Updated: ${formatDate(datesheet?.lastUpdated || datesheet?.publicationDate)}`
      });

      const titleH = measureMixedHeight(
        doc,
        registry,
        datesheet?.title || 'Official Datesheet',
        totalWidth - 20,
        11,
        true
      );
      doc.save();
      doc.rect(startX, y, totalWidth, titleH + 14).fillAndStroke('#FFFFFF', '#000000');
      doc.lineWidth(1.5).rect(startX, y, totalWidth, titleH + 14).stroke('#000000');
      doc.restore();
      drawMixedText(doc, registry, datesheet?.title || 'Official Datesheet', startX + 10, y + 7, {
        width: totalWidth - 20,
        fontSize: 11,
        bold: true
      });
      y += titleH + 22;

      y = drawMetaBox(doc, registry, {
        x: startX,
        width: totalWidth,
        y,
        items: [
          { label: 'COURSE', value: courseName },
          { label: 'SEMESTER(S)', value: datesheet?.semester || 'All Semesters' },
          { label: 'SESSION', value: datesheet?.examinationSession || '—' },
          { label: 'ACADEMIC YEAR', value: datesheet?.academicYear || '—' },
          {
            label: 'CATEGORIES',
            value:
              Array.isArray(datesheet?.studentCategories) && datesheet.studentCategories.length > 0
                ? datesheet.studentCategories.join(', ')
                : datesheet?.studentCategory || 'Regular'
          },
          { label: 'EXAM TYPE', value: datesheet?.examinationType || 'Theory' }
        ]
      });

      const columns = [
        { key: 'date', label: 'DATE & DAY', width: 78 },
        { key: 'time', label: 'TIME', width: 98 },
        { key: 'sem', label: 'SEM', width: 38 },
        { key: 'code', label: 'PAPER CODE', width: 76 },
        { key: 'subject', label: 'SUBJECT / DESCRIPTION', width: 177.28 },
        { key: 'type', label: 'TYPE', width: 56 }
      ];

      const rows =
        examinations.length === 0
          ? [
              {
                bg: '#FFFFFF',
                cells: {
                  date: { text: '—' },
                  time: { text: '—' },
                  sem: { text: '—' },
                  code: { text: '—' },
                  subject: { text: 'No examination entries recorded in database.', bold: true },
                  type: { text: '—' }
                }
              }
            ]
          : examinations.map((ex, idx) => ({
              bg: idx % 2 === 0 ? '#FFFFFF' : '#F2F1EC',
              cells: {
                date: {
                  text: formatDate(ex.examinationDate),
                  subText: String(ex.examinationDay || '').toUpperCase(),
                  bold: true
                },
                time: {
                  text: `${ex.startTime || ex.examinationStartTime || ''} – ${
                    ex.endTime || ex.examinationEndTime || ''
                  }`,
                  subText: ex.session || '',
                  bold: true,
                  fontSize: 8
                },
                sem: { text: ex.semester ? String(ex.semester) : '—', bold: true },
                code: { text: ex.paperCode || '—', bold: true },
                subject: {
                  text: ex.description || ex.subjectName || '—',
                  subText: ex.subject || '',
                  bold: true
                },
                type: { text: ex.paperType || ex.examinationType || 'Theory', bold: true, fontSize: 7.5 }
              }
            }));

      y = drawTableSection({
        doc,
        registry,
        startX,
        totalWidth,
        startY: y,
        columns,
        rows,
        headerBg: '#B88AF5'
      });

      const notes = Array.isArray(datesheet?.documentNotes) ? datesheet.documentNotes.filter(Boolean) : [];
      if (notes.length > 0) {
        const notesHeight =
          24 +
          notes.reduce(
            (acc, n) => acc + measureMixedHeight(doc, registry, `• ${n}`, totalWidth - 20, 8.2, false, 1.5) + 4,
            0
          ) +
          6;

        if (y + notesHeight > 778) {
          doc.addPage();
          y = 40;
        }

        doc.save();
        doc.rect(startX, y, totalWidth, notesHeight).fillAndStroke('#FFF4B8', '#000000');
        doc.lineWidth(1.5).rect(startX, y, totalWidth, notesHeight).stroke('#000000');
        doc.restore();

        drawMixedText(doc, registry, 'IMPORTANT NOTES & INSTRUCTIONS', startX + 10, y + 8, {
          width: totalWidth - 20,
          fontSize: 8.8,
          bold: true
        });
        let noteY = y + 24;
        for (const note of notes) {
          const h = drawMixedText(doc, registry, `• ${note}`, startX + 10, noteY, {
            width: totalWidth - 20,
            fontSize: 8.2,
            bold: false,
            lineGap: 1.5
          });
          noteY += h + 4;
        }
      }

      addPageNumbers(doc, registry, 'University of Delhi • DU Exam Tracker');
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

async function generateTimetablePdfBuffer(timetable) {
  const chromePath = process.env.USE_PDFKIT_ONLY === 'true' ? '' : findChromeExecutable();
  if (chromePath) {
    try {
      return await generateTimetablePdfWithPuppeteer(timetable);
    } catch (err) {
      console.warn('[PDFGenerator] Puppeteer rendering failed, falling back to Unicode PDFKit:', err.message);
    }
  }
  return generateTimetablePdfWithPdfKit(timetable);
}

function writeSampleDatesheetPdf({ filePath, title, courseName, semester, session, entries }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    const registry = registerUnicodeFonts(doc);
    let y = 40;
    y += drawMixedText(doc, registry, 'UNIVERSITY OF DELHI — EXAMINATION BRANCH', 40, y, {
      width: 515,
      fontSize: 15,
      bold: true,
      align: 'center'
    }) + 4;
    y += drawMixedText(doc, registry, title, 40, y, {
      width: 515,
      fontSize: 12,
      bold: true,
      align: 'center'
    }) + 4;
    y += drawMixedText(doc, registry, `Course: ${courseName}   |   ${semester}   |   Session: ${session}`, 40, y, {
      width: 515,
      fontSize: 10,
      bold: false,
      align: 'center'
    }) + 14;

    y += drawMixedText(doc, registry, 'DATE | DAY | TIME | PAPER CODE | SUBJECT NAME', 40, y, {
      width: 515,
      fontSize: 9,
      bold: true
    }) + 4;
    doc.moveTo(40, y).lineTo(555, y).stroke();
    y += 8;

    for (const e of entries) {
      const d = new Date(e.examinationDate);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      const rowText = `${dd}.${mm}.${yyyy}  ${e.examinationDay}  ${e.examinationStartTime} - ${e.examinationEndTime}  ${e.paperCode}  ${e.subjectName}`;
      y += drawMixedText(doc, registry, rowText, 40, y, {
        width: 515,
        fontSize: 9,
        bold: false
      }) + 5;
      if (y > 760) {
        doc.addPage();
        y = 40;
      }
    }

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

module.exports = {
  generateTimetablePdfBuffer,
  generateTimetablePdfWithPdfKit,
  generateDatesheetPdfBuffer,
  buildTimetableHtml,
  writeSampleDatesheetPdf
};
