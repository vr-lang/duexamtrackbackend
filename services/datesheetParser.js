const fs = require('fs/promises');
const { extractPdfCoordinatesFromBuffer } = require('./pdfCoordinateExtractor');
const { extractOcrCoordinatesFromBuffer } = require('./ocrDatesheetExtractor');
const { validateDatesheetExtraction } = require('./datesheetValidator');
const {
  hasDevanagari,
  hasCorruptedDevanagari,
  repairMojibakeText,
  recoverHindiCellsWithOcr
} = require('./hindiOcrService');
const {
  ROMAN_TO_NUM,
  normalizePaperCode,
  parseSemesterNumber,
  parseFlexibleDate,
  toIsoDateString,
  normalize12HourTime,
  getDayName
} = require('../utils/normalize');

const MIN_SELECTABLE_TEXT_CHARS = 100;
const PAPER_CODE_TOKEN_REGEX = /\b([A-Z]{1,6}-\d{2,6}[A-Z0-9-]*|\d{7,12}|[A-Z]{2,5}\d{3,6})\b/;

function groupPageItemsIntoLines(items, yTolerance = 4.5) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    const pDiff = (a.pageNumber || 1) - (b.pageNumber || 1);
    if (pDiff !== 0) return pDiff;
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > yTolerance) return yDiff;
    return a.x - b.x;
  });

  const lines = [];
  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    if (
      lastLine &&
      (lastLine.pageNumber || 1) === (item.pageNumber || 1) &&
      Math.abs(item.y - lastLine.y) <= yTolerance
    ) {
      lastLine.items.push(item);
      // Keep running average Y
      lastLine.y =
        lastLine.items.reduce((sum, it) => sum + it.y, 0) / lastLine.items.length;
    } else {
      lines.push({
        y: item.y,
        height: item.height || 10,
        pageNumber: item.pageNumber || 1,
        items: [item]
      });
    }
  }

