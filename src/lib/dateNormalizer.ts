// Pure date helpers: no DOM, network or worker access.

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

export interface LocalZone {
  /** Local wall time to instant (epoch milliseconds). */
  toEpochMs(parts: LocalParts): number;
  /** Instant to local wall time. */
  toParts(epochMs: number): LocalParts;
}

// 0000-01-01T00:00:00.000Z and 9999-12-31T23:59:59.999Z
const MIN_EPOCH_MS = -62167219200000;
const MAX_EPOCH_MS = 253402300799999;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
const ZONED_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function isValidParts(p: LocalParts): boolean {
  return (
    p.month >= 1 &&
    p.month <= 12 &&
    p.day >= 1 &&
    p.day <= daysInMonth(p.year, p.month) &&
    p.hour >= 0 &&
    p.hour <= 23 &&
    p.minute >= 0 &&
    p.minute <= 59 &&
    p.second >= 0 &&
    p.second <= 59 &&
    p.millisecond >= 0 &&
    p.millisecond <= 999
  );
}

function utcEpoch(p: LocalParts): number {
  // setUTCFullYear avoids the 0-99 => 1900-1999 mapping of Date.UTC.
  const d = new Date(0);
  d.setUTCFullYear(p.year, p.month - 1, p.day);
  d.setUTCHours(p.hour, p.minute, p.second, p.millisecond);
  return d.getTime();
}

function partsFromUtc(d: Date): LocalParts {
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    millisecond: d.getUTCMilliseconds(),
  };
}

/** The platform's local time zone, via the Date local getters and constructor. */
export const systemZone: LocalZone = {
  toEpochMs(p) {
    if (p.year >= 100) {
      return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, p.millisecond).getTime();
    }
    const d = new Date(2000, 0, 1, 0, 0, 0, 0);
    d.setFullYear(p.year, p.month - 1, p.day);
    d.setHours(p.hour, p.minute, p.second, p.millisecond);
    return d.getTime();
  },
  toParts(epochMs) {
    const d = new Date(epochMs);
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      second: d.getSeconds(),
      millisecond: d.getMilliseconds(),
    };
  },
};

/** A zone with a constant offset, for tests that must not depend on the machine zone. */
export function fixedOffsetZone(minutesEastOfUtc: number): LocalZone {
  const offsetMs = minutesEastOfUtc * 60000;
  return {
    toEpochMs: (p) => utcEpoch(p) - offsetMs,
    toParts: (epochMs) => partsFromUtc(new Date(epochMs + offsetMs)),
  };
}

function fractionToMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  return Number(fraction.slice(0, 3).padEnd(3, "0"));
}

/** Parses an RFC 3339 date-time with a zone. Returns epoch ms or null. */
function parseZoned(value: string): number | null {
  const m = ZONED_RE.exec(value);
  if (!m) return null;
  const parts: LocalParts = {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4]),
    minute: Number(m[5]),
    second: Number(m[6]),
    millisecond: fractionToMs(m[7]),
  };
  if (!isValidParts(parts)) return null;
  let offsetMinutes = 0;
  if (m[8] !== "Z") {
    const sign = m[9];
    const oh = Number(m[10]);
    const om = Number(m[11]);
    if (oh > 23 || om > 59) return null;
    if (sign === "-" && oh === 0 && om === 0) return null;
    offsetMinutes = (sign === "-" ? -1 : 1) * (oh * 60 + om);
  }
  const epoch = utcEpoch(parts) - offsetMinutes * 60000;
  return Number.isNaN(epoch) ? null : epoch;
}

function parseLocal(value: string, zone: LocalZone): number | null {
  const m = LOCAL_RE.exec(value);
  if (!m) return null;
  const parts: LocalParts = {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4]),
    minute: Number(m[5]),
    second: m[6] === undefined ? 0 : Number(m[6]),
    millisecond: fractionToMs(m[7]),
  };
  if (!isValidParts(parts)) return null;
  const epoch = zone.toEpochMs(parts);
  return Number.isNaN(epoch) ? null : epoch;
}

/**
 * Converts a `datetime-local` value (interpreted in `zone`) or an RFC 3339
 * date-time with a zone to a UTC ISO string, or null if it is not valid.
 * Does not trim.
 */
export function normalizeDateTime(value: string, zone: LocalZone = systemZone): string | null {
  if (typeof value !== "string") return null;
  const epoch = parseZoned(value) ?? parseLocal(value, zone);
  if (epoch === null || epoch < MIN_EPOCH_MS || epoch > MAX_EPOCH_MS) return null;
  return new Date(epoch).toISOString();
}

/** Strict check for an atproto datetime string. */
export function isAtprotoDatetime(value: string): boolean {
  if (typeof value !== "string") return false;
  const epoch = parseZoned(value);
  return epoch !== null && epoch >= MIN_EPOCH_MS && epoch <= MAX_EPOCH_MS;
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** Renders an instant as `YYYY-MM-DDTHH:mm:ss` in `zone`, or null if `iso` does not normalize. */
export function toDatetimeLocal(iso: string, zone: LocalZone = systemZone): string | null {
  const normalized = normalizeDateTime(iso, zone);
  if (normalized === null) return null;
  const p = zone.toParts(Date.parse(normalized));
  if (p.year < 0 || p.year > 9999) return null;
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}T${pad(p.hour, 2)}:${pad(p.minute, 2)}:${pad(p.second, 2)}`;
}

/**
 * Returns `prefillIso` unchanged when the field still shows the prefilled
 * value; otherwise normalizes the field value.
 */
export function resolveSubmitDate(
  value: string,
  prefillIso: string | null,
  zone: LocalZone = systemZone,
): string | null {
  if (prefillIso !== null && value === toDatetimeLocal(prefillIso, zone)) return prefillIso;
  return normalizeDateTime(value, zone);
}
