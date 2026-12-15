// Formats for times and sizes. The locale is the locale of the catalog ("en").

const LOCALE = 'en';

const DATE_TIME = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const DATE = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });
const NUMBER = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
const COUNT = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

function parse(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Give a date and a time in the local time zone, for example "Dec 14, 2026, 9:30 AM". */
export function formatDateTime(iso: string): string {
  const date = parse(iso);
  return date === null ? iso : DATE_TIME.format(date);
}

/** Give a date in the local time zone, for example "Dec 14, 2026". */
export function formatDate(iso: string): string {
  const date = parse(iso);
  return date === null ? iso : DATE.format(date);
}

/** Give a whole number with group separators, for example "2,100". */
export function formatCount(value: number): string {
  return COUNT.format(value);
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;

/** Give a size in bytes with a binary unit, for example "18 MiB". */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${NUMBER.format(unit === 0 ? Math.round(value) : value)} ${UNITS[unit]}`;
}

/** Give the last part of a folder path, for example "x-growth-paper". The path can have "/" or "\" separators. */
export function folderName(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** The schemes of the addresses that Panelscribe opens (docs/M3-DESIGN.md rule S3). */
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
 * The full address of a link as the URL parser gives it, or null if Panelscribe does not open it.
 * The parser gives a host with Unicode characters in its "xn--" form.
 */
export function linkAddress(href: string): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.length > 2048) return null;
  try {
    const url = new URL(trimmed);
    return LINK_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