function joinLineItemsSmartly(lineItems) {
  if (!lineItems || lineItems.length === 0) return '';
  let out = lineItems[0].str;
  for (let i = 1; i < lineItems.length; i += 1) {
    const prev = lineItems[i - 1];
    const curr = lineItems[i];
    const prevEnd = prev.x + (prev.width || 0);
    const gap = curr.x - prevEnd;
    // Join tightly abutting glyph chunks (e.g. Devanagari syllables) without spurious spaces
    if (gap <= 1.8 && prev.width > 0) {
      out += curr.str;
    } else {
      out += ` ${curr.str}`;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

  return lines.map((line) => {
    const lineItems = [...line.items].sort((a, b) => a.x - b.x);
    return {
      ...line,
      items: lineItems,
      text: joinLineItemsSmartly(lineItems)
    };
  });
}

function isNoiseLine(text) {
  if (!text) return true;
  if (/^Printed:\s*\d{2}-\d{2}-\d{4}/i.test(text)) return true;
  if (/^\d{1,2}\s*\/\s*\d{1,2}$/.test(text)) return true;
  if (/^Page\s+\d+(\s+of\s+\d+)?$/i.test(text)) return true;
  if (/^Delhi,\s*\d{1,2}\s+[A-Za-z]+\s+\d{4}$/i.test(text)) return true;
  if (/^Controller of Examinations$/i.test(text)) return true;
  return false;
}

const HEADER_WORDS = new Set([
  'DATE',
  'OF',
  'EXAM',
  'START',
  'TIME',
  'SUBJECT',
  'SEMESTER',
  'UNIQUE',
  'PAPER',
  'CODE',
  'DESCRIPTION'
]);

function isTableHeaderLine(text) {
  const words = text
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  const headerWordCount = words.filter((w) => HEADER_WORDS.has(w)).length;
  return headerWordCount === words.length || headerWordCount >= 3;
}

function extractDocumentMetadata(allLines) {
  const headerLines = [];
  for (const line of allLines) {
    if (line.pageNumber > 1) break;
    if (/^DATE\s+OF\s+EXAM\s*:/i.test(line.text)) break;
    headerLines.push(line.text);
  }

  const joined = headerLines.join('\n');
  const university = /UNIVERSITY OF DELHI/i.test(joined) ? 'University of Delhi' : 'University of Delhi';

  let course = '';
  const courseMatch = joined.match(/Date-?Sheet\s+for\s+([^\n]+)/i);
  if (courseMatch) {
    course = courseMatch[1].trim();
  }

  let scheme = '';
  const schemeMatch = joined.match(/\((NEP-UGCF-\d{4}|NEP[^)]*|CBCS|LOCF)\)/i);
  if (schemeMatch) {
    scheme = schemeMatch[1].trim();
  }

  let examinationSession = '';
  const sessMatch =
    joined.match(/Examination\s+([A-Za-z]+\s+20\d{2})/i) ||
    joined.match(/EXAMINATIONS?\s*[—–-]\s*([A-Za-z]+\s+20\d{2})/i);
  if (sessMatch) {
    examinationSession = sessMatch[1]
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .replace(/([A-Za-z]+)/, (m) => m[0].toUpperCase() + m.slice(1).toLowerCase());
  }

  const yearMatch = examinationSession.match(/(20\d{2})/) || joined.match(/(20\d{2})/);
  const academicYear = yearMatch ? yearMatch[1] : '';

  const semSet = new Set();
  const romanSemMatch = joined.match(/\(([IVX,\s/&]+)\s+Semester\)/i);
  if (romanSemMatch) {
    const tokens = romanSemMatch[1].split(/[/,&\s]+/).filter(Boolean);
    for (const tok of tokens) {
      const n = ROMAN_TO_NUM[tok.toUpperCase()];
      if (n) semSet.add(n);
    }
  }
  const semestersCovered = Array.from(semSet).sort((a, b) => a - b);

  const studentCategories = [];
  if (/\bRegular\b/i.test(joined)) studentCategories.push('Regular');
  if (/\bNCWEB\b/i.test(joined)) studentCategories.push('NCWEB');
  if (/\bSOL\b/i.test(joined)) studentCategories.push('SOL');

  return {
    university,
    course,
    scheme,
    examinationSession,
    academicYear,
    semestersCovered,
    studentCategories,
    documentType: 'Official Examination Datesheet'
  };
}

function parseGroupHeaderText(headerText) {
  const clean = headerText.replace(/\s+/g, ' ').trim();

  // DATE OF EXAM: 4TH DECEMBER, 2026 (FRIDAY)
  let examinationDate = '';
  let examinationDay = '';
  const datePartMatch = clean.match(
    /DATE\s+OF\s+EXAM\s*:\s*([^|]+?)(?=\||SESSION:|TIME:|TYPE:|$)/i
  );
  if (datePartMatch) {
    const dateRaw = datePartMatch[1].trim();
    const dayInParens = dateRaw.match(/\(([A-Za-z]+)\)/);
    if (dayInParens) {
      const d = dayInParens[1].trim();
      examinationDay = d[0].toUpperCase() + d.slice(1).toLowerCase();
    }
    const iso = toIsoDateString(dateRaw.replace(/\([^)]*\)/g, '').trim());
    if (iso) {
      examinationDate = iso;
      if (!examinationDay) examinationDay = getDayName(iso);
    }
  }

  // SESSION: EVENING
  let session = '';
  const sessMatch = clean.match(/SESSION\s*:\s*([A-Za-z]+)/i);
  if (sessMatch) {
    session = sessMatch[1].toUpperCase().trim();
  }

  // TIME: 02:30 PM TO 05:30 PM
  let startTime = '';
  let endTime = '';
  const timeMatch = clean.match(
    /TIME\s*:\s*(\d{1,2}[:.]\d{2}\s*(?:AM|PM)?)\s*(?:TO|-|–|—)\s*(\d{1,2}[:.]\d{2}\s*(?:AM|PM))/i
  );
  if (timeMatch) {
    const endPeriod = (timeMatch[2].match(/(AM|PM)/i) || ['', 'PM'])[1].toUpperCase();
    startTime = normalize12HourTime(timeMatch[1], endPeriod);
    endTime = normalize12HourTime(timeMatch[2], endPeriod);
  }

  // TYPE: DISCIPLINE SPECIFIC CORE-13
  let paperType = '';
  const typeMatch = clean.match(/TYPE\s*:\s*(.+)$/i);
  if (typeMatch) {
    paperType = typeMatch[1].trim();
  }

  return {
    examinationDate,
    examinationDay,
    session,
    startTime,
    endTime,
    paperType,
    rawHeader: clean
  };
}

