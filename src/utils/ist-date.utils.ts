/**
 * Shared IST (Asia/Kolkata, UTC+05:30) and UTC date-only utilities for mobile screens.
 * Mirrors server/src/common/date.utils.ts so calendar dates, "today" highlights,
 * expiry checks, shortages, and deals never shift by +/-1 day across device timezones (AUD-035).
 */

const IST_OFFSET_MS = 330 * 60 * 1000;

export interface IstDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export function getIstDateParts(now: Date = new Date()): IstDateParts {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
  };
}

export function getIstDateString(now: Date = new Date()): string {
  const { year, month, day } = getIstDateParts(now);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function shiftIsoDateByDays(isoDate: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return getIstDateString();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(
    utc.getUTCDate(),
  ).padStart(2, '0')}`;
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Formats an ISO date or ISO datetime string using UTC date parts so date-only
 * database timestamps (e.g. "2026-07-01T00:00:00.000Z") never shift backward in
 * negative-offset timezones.
 */
export function formatUtcDateDisplay(isoInput: string | Date): string {
  if (typeof isoInput === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoInput.trim());
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${String(day).padStart(2, '0')} ${SHORT_MONTHS[month - 1]} ${year}`;
      }
    }
  }
  const d = isoInput instanceof Date ? isoInput : new Date(isoInput);
  if (Number.isNaN(d.getTime())) return typeof isoInput === 'string' ? isoInput : '';
  return `${String(d.getUTCDate()).padStart(2, '0')} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function formatUtcWeekdayDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return `${SHORT_WEEKDAYS[utc.getUTCDay()]}, ${String(day).padStart(2, '0')} ${
    SHORT_MONTHS[utc.getUTCMonth()]
  } ${utc.getUTCFullYear()}`;
}
