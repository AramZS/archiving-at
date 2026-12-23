import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fixedOffsetZone, isAtprotoDatetime, normalizeDateTime, systemZone, toDatetimeLocal } from "./dateNormalizer";

describe("normalizeDateTime", () => {
  describe("local values in a fixed zone", () => {
    it("converts to a UTC string ending in Z for a non-UTC zone", () => {
      expect(normalizeDateTime("2024-03-15T10:30", fixedOffsetZone(330))).toBe("2024-03-15T05:00:00.000Z");
      expect(normalizeDateTime("2024-03-15T10:30:15", fixedOffsetZone(-300))).toBe("2024-03-15T15:30:15.000Z");
      expect(normalizeDateTime("2024-03-15T10:30:15.250", fixedOffsetZone(60))).toBe("2024-03-15T09:30:15.250Z");
    });

    it("rolls the date over across midnight", () => {
      expect(normalizeDateTime("2024-03-15T01:00", fixedOffsetZone(120))).toBe("2024-03-14T23:00:00.000Z");
    });
  });

  describe("values that already have a zone", () => {
    const instant = Date.parse("2024-03-15T05:00:00.000Z");

    it("keeps the same instant for Z and +05:30 inputs", () => {
      const zone = fixedOffsetZone(-480);
      const z = normalizeDateTime("2024-03-15T05:00:00Z", zone);
      const offset = normalizeDateTime("2024-03-15T10:30:00+05:30", zone);
      expect(z).toBe("2024-03-15T05:00:00.000Z");
      expect(offset).toBe(z);
      expect(Date.parse(offset as string)).toBe(instant);
    });

    it("ignores the zone argument", () => {
      expect(normalizeDateTime("2024-03-15T05:00:00Z", fixedOffsetZone(840))).toBe("2024-03-15T05:00:00.000Z");
    });

    it("accepts a negative offset and fractional seconds", () => {
      expect(normalizeDateTime("2024-03-15T00:00:00.5-05:00")).toBe("2024-03-15T05:00:00.500Z");
    });
  });

  describe("rejected values", () => {
    it.each([
      ["-00:00 offset", "2024-03-15T10:30:00-00:00"],
      ["lower-case t", "2024-03-15t10:30:00Z"],
      ["lower-case z", "2024-03-15T10:30:00z"],
      ["missing seconds with zone Z", "2024-03-15T10:30Z"],
      ["missing seconds with offset", "2024-03-15T10:30+05:30"],
      ["empty string", ""],
      ["garbage", "not a date"],
      ["space separator", "2024-03-15 10:30:00Z"],
      ["month 13", "2024-13-01T00:00"],
      ["hour 24", "2024-03-15T24:00"],
      ["offset hour 24", "2024-03-15T10:30:00+24:00"],
    ])("rejects %s", (_name, value) => {
      expect(normalizeDateTime(value, fixedOffsetZone(0))).toBeNull();
    });

    it("does not trim", () => {
      expect(normalizeDateTime(" 2024-03-15T10:30", fixedOffsetZone(0))).toBeNull();
    });
  });

  describe("leap day", () => {
    const utc = fixedOffsetZone(0);

    it("accepts Feb 29 in leap years, including 2000 and year 0000", () => {
      expect(normalizeDateTime("2024-02-29T12:00", utc)).toBe("2024-02-29T12:00:00.000Z");
      expect(normalizeDateTime("2000-02-29T12:00", utc)).toBe("2000-02-29T12:00:00.000Z");
      expect(normalizeDateTime("0000-02-29T12:00", utc)).toBe("0000-02-29T12:00:00.000Z");
    });

    it("rejects Feb 29 in non-leap years, including 1900", () => {
      expect(normalizeDateTime("2023-02-29T12:00", utc)).toBeNull();
      expect(normalizeDateTime("1900-02-29T12:00", utc)).toBeNull();
      expect(normalizeDateTime("2024-02-29T12:00:00Z")).toBe("2024-02-29T12:00:00.000Z");
      expect(normalizeDateTime("2023-02-29T12:00:00Z")).toBeNull();
    });
  });

  describe("year boundaries", () => {
    it("accepts the first and last instants", () => {
      expect(normalizeDateTime("0000-01-01T00:00:00Z")).toBe("0000-01-01T00:00:00.000Z");
      expect(normalizeDateTime("9999-12-31T23:59:59.999Z")).toBe("9999-12-31T23:59:59.999Z");
      expect(normalizeDateTime("0000-01-01T00:00", fixedOffsetZone(0))).toBe("0000-01-01T00:00:00.000Z");
      expect(normalizeDateTime("9999-12-31T23:59", fixedOffsetZone(0))).toBe("9999-12-31T23:59:00.000Z");
    });

    it("rejects results before year 0000", () => {
      expect(normalizeDateTime("0000-01-01T00:00", fixedOffsetZone(330))).toBeNull();
      expect(normalizeDateTime("0000-01-01T00:00:00+05:30")).toBeNull();
    });

    it("rejects results after year 9999", () => {
      expect(normalizeDateTime("9999-12-31T23:59", fixedOffsetZone(-720))).toBeNull();
      expect(normalizeDateTime("9999-12-31T23:59:59-00:01")).toBeNull();
    });

    it("accepts local values whose UTC result stays in range", () => {
      expect(normalizeDateTime("0000-01-01T05:30", fixedOffsetZone(330))).toBe("0000-01-01T00:00:00.000Z");
      expect(normalizeDateTime("9999-12-31T11:59", fixedOffsetZone(-720))).toBe("9999-12-31T23:59:00.000Z");
    });
  });

  describe("systemZone", () => {
    it("agrees with the Date constructor in the local zone", () => {
      const cases: [number, number, number, number, number][] = [
        [2024, 3, 15, 10, 30],
        [2024, 1, 1, 0, 0],
        [1999, 12, 31, 23, 59],
        [2024, 7, 4, 12, 0],
      ];
      for (const [y, m, d, h, mi] of cases) {
        const value = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
        const expected = new Date(y, m - 1, d, h, mi).toISOString();
        expect(normalizeDateTime(value, systemZone)).toBe(expected);
        expect(normalizeDateTime(value)).toBe(expected);
      }
    });
  });
});