function detectColumnBoundaries(headerLines, pageWidth = 595) {
  const colStarts = {
    date: null,
    time: null,
    subject: null,
    semester: null,
    paperCode: null,
    description: null
  };

  for (const line of headerLines) {
    for (const item of line.items) {
      const upper = item.str.toUpperCase();
      if (colStarts.date === null && upper.includes('DATE')) {
        colStarts.date = item.x;
      } else if (colStarts.time === null && upper.includes('START')) {
        colStarts.time = item.x;
      } else if (colStarts.subject === null && upper.includes('SUBJECT')) {
        colStarts.subject = item.x;
      } else if (colStarts.semester === null && upper.includes('SEMESTER')) {
        colStarts.semester = item.x;
      } else if (
        colStarts.paperCode === null &&
        (upper.includes('UNIQUE') || upper.includes('PAPER'))
      ) {
        colStarts.paperCode = item.x;
      } else if (colStarts.description === null && upper.includes('DESCRIPTION')) {
        colStarts.description = item.x;
      }
    }
  }

  const allFound = Object.values(colStarts).every((v) => typeof v === 'number');
  if (allFound) {
    // Allow slight tolerance before each header label so left-aligned cell text stays inside
    const pad = 10;
    return [
      { key: 'date', minX: 0, maxX: colStarts.time - pad },
      { key: 'time', minX: colStarts.time - pad, maxX: colStarts.subject - pad },
      { key: 'subject', minX: colStarts.subject - pad, maxX: colStarts.semester - pad },
      { key: 'semester', minX: colStarts.semester - pad, maxX: colStarts.paperCode - pad },
      { key: 'paperCode', minX: colStarts.paperCode - pad, maxX: colStarts.description - pad },
      { key: 'description', minX: colStarts.description - pad, maxX: Infinity }
    ];
  }

  // Fallback proportional column boundaries if a table has non-standard header text
  return [
    { key: 'date', minX: 0, maxX: pageWidth * 0.14 },
    { key: 'time', minX: pageWidth * 0.14, maxX: pageWidth * 0.25 },
    { key: 'subject', minX: pageWidth * 0.25, maxX: pageWidth * 0.42 },
    { key: 'semester', minX: pageWidth * 0.42, maxX: pageWidth * 0.54 },
    { key: 'paperCode', minX: pageWidth * 0.54, maxX: pageWidth * 0.72 },
    { key: 'description', minX: pageWidth * 0.72, maxX: Infinity }
  ];
}

function classifyColumn(x, colRanges) {
  for (const col of colRanges) {
    if (x >= col.minX && x < col.maxX) return col.key;
  }
  return colRanges[colRanges.length - 1].key;
}

