const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const puppeteer = require('puppeteer-core');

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
      <div style="font-size:10px;font-weight:700;letter-spacing:0.06em;">YOUR EXAMS. YOUR DATES. ALL IN ONE PLACE.</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:12px;font-weight:700;">PERSONALIZED TIMETABLE</div>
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

function generateTimetablePdfBufferFallback(timetable) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(18).text('DU EXAM TRACKER — PERSONALIZED TIMETABLE');
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(10).text(
      `Course: ${timetable.course || '—'} | Semester: ${timetable.semester || '—'} | Session: ${timetable.examinationSession || '—'}`
    );
    doc.moveDown(1);
    for (const p of timetable.matchedPapers || []) {
      doc.text(`${formatDate(p.examinationDate)} | ${p.paperCode} | ${p.subjectName} | ${p.examinationStartTime}`);
    }
    doc.end();
  });
}

async function generateTimetablePdfBuffer(timetable) {
  const chromePath = findChromeExecutable();
  if (chromePath) {
    return generateTimetablePdfWithPuppeteer(timetable);
  }
  return generateTimetablePdfBufferFallback(timetable);
}

function writeSampleDatesheetPdf({ filePath, title, courseName, semester, session, entries }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    doc.font('Helvetica-Bold').fontSize(15).text('UNIVERSITY OF DELHI — EXAMINATION BRANCH', { align: 'center' });
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(12).text(title, { align: 'center' });
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10).text(
      `Course: ${courseName}   |   ${semester}   |   Session: ${session}`,
      { align: 'center' }
    );
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(9).text(
      'DATE | DAY | TIME | PAPER CODE | SUBJECT NAME'
    );
    doc.moveTo(40, doc.y + 4).lineTo(555, doc.y + 4).stroke();
    doc.moveDown(0.8);

    doc.font('Helvetica').fontSize(9);
    for (const e of entries) {
      const d = new Date(e.examinationDate);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      doc.text(
        `${dd}.${mm}.${yyyy}  ${e.examinationDay}  ${e.examinationStartTime} - ${e.examinationEndTime}  ${e.paperCode}  ${e.subjectName}`
      );
      doc.moveDown(0.4);
    }

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

module.exports = {
  generateTimetablePdfBuffer,
  buildTimetableHtml,
  writeSampleDatesheetPdf
};