describe("normalizeDateTime properties", () => {
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  const daysIn = (y: number, m: number) =>
    m === 2 ? ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31;
  const MIN_MS = -62167219200000;
  const MAX_MS = 253402300799999;

  const localValue = fc
    .record({
      year: fc.oneof(fc.integer({ min: 0, max: 9999 }), fc.constantFrom(0, 1, 99, 100, 1900, 2000, 9998, 9999)),
      month: fc.integer({ min: 1, max: 12 }),
      dayPick: fc.integer({ min: 0, max: 30 }),
      hour: fc.integer({ min: 0, max: 23 }),
      minute: fc.integer({ min: 0, max: 59 }),
      second: fc.option(fc.integer({ min: 0, max: 59 }), { nil: undefined }),
      ms: fc.option(fc.integer({ min: 0, max: 999 }), { nil: undefined }),
      offset: fc.integer({ min: -720, max: 840 }),
    })
    .map((r) => {
      const day = 1 + (r.dayPick % daysIn(r.year, r.month));
      const second = r.second;
      const ms = second === undefined ? undefined : r.ms;
      let text = `${pad(r.year, 4)}-${pad(r.month, 2)}-${pad(day, 2)}T${pad(r.hour, 2)}:${pad(r.minute, 2)}`;
      if (second !== undefined) text += `:${pad(second, 2)}`;
      if (ms !== undefined) text += `.${pad(ms, 3)}`;
      const d = new Date(0);
      d.setUTCFullYear(r.year, r.month - 1, day);
      d.setUTCHours(r.hour, r.minute, second ?? 0, ms ?? 0);
      return { text, offset: r.offset, epoch: d.getTime() - r.offset * 60000 };
    })
    .filter((v) => v.epoch >= MIN_MS && v.epoch <= MAX_MS);

  // Feature: in-app-web-archiving, Property 1: Normalized local dates are valid atproto datetimes
  // **Validates: Requirements 8.8, 8.9, 10.10**
  it("returns a Z-terminated atproto datetime for any valid local value in a fixed zone", () => {
    fc.assert(
      fc.property(localValue, ({ text, offset }) => {
        const result = normalizeDateTime(text, fixedOffsetZone(offset));
        expect(result).not.toBeNull();
        expect(isAtprotoDatetime(result as string)).toBe(true);
        expect((result as string).endsWith("Z")).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe("toDatetimeLocal properties", () => {
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  const daysIn = (y: number, m: number) =>
    m === 2 ? ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31;
  const MIN_MS = -62167219200000;
  const MAX_MS = 253402300799999;

  // Valid datetime-local values (seconds precision, or minutes only) with a fixed-offset zone
  // whose UTC result stays within 0000..9999.
  const localValue = fc
    .record({
      year: fc.oneof(fc.integer({ min: 0, max: 9999 }), fc.constantFrom(0, 1, 99, 100, 1900, 2000, 9998, 9999)),
      month: fc.integer({ min: 1, max: 12 }),
      dayPick: fc.integer({ min: 0, max: 30 }),
      hour: fc.integer({ min: 0, max: 23 }),
      minute: fc.integer({ min: 0, max: 59 }),
      second: fc.option(fc.integer({ min: 0, max: 59 }), { nil: undefined }),
      offset: fc.integer({ min: -720, max: 840 }),
    })
    .map((r) => {
      const day = 1 + (r.dayPick % daysIn(r.year, r.month));
      const base = `${pad(r.year, 4)}-${pad(r.month, 2)}-${pad(day, 2)}T${pad(r.hour, 2)}:${pad(r.minute, 2)}`;
      const text = r.second === undefined ? base : `${base}:${pad(r.second, 2)}`;
      const padded = `${base}:${pad(r.second ?? 0, 2)}`;
      const d = new Date(0);
      d.setUTCFullYear(r.year, r.month - 1, day);
      d.setUTCHours(r.hour, r.minute, r.second ?? 0, 0);
      return { text, padded, offset: r.offset, epoch: d.getTime() - r.offset * 60000 };
    })
    .filter((v) => v.epoch >= MIN_MS && v.epoch <= MAX_MS);

  // Feature: in-app-web-archiving, Property 6: toDatetimeLocal inverts normalization
  // **Validates: Requirements 7.4, 7.7**
  it("round-trips a normalized local value back to the value padded to seconds", () => {
    fc.assert(
      fc.property(localValue, ({ text, padded, offset }) => {
        const zone = fixedOffsetZone(offset);
        const normalized = normalizeDateTime(text, zone);
        expect(normalized).not.toBeNull();
        expect(toDatetimeLocal(normalized as string, zone)).toBe(padded);
      }),
      { numRuns: 200 },
    );
  });
});