function clusterColumnBlocks(items) {
  if (!items || items.length === 0) return [];
  // Group into lines first within column
  const lines = groupPageItemsIntoLines(items, 4.5);
  if (lines.length === 0) return [];

  const heights = lines.map((l) => l.height || 10).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 10;
  // Within a wrapped multi-line cell, consecutive line baselines are ~1.1x–1.45x font height apart.
  // Across distinct table rows, cell padding makes baseline gaps >= 1.7x font height.
  const maxWrapGap = Math.max(15.5, medianH * 1.65);

  const blocks = [];
  for (const line of lines) {
    const prev = blocks[blocks.length - 1];
    if (
      prev &&
      prev.pageNumber === line.pageNumber &&
      prev.yMin - line.y <= maxWrapGap
    ) {
      prev.lines.push(line);
      prev.yMin = Math.min(prev.yMin, line.y);
      prev.yMax = Math.max(prev.yMax, line.y);
    } else {
      blocks.push({
        pageNumber: line.pageNumber,
        yMax: line.y,
        yMin: line.y,
        lines: [line]
      });
    }
  }

  return blocks.map((b) => ({
    ...b,
    yCenter: (b.yMax + b.yMin) / 2,
    text: b.lines
      .map((l) => l.text)
      .join(' ')
      .replace(/-\s+/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
  }));
}

function assignBlocksToAnchors(blocks, anchors) {
  const result = new Map(anchors.map((_, idx) => [idx, []]));
  for (const block of blocks) {
    let bestIdx = 0;
    let bestDist = Infinity;

    for (let i = 0; i < anchors.length; i += 1) {
      if ((anchors[i].pageNumber || 1) !== (block.pageNumber || 1)) continue;
      const ay = anchors[i].y;
      let dist;
      if (ay <= block.yMax + 3.5 && ay >= block.yMin - 3.5) {
        dist = 0;
      } else {
        dist = Math.abs(ay - block.yCenter);
      }
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    result.get(bestIdx).push(block);
  }
  return result;
}

function parseGroupTableRows(group, bodyLines, pageWidth) {
  if (!bodyLines || bodyLines.length === 0) return [];

  // Separate table header lines from table body lines
  const headerLines = [];
  const dataLines = [];
  let inHeader = true;

  for (const line of bodyLines) {
    if (inHeader && (isTableHeaderLine(line.text) || /^(DATE|EXAM|START|CODE|OF)$/i.test(line.text))) {
      headerLines.push(line);
    } else {
      inHeader = false;
      dataLines.push(line);
    }
  }

  if (dataLines.length === 0) return [];

  const colRanges = detectColumnBoundaries(headerLines, pageWidth);
  const allBodyItems = dataLines.flatMap((l) => l.items);

  const buckets = {
    date: [],
    time: [],
    subject: [],
    semester: [],
    paperCode: [],
    description: []
  };

  for (const item of allBodyItems) {
    const col = classifyColumn(item.x, colRanges);
    buckets[col].push(item);
  }

  // Row anchors: Prefer Unique Paper Code items matching a paper code pattern; fall back to Date items
  let anchors = groupPageItemsIntoLines(buckets.paperCode, 4.5)
    .map((l) => {
      const match = l.text.match(PAPER_CODE_TOKEN_REGEX);
      if (!match) return null;
      return {
        y: l.y,
        pageNumber: l.pageNumber,
        paperCode: normalizePaperCode(match[1])
      };
    })
    .filter(Boolean);

  if (anchors.length === 0) {
    const dateBlocks = clusterColumnBlocks(buckets.date);
    anchors = dateBlocks.map((b) => ({
      y: b.yCenter,
      pageNumber: b.lines[0]?.pageNumber || group.sourcePage,
      paperCode: ''
    }));
  }

  if (anchors.length === 0) return [];

  // Sort anchors top-to-bottom per page
  anchors.sort((a, b) => {
    const pDiff = (a.pageNumber || 1) - (b.pageNumber || 1);
    if (pDiff !== 0) return pDiff;
    return b.y - a.y;
  });

  const dateMap = assignBlocksToAnchors(clusterColumnBlocks(buckets.date), anchors);
  const timeMap = assignBlocksToAnchors(clusterColumnBlocks(buckets.time), anchors);
  const subjectMap = assignBlocksToAnchors(clusterColumnBlocks(buckets.subject), anchors);
  const semesterMap = assignBlocksToAnchors(clusterColumnBlocks(buckets.semester), anchors);
  const descMap = assignBlocksToAnchors(clusterColumnBlocks(buckets.description), anchors);

function computeBlocksBbox(blocks) {
  if (!blocks || blocks.length === 0) return null;
  const items = blocks.flatMap((b) => (b.lines || []).flatMap((l) => l.items || []));
  if (items.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x);
    maxX = Math.max(maxX, it.x + (it.width || 12));
    minY = Math.min(minY, it.y);
    maxY = Math.max(maxY, it.y + (it.height || 10));
  }
  return { minX, maxX, minY, maxY };
}

  const rows = [];
  for (let i = 0; i < anchors.length; i += 1) {
    const rawDateText = (dateMap.get(i) || []).map((b) => b.text).join(' ').trim();
    const rawTimeText = (timeMap.get(i) || []).map((b) => b.text).join(' ').trim();
    const subjBlocks = subjectMap.get(i) || [];
    const subject = repairMojibakeText(
      subjBlocks
        .map((b) => b.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
    const rawSemText = (semesterMap.get(i) || []).map((b) => b.text).join(' ').trim();
    const descBlocks = descMap.get(i) || [];
    const description = repairMojibakeText(
      descBlocks
        .map((b) => b.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    );

    const parsedRowIsoDate = rawDateText ? toIsoDateString(rawDateText) : '';
    const examinationDate = parsedRowIsoDate || group.examinationDate;
    const examinationDay = examinationDate
      ? getDayName(examinationDate) || group.examinationDay
      : group.examinationDay;

    const fallbackPeriod = (group.startTime.match(/(AM|PM)/i) || ['', ''])[1];
    const startTime = rawTimeText
      ? normalize12HourTime(rawTimeText, fallbackPeriod)
      : group.startTime;
    const endTime = group.endTime;

    const semester = parseSemesterNumber(rawSemText);

    rows.push({
      examinationDate,
      examinationDay,
      startTime,
      endTime,
      session: group.session,
      paperType: group.paperType,
      subject,
      semester,
      paperCode: anchors[i].paperCode,
      description,
      sourcePage: anchors[i].pageNumber || group.sourcePage,
      groupDate: group.examinationDate,
      _subjBbox: computeBlocksBbox(subjBlocks),
      _descBbox: computeBlocksBbox(descBlocks)
    });
  }

  return rows;
}

function parseCoordinatePages(coordResult) {
  const pageLines = [];
  for (const page of coordResult.pages || []) {
    const lines = groupPageItemsIntoLines(page.items, 4.5)
      .filter((l) => !isNoiseLine(l.text))
      .map((l) => ({ ...l, pageWidth: page.width }));
    pageLines.push(...lines);
  }

  const metadata = extractDocumentMetadata(pageLines);

  // Segment lines into Examination Groups and Document Notes
  const groups = [];
  const documentNotes = [];
  let currentGroup = null;
  let collectingGroupHeader = false;
  let inNotes = false;

  for (const line of pageLines) {
    const text = line.text;

    if (/^DATE\s+OF\s+EXAM\s*:/i.test(text)) {
      inNotes = false;
      collectingGroupHeader = true;
      currentGroup = {
        sourcePage: line.pageNumber,
        pageWidth: line.pageWidth,
        headerLines: [text],
        bodyLines: []
      };
      groups.push(currentGroup);
      continue;
    }

    if (/^NOTES?:?$/i.test(text) || (/^\*\s+/.test(text) && !collectingGroupHeader)) {
      inNotes = true;
      collectingGroupHeader = false;
      if (/^\*\s+/.test(text)) {
        documentNotes.push(text.replace(/^\*\s+/, '').trim());
      }
      continue;
    }

    if (inNotes) {
      if (/^\*\s+/.test(text) || /^•\s+/.test(text) || /^Note:/i.test(text)) {
        documentNotes.push(text.replace(/^([*•]|Note:)\s*/i, '').trim());
      } else if (documentNotes.length > 0) {
        documentNotes[documentNotes.length - 1] =
          `${documentNotes[documentNotes.length - 1]} ${text}`.replace(/\s+/g, ' ').trim();
      }
      continue;
    }

    if (currentGroup) {
      if (collectingGroupHeader) {
        const isExplicitHeaderContinuation =
          /^(\|?\s*(?:SESSION|TIME|TYPE)\s*:|(?:AM|PM)\s*\|)/i.test(text);
        // Header ends as soon as we see table header columns or a date/numeric paper-code data row
        if (
          !isExplicitHeaderContinuation &&
          (isTableHeaderLine(text) ||
            /^\d{2}[-./]\d{2}/.test(text) ||
            /\b\d{7,12}\b/.test(text))
        ) {
          collectingGroupHeader = false;
          currentGroup.bodyLines.push(line);
        } else {
          currentGroup.headerLines.push(text);
        }
      } else {
        currentGroup.bodyLines.push(line);
      }
    }
  }

  const parsedGroups = [];
  const extractedEntries = [];
  let detectedPaperCodeTokenCount = 0;

  for (const rawGroup of groups) {
    const headerMeta = parseGroupHeaderText(rawGroup.headerLines.join(' '));
    const groupInfo = {
      ...headerMeta,
      sourcePage: rawGroup.sourcePage
    };
    parsedGroups.push(groupInfo);

    // Count paper-code-like tokens inside this group's body for consistency validation
    for (const bl of rawGroup.bodyLines) {
      if (!isTableHeaderLine(bl.text)) {
        const m = bl.text.match(/\b\d{7,12}\b/g);
        if (m) detectedPaperCodeTokenCount += m.length;
      }
    }

    const rows = parseGroupTableRows(groupInfo, rawGroup.bodyLines, rawGroup.pageWidth);
    extractedEntries.push(...rows);
  }

  // Fallback for simpler DU datesheets that list tabular rows without "DATE OF EXAM:" group headers
  if (parsedGroups.length === 0) {
    let currentFallbackDate = '';
    let currentStart = '09:30 AM';
    let currentEnd = '12:30 PM';

    for (const line of pageLines) {
      const text = line.text;
      if (isTableHeaderLine(text) || /^UNIVERSITY OF DELHI/i.test(text) || /^Date-?Sheet/i.test(text)) {
        continue;
      }

      const dateMatch = text.match(/(\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b)/);
      if (dateMatch) {
        const iso = toIsoDateString(dateMatch[1]);
        if (iso) currentFallbackDate = iso;
      }

      const timeMatch = text.match(
        /(\d{1,2}[:.]\d{2}\s*(?:AM|PM)?)\s*(?:-|to|–|—)\s*(\d{1,2}[:.]\d{2}\s*(?:AM|PM))/i
      );
      if (timeMatch) {
        const endPeriod = (timeMatch[2].match(/(AM|PM)/i) || ['', 'PM'])[1].toUpperCase();
        currentStart = normalize12HourTime(timeMatch[1], endPeriod);
        currentEnd = normalize12HourTime(timeMatch[2], endPeriod);
      }

      const withoutDateAndTime = text
        .replace(/(\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b)/g, ' ')
        .replace(/(\d{1,2}[:.]\d{2}\s*(?:AM|PM)?)\s*(?:-|to|–|—)\s*(\d{1,2}[:.]\d{2}\s*(?:AM|PM))/gi, ' ')
        .trim();

      const codeMatch = withoutDateAndTime.match(PAPER_CODE_TOKEN_REGEX);
      if (codeMatch && currentFallbackDate) {
        const paperCode = normalizePaperCode(codeMatch[1]);
        const description = withoutDateAndTime
          .replace(codeMatch[0], ' ')
          .replace(/\s+/g, ' ')
          .trim();

        if (paperCode.length >= 5) {
          detectedPaperCodeTokenCount += 1;
          extractedEntries.push({
            examinationDate: currentFallbackDate,
            examinationDay: getDayName(currentFallbackDate),
            startTime: currentStart,
            endTime: currentEnd,
            session: /PM$/i.test(currentStart) ? 'EVENING' : 'MORNING',
            paperType: 'Theory',
            subject: metadata.course || 'General',
            semester: metadata.semestersCovered[0] || null,
            paperCode,
            description: description || `Paper ${paperCode}`,
            sourcePage: line.pageNumber,
            groupDate: currentFallbackDate
          });
        }
      }
    }
  }

  // Enrich metadata semestersCovered from extracted rows if header missed any
  if (metadata.semestersCovered.length === 0 && extractedEntries.length > 0) {
    const sems = new Set(
      extractedEntries.map((r) => r.semester).filter((n) => Number.isInteger(n))
    );
    metadata.semestersCovered = Array.from(sems).sort((a, b) => a - b);
  }

  const validated = validateDatesheetExtraction({
    entries: extractedEntries,
    groups: parsedGroups,
    detectedPaperCodeTokenCount
  });

  if (validated.entries.length === 0) {
    validated.report.warnings.push(
      'No structured examination rows were detected. Please review the raw text or add rows manually.'
    );
  }

  const rawChunks = [];
  let rawCharCount = 0;
  for (const l of pageLines) {
    if (rawCharCount >= 12000) break;
    const lineStr = `[P${l.pageNumber}] ${l.text}`;
    rawChunks.push(lineStr);
    rawCharCount += lineStr.length + 1;
  }
  const rawText = rawChunks.join('\n');

  return {
    metadata,
    groups: parsedGroups,
    entries: validated.entries,
    documentNotes,
    validationReport: validated.report,
    warnings: validated.report.warnings,
    rawText
  };
}

async function extractDatesheetFromBuffer(buffer) {
  // Strategy A: Text-based PDF coordinate extraction
  let coordResult = await extractPdfCoordinatesFromBuffer(buffer);
  let strategy = 'pdfjs-text';

  // Strategy B: Scanned / image-based PDF OCR fallback when selectable text is insufficient
  if (coordResult.totalNonSpaceChars < MIN_SELECTABLE_TEXT_CHARS) {
    coordResult = await extractOcrCoordinatesFromBuffer(buffer);
    strategy = 'ocr-tesseract';
  }

  const parsed = parseCoordinatePages(coordResult);

  // Step B (Targeted Hindi OCR fallback): If any extracted row contains corrupted/visual-order Hindi,
  // render only the affected pages and run bilingual hin+eng OCR on those exact cell bounding boxes.
  let finalEntries = parsed.entries;
  let finalReport = parsed.validationReport;

  if (strategy === 'pdfjs-text') {
    const ocrTargets = [];
    for (let idx = 0; idx < finalEntries.length; idx += 1) {
      const row = finalEntries[idx];
      if (hasCorruptedDevanagari(row.description) && row._descBbox) {
        ocrTargets.push({
          key: `desc:${idx}`,
          idx,
          field: 'description',
          pageNumber: row.sourcePage || 1,
          bbox: row._descBbox
        });
      }
      if (hasCorruptedDevanagari(row.subject) && row._subjBbox) {
        ocrTargets.push({
          key: `subj:${idx}`,
          idx,
          field: 'subject',
          pageNumber: row.sourcePage || 1,
          bbox: row._subjBbox
        });
      }
    }

    if (ocrTargets.length > 0) {
      try {
        const ocrMap = await recoverHindiCellsWithOcr(buffer, ocrTargets);
        finalEntries = finalEntries.map((row, idx) => {
          let nextRow = { ...row };
          const descOcr = ocrMap.get(`desc:${idx}`);
          if (descOcr) {
            nextRow.rawPdfText = row.description;
            nextRow.ocrExtractedText = descOcr.text;
            nextRow.ocrConfidence = descOcr.confidence;
            if (descOcr.text && hasDevanagari(descOcr.text) && !hasCorruptedDevanagari(descOcr.text)) {
              nextRow.description = descOcr.text;
            }
          }
          const subjOcr = ocrMap.get(`subj:${idx}`);
          if (subjOcr) {
            nextRow.ocrConfidence = subjOcr.confidence;
            if (subjOcr.text && hasDevanagari(subjOcr.text) && !hasCorruptedDevanagari(subjOcr.text)) {
              nextRow.subject = subjOcr.text;
            }
          }
          return nextRow;
        });

        const revalidated = validateDatesheetExtraction({
          entries: finalEntries,
          groups: parsed.groups,
          detectedPaperCodeTokenCount: parsed.validationReport.detectedPaperCodeTokens
        });
        finalEntries = revalidated.entries;
        finalReport = revalidated.report;
        strategy = 'pdfjs-text+hindi-ocr';
      } catch (ocrErr) {
        parsed.warnings.push(`Hindi OCR recovery failed: ${ocrErr.message}`);
      }
    }
  }

  finalEntries = finalEntries.map(({ _subjBbox, _descBbox, ...cleanRow }) => cleanRow);

  return {
    strategy,
    numPages: coordResult.numPages,
    totalNonSpaceChars: coordResult.totalNonSpaceChars,
    ...parsed,
    entries: finalEntries,
    warnings: finalReport.warnings,
    validationReport: {
      ...finalReport,
      strategy,
      totalPages: coordResult.numPages
    }
  };
}

async function extractDatesheetFromPdf(filePath) {
  const buffer = await fs.readFile(filePath);
  return extractDatesheetFromBuffer(buffer);
}

module.exports = {
  extractDatesheetFromBuffer,
  extractDatesheetFromPdf,
  parseCoordinatePages,
  groupPageItemsIntoLines,
  parseGroupHeaderText
};
