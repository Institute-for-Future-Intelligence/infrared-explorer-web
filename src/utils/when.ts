/*
 * How the site writes a date. One set of five forms, so the same moment reads the same on a card, in a
 * list row and on an experiment's page:
 *
 *   relativeWhen  "2 weeks ago"            how old something is (a card's byline, "Updated …", a comment)
 *   dayWhen       "Oct 3" / "Oct 3, 2025"  a fixed day, short: the year only once it is not this one
 *   dateWhen      "Oct 3, 2026"            a fixed day, in full
 *   dateTimeWhen  "Oct 3, 2026, 3:41 PM"   a moment (never with seconds), and what a hover title says
 *   timeWhen      "3:41 PM"                 the time alone, beside a day that is already said
 *
 * The locale is pinned to 'en', the language of the UI, so a visitor's browser locale cannot put a stray
 * "3周前" or "27.11.2026" inside an English page. Readings on a recording's own clock (a frame's time of
 * day, a chart's time axis) are not these: they are `utils/frameTime.ts`.
 */

const REL_FMT = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const REL_DIVS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31536000],
  ['month', 2592000],
  ['week', 604800],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
];

const DAY_FMT = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const DATE_FMT = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' });
const DATE_TIME_FMT = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const TIME_FMT = new Intl.DateTimeFormat('en', { timeStyle: 'short' });

const usable = (ms: number | null | undefined): ms is number => typeof ms === 'number' && Number.isFinite(ms);

/** "2 weeks ago", "yesterday", "just now" (under a minute); '' for no time. */
export function relativeWhen(ms: number | null | undefined): string {
  if (!usable(ms)) return '';
  const secs = (ms - Date.now()) / 1000; // negative = in the past
  for (const [unit, size] of REL_DIVS) {
    if (Math.abs(secs) >= size) return REL_FMT.format(Math.round(secs / size), unit);
  }
  return 'just now';
}

/** "Oct 3", with the year once it is not this one; '' for no time. */
export function dayWhen(ms: number | null | undefined): string {
  if (!usable(ms)) return '';
  return new Date(ms).getFullYear() === new Date().getFullYear() ? DAY_FMT.format(ms) : DATE_FMT.format(ms);
}

/** "Oct 3, 2026"; '' for no time. */
export const dateWhen = (ms: number | null | undefined): string => (usable(ms) ? DATE_FMT.format(ms) : '');

/** "Oct 3, 2026, 3:41 PM"; '' for no time. */
export const dateTimeWhen = (ms: number | null | undefined): string => (usable(ms) ? DATE_TIME_FMT.format(ms) : '');

/** "3:41 PM"; '' for no time. */
export const timeWhen = (ms: number | null | undefined): string => (usable(ms) ? TIME_FMT.format(ms) : '');

/**
 * The time in a stamp that was stored as a locale string. Comments keep theirs that way
 * (`new Date().toLocaleString()`), so its layout follows the author's browser: M/D/YYYY (en-US),
 * D/M/YYYY (en-GB), D.M.YYYY (de-DE)… `Date.parse` only reliably reads the US form, so when it fails the
 * numbers are pulled out and day told from month (any value over 12 must be the day). Anything still
 * unreadable (non-Latin digits, say) is null.
 */
export function parseStoredStamp(v: unknown): number | null {
  if (typeof v !== 'string' || !v) return null;
  const direct = Date.parse(v);
  if (!Number.isNaN(direct)) return direct;
  const m = v.match(/(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [, g1, g2, g3, hh, mm, ss] = m;
  let year: number;
  let p1: number;
  let p2: number;
  if (g1.length === 4) {
    year = +g1; // YYYY/M/D
    p1 = +g2;
    p2 = +g3;
  } else if (g3.length === 4) {
    year = +g3; // D/M/YYYY or M/D/YYYY
    p1 = +g1;
    p2 = +g2;
  } else {
    return null;
  }
  const month = p1 > 12 ? p2 : p1;
  const day = p1 > 12 ? p1 : p2;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Note: AM/PM is ignored, but the only locales reaching this fallback use 24h clocks (the 12h
  // en-US form is already handled by Date.parse above).
  const d = new Date(year, month - 1, day, hh ? +hh : 0, mm ? +mm : 0, ss ? +ss : 0);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}
