const { parseFlexibleDate, normalizePaperCode } = require('../utils/normalize');
const { hasCorruptedDevanagari } = require('./hindiOcrService');

const TIME_12H_REGEX = /^\d{1,2}:\d{2}\s*(AM|PM)$/i;
const KNOWN_SOURCE_TYPO_HINTS = [
  { pattern: /\bBUSEINESS\b/i, hint: 'Source PDF contains unusual spelling "BUSEINESS" — verify before publishing.' },
  { pattern: /\bAUTIDING\b/i, hint: 'Source PDF contains unusual spelling "AUTIDING" — verify before publishing.' }
];

function validateDatesheetExtraction({
  entries = [],
  groups = [],
  detectedPaperCodeTokenCount = 0
}) {
  const seenCodeDate = new Map();
  const byPaperCodeSem = new Map();

  for (let i = 0; i < entries.length; i += 1) {
    const row = entries[i];
    const code = normalizePaperCode(row.paperCode);
    const semKey = row.semester ?? '';
    const key = `${code}|${semKey}|${row.examinationDate || ''}`;
    if (!seenCodeDate.has(key)) seenCodeDate.set(key, []);
    seenCodeDate.get(key).push(i);

    if (code) {
      const codeSemKey = `${code}|${semKey}`;
      if (!byPaperCodeSem.has(codeSemKey)) byPaperCodeSem.set(codeSemKey, []);
      byPaperCodeSem.get(codeSemKey).push(i);
    }
  }

  const documentWarnings = [];
  let greenCount = 0;
  let yellowCount = 0;
  let redCount = 0;
  let duplicateCount = 0;
  let conflictCount = 0;
  let missingFieldCount = 0;

  const validatedEntries = entries.map((entry, idx) => {
    const redIssues = [];
    const yellowWarnings = [];
    const code = normalizePaperCode(entry.paperCode);

    // 1. Valid examinationDate
    const parsedDate = parseFlexibleDate(entry.examinationDate);
    if (!entry.examinationDate || !parsedDate) {
      redIssues.push('Missing or invalid examination date.');
    }

    // 2. Paper code present & string digits intact
    if (!code || code.length < 4) {
      redIssues.push('Missing or malformed Unique Paper Code.');
    }

    // 3. Semester valid
    const semNum = Number(entry.semester);
    if (!Number.isInteger(semNum) || semNum < 1 || semNum > 10) {
      redIssues.push('Missing or invalid semester (expected 1–8).');
    }

    // 4. Start time available
    if (!entry.startTime || !TIME_12H_REGEX.test(String(entry.startTime).trim())) {
      redIssues.push('Missing or invalid examination start time (expected 12-hour AM/PM).');
    }

    // 5. Subject available
    if (!entry.subject || String(entry.subject).trim().length < 2) {
      redIssues.push('Missing subject name.');
    }

    // 6. Description available
    if (!entry.description || String(entry.description).trim().length < 2) {
      redIssues.push('Missing paper description.');
    }

    // 6b. Hindi Unicode validation (never silently accept corrupted Devanagari/NUL/PUA text)
    if (hasCorruptedDevanagari(entry.description) || hasCorruptedDevanagari(entry.subject)) {
      redIssues.push(
        'NEEDS MANUAL VERIFICATION: Hindi text contains corrupted glyphs or broken encoding.'
      );
    } else if (entry.ocrExtractedText) {
      const conf = Number(entry.ocrConfidence ?? 0);
      if (conf < 55) {
        redIssues.push(
          `NEEDS MANUAL VERIFICATION: Low Hindi OCR confidence (${conf}%). Verify against PDF.`
        );
      } else {
        yellowWarnings.push(
          `Hindi text recovered via hin+eng OCR (${conf}% confidence). Verify against original PDF before publishing.`
        );
      }
    }

    // 7. Does row date belong to its detected examination group?
    if (entry.groupDate && entry.examinationDate && entry.groupDate !== entry.examinationDate) {
      yellowWarnings.push(
        `Row date (${entry.examinationDate}) differs from group header date (${entry.groupDate}).`
      );
    }

    // 8. Duplicate records check (do not delete!)
    const dupIndices = seenCodeDate.get(`${code}|${entry.semester ?? ''}|${entry.examinationDate || ''}`) || [];
    if (code && dupIndices.length > 1) {
      redIssues.push(`Duplicate paper code ${code} (Sem ${entry.semester ?? '?'}) found on the same date.`);
      duplicateCount += 1;
    }

    // 9. Conflicting records check across different dates/times for the same paper code + semester
    const sameCodeIndices = byPaperCodeSem.get(`${code}|${entry.semester ?? ''}`) || [];
    if (code && sameCodeIndices.length > 1) {
      const signatures = new Set(
        sameCodeIndices.map((i) => {
          const r = entries[i];
          return `${r.examinationDate}|${r.startTime}`;
        })
      );
      if (signatures.size > 1) {
        redIssues.push(`Conflicting schedule entries detected for paper code ${code} (Sem ${entry.semester ?? '?'}).`);
        conflictCount += 1;
      }
    }

    // Check unusual source text without silently mutating it
    for (const typo of KNOWN_SOURCE_TYPO_HINTS) {
      if (typo.pattern.test(entry.description || '') || typo.pattern.test(entry.subject || '')) {
        yellowWarnings.push(typo.hint);
      }
    }

    if (redIssues.length > 0) {
      missingFieldCount += 1;
    }

    const verificationStatus =
      redIssues.length > 0 ? 'red' : yellowWarnings.length > 0 ? 'yellow' : 'green';

    if (verificationStatus === 'green') greenCount += 1;
    else if (verificationStatus === 'yellow') yellowCount += 1;
    else redCount += 1;

    return {
      ...entry,
      paperCode: code || String(entry.paperCode || '').trim(),
      semester: Number.isInteger(semNum) ? semNum : entry.semester,
      verificationStatus,
      validationNotes: [...redIssues, ...yellowWarnings]
    };
  });

  // 10. Consistency check against raw detected paper codes
  if (
    detectedPaperCodeTokenCount > 0 &&
    validatedEntries.length !== detectedPaperCodeTokenCount
  ) {
    documentWarnings.push(
      `Consistency check: Detected ${detectedPaperCodeTokenCount} paper-code token(s) in PDF text vs ${validatedEntries.length} reconstructed row(s). Verify no row was skipped or merged.`
    );
  }

  if (groups.length > 0 && validatedEntries.length === 0) {
    documentWarnings.push(
      `Detected ${groups.length} examination group header(s) but 0 subject rows.`
    );
  }

  if (duplicateCount > 0) {
    documentWarnings.push(`Found ${duplicateCount} duplicate record(s) — flagged for review.`);
  }
  if (conflictCount > 0) {
    documentWarnings.push(`Found ${conflictCount} conflicting paper code record(s) — flagged for review.`);
  }

  return {
    entries: validatedEntries,
    report: {
      totalGroupsFound: groups.length,
      totalRowsExtracted: validatedEntries.length,
      detectedPaperCodeTokens: detectedPaperCodeTokenCount,
      greenCount,
      yellowCount,
      redCount,
      duplicateCount,
      conflictCount,
      missingFieldCount,
      warnings: documentWarnings
    }
  };
}

module.exports = {
  validateDatesheetExtraction
};
