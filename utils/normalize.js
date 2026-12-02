const ROMAN_TO_NUM = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8
};

const NUM_TO_ROMAN = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
  5: 'V',
  6: 'VI',
  7: 'VII',
  8: 'VIII'
};

const MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11
};

const DAYS_OF_WEEK = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
];

function normalizePaperCode(code) {
  if (code === null || code === undefined) return '';
  return String(code)
    .toUpperCase()
    .trim()
    .replace(/\s*-\s*/g, '-')
    .replace(/[^A-Z0-9-]/g, '');
}

function parseSemesterNumber(sem) {
  if (sem === null || sem === undefined || sem === '') return null;
  if (typeof sem === 'number' && Number.isInteger(sem) && sem >= 1 && sem <= 10) {
    return sem;
  }
  const cleaned = String(sem)
    .toUpperCase()
    .replace(/SEMESTER|SEM\.?|PART|YEAR/gi, '')
    .replace(/[^A-Z0-9]/g, '')
    .trim();

  if (ROMAN_TO_NUM[cleaned]) return ROMAN_TO_NUM[cleaned];
  if (/^\d+$/.test(cleaned)) {
    const n = Number(cleaned);
    if (n >= 1 && n <= 10) return n;
  }
  return null;
}

function normalizeSemesterKey(sem) {
  const num = parseSemesterNumber(sem);
  if (num !== null) return String(num);
  if (!sem) return '';
  return String(sem)
    .toUpperCase()
    .replace(/SEMESTER|SEM\.?|PART|YEAR/gi, '')
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

function formatSemesterLabel(sem) {
  const num = parseSemesterNumber(sem);
  if (num !== null && NUM_TO_ROMAN[num]) {
    return `Semester ${NUM_TO_ROMAN[num]}`;
  }
  return String(sem || '').trim();
}

function normalizeSessionKey(session) {
  if (!session) return '';
  return String(session)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

const SESSION_MONTH_ALIASES = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function parseSessionDescriptor(session) {
  if (!session) return { year: '', months: [] };
  const text = String(session).toLowerCase();
  const yearMatch = text.match(/(20\d{2})/);
  const year = yearMatch ? yearMatch[1] : '';
  const months = new Set();

  const words = text.replace(/[^a-z]/g, ' ').split(/\s+/).filter(Boolean);
  for (const w of words) {
    if (SESSION_MONTH_ALIASES[w]) {
      months.add(SESSION_MONTH_ALIASES[w]);
    }
  }
  return { year, months: Array.from(months) };
}

function sessionsMatch(sessionA, sessionB) {
  if (!sessionA || !sessionB) return true;
  if (normalizeSessionKey(sessionA) === normalizeSessionKey(sessionB)) return true;

  const a = parseSessionDescriptor(sessionA);
  const b = parseSessionDescriptor(sessionB);

  if (a.year && b.year && a.year !== b.year) return false;
  if (a.months.length > 0 && b.months.length > 0) {
    return a.months.some((m) => b.months.includes(m));
  }
  return Boolean(a.year && b.year && a.year === b.year);
}

function hasCorruptedEncoding(text) {
  if (!text) return false;
  // Detect Private Use Area characters (e.g. \uE000-\uF8FF from broken Hindi PDF fonts) or replacement char \uFFFD
  return /[\uE000-\uF8FF\uFFFD]/.test(String(text));
}

function parseFlexibleDate(input) {
  if (!input) return null;
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate(), 12, 0, 0));
  }

  const str = String(input)
    .replace(/\s+/g, ' ')
    .replace(/(\d+)(?:st|nd|rd|th)\b/gi, '$1')
    .trim();

  // YYYY-MM-DD
  let m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
    if (!Number.isNaN(d.getTime()) && d.getUTCMonth() === month && d.getUTCDate() === day) {
      return d;
    }
  }

  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  m = str.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
    if (!Number.isNaN(d.getTime()) && d.getUTCMonth() === month && d.getUTCDate() === day) {
      return d;
    }
  }

  // "4 DECEMBER, 2026" or "4 December 2026"
  m = str.match(/(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    const day = Number(m[1]);
    const month = MONTHS[m[2].toLowerCase()];
    const year = Number(m[3]);
    const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
    if (!Number.isNaN(d.getTime()) && d.getUTCDate() === day) return d;
  }

  // "December 4, 2026"
  m = str.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = Number(m[3]);
    const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
    if (!Number.isNaN(d.getTime()) && d.getUTCDate() === day) return d;
  }

  return null;
}

function toIsoDateString(input) {
  const d = parseFlexibleDate(input);
  if (!d) return '';
  return d.toISOString().slice(0, 10);
}

function normalize12HourTime(timeStr, fallbackPeriod = '') {
  if (!timeStr) return '';
  const cleaned = String(timeStr)
    .toUpperCase()
    .replace(/\./g, ':')
    .replace(/\s+/g, ' ')
    .trim();

  const m = cleaned.match(/(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/);
  if (!m) return cleaned;

  const hh = String(Number(m[1])).padStart(2, '0');
  const mm = m[2];
  const period = m[3] || fallbackPeriod;
  return period ? `${hh}:${mm} ${period}` : `${hh}:${mm}`;
}

function getDayName(date) {
  const d = parseFlexibleDate(date);
  if (!d) return '';
  return DAYS_OF_WEEK[d.getUTCDay()];
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  ROMAN_TO_NUM,
  NUM_TO_ROMAN,
  normalizePaperCode,
  parseSemesterNumber,
  normalizeSemesterKey,
  formatSemesterLabel,
  normalizeSessionKey,
  parseSessionDescriptor,
  sessionsMatch,
  hasCorruptedEncoding,
  parseFlexibleDate,
  toIsoDateString,
  normalize12HourTime,
  getDayName,
  escapeRegex
};
