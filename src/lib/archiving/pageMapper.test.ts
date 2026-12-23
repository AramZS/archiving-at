import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { waczFileName, mapPageToPrefill } from './pageMapper';
import { validateFormFields, initialFormState } from '../formValidation';
import { toDatetimeLocal, fixedOffsetZone, isAtprotoDatetime } from '../dateNormalizer';
import type { ArchivedPage } from './types';

// 0000-01-01T00:00:00.000Z .. 9999-12-31T23:59:59.999Z
const MIN_MS = -62167219200000;
const MAX_MS = 253402300799999;
// Archive_Date_Range: 0001-01-01T00:00:00.000Z .. 9998-12-31T23:59:59.999Z
const RANGE_MIN_MS = -62135596800000;
const RANGE_MAX_MS = 253370764799999;
const interestingMs = fc.constantFrom(
  MIN_MS, MIN_MS + 1, RANGE_MIN_MS - 1, RANGE_MIN_MS, RANGE_MIN_MS + 1,
  RANGE_MAX_MS - 1, RANGE_MAX_MS, RANGE_MAX_MS + 1, MAX_MS - 1, MAX_MS,
  MIN_MS * 100, MAX_MS * 100, -8.64e15, 8.64e15,
);
// offsets in minutes east of UTC, UTC-14:00 .. UTC+14:00
const offsetZone = fc
  .oneof(fc.integer({ min: -840, max: 840 }), fc.constantFrom(-840, -720, 0, 840, 825))
  .map((m) => fixedOffsetZone(m));

const validDateIso = fc
  .integer({ min: MIN_MS, max: MAX_MS })
  .map((ms) => new Date(ms).toISOString());

const hostChars = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 20 }),
  fc.constantFrom('a', 'Z', '0', '.', '-', '_', '/', '\\', 'é', 'ß', '日', '😀'),
);
const longHost = fc
  .array(hostChars, { minLength: 0, maxLength: 80 })
  .map((parts) => parts.join(''));

const pageUrl = fc.oneof(
  fc.string({ maxLength: 300 }),
  fc.webUrl(),
  longHost.map((h) => `https://${h}/path`),
  fc.string({ minLength: 100, maxLength: 400 }).map((s) => `https://${s.replace(/[^a-z0-9]/gi, 'a')}.example.com/`),
  fc.constantFrom('', 'not a url', 'https://', 'https://日本語.jp/', 'http://[::1]/', 'file:///tmp/x'),
);

describe('waczFileName', () => {
  // Feature: in-app-web-archiving, Property 16: Generated WACZ file names are valid
  it('Property 16: generated WACZ file names are valid', () => {
    fc.assert(
      fc.property(pageUrl, validDateIso, (url, dateIso) => {
        const name = waczFileName({ id: 'p', url }, dateIso);
        expect(name.length).toBeGreaterThanOrEqual(1);
        expect(name.length).toBeLessThanOrEqual(255);
        expect(name.endsWith('.wacz')).toBe(true);
        expect(name).toMatch(/^[A-Za-z0-9][A-Za-z0-9.-]*\.wacz$/);
        expect(name).not.toContain('/');
        expect(name).not.toContain('\\');
      }),
      { numRuns: 200 },
    );
  });

  it('uses "page" for an unparseable URL and a compact UTC timestamp', () => {
    expect(waczFileName({ id: 'p', url: 'not a url' }, '2024-03-05T06:07:08.123Z')).toBe(
      'page-20240305T060708Z.wacz',
    );
  });
});

// Feature: in-app-web-archiving, Property 20: Prefill from a valid page passes form validation
describe('mapPageToPrefill + validateFormFields', () => {
  const ARCHIVE_MAX_BYTES = 52_428_800;

  const httpPageUrl = fc
    .tuple(fc.constantFrom('http', 'https'), fc.webUrl({ validSchemes: ['http', 'https'] }))
    .map(([scheme, url]) => url.replace(/^https?:/, `${scheme}:`));

  const title = fc.oneof(
    fc.string({ maxLength: 50 }),
    fc.string({ unit: 'grapheme', maxLength: 50 }),
    fc.constantFrom('', ' ', '   \t\n'),
    fc.integer({ min: 450, max: 1200 }).chain((n) =>
      fc.constantFrom('a', ' ', '😀', 'é', '日', 'e\u0301').map((c) => c.repeat(n)),
    ),
    fc.integer({ min: 500, max: 1500 }).map((n) => ' '.repeat(n) + 'x'),
  );

  const ts = fc.oneof(
    fc.constant(undefined),
    fc.integer({ min: MIN_MS, max: MAX_MS }),
    fc.integer({ min: RANGE_MIN_MS, max: RANGE_MAX_MS }),
    interestingMs,
    interestingMs.map((ms) => (Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : 'invalid')),
    fc.double({ noDefaultInfinity: false, noNaN: false }),
    validDateIso,
    fc.string({ maxLength: 40 }),
    fc.constantFrom('', 'not a date', NaN, Infinity, -Infinity, MAX_MS + 1, MIN_MS - 1),
  );

  const fileName = fc.oneof(
    fc.constant('archive.wacz'),
    fc.constant('Archive.WACZ'),
    fc
      .stringMatching(/^[A-Za-z0-9][A-Za-z0-9.-]{0,40}$/)
      .map((n) => `${n}.wacz`),
    pageUrl.chain((u) => validDateIso.map((d) => waczFileName({ id: 'p', url: u }, d))),
  );

  const waczFile = fc.tuple(fileName, fc.constantFrom(0, 1, 1024, ARCHIVE_MAX_BYTES)).map(([name, size]) => {
    const file = new File(size <= 1024 ? [new Uint8Array(size)] : [], name, { type: 'application/wacz' });
    if (size > 1024) Object.defineProperty(file, 'size', { value: size });
    return file;
  });

  const createdAt = fc
    .oneof(
      fc.integer({ min: MIN_MS, max: MAX_MS }),
      fc.integer({ min: RANGE_MIN_MS, max: RANGE_MAX_MS }),
      interestingMs,
      fc.integer({ min: -9e15, max: 9e15 }),
      fc.constant(NaN),
    )
    .map((ms) => new Date(ms));

  it('Property 20: a Prefill from a valid http/https page passes form validation', () => {
    fc.assert(
      fc.property(httpPageUrl, title, ts, waczFile, createdAt, offsetZone, (url, t, tsValue, file, created, zone) => {
        const page = { id: 'p', url, title: t, ts: tsValue } as unknown as ArchivedPage;
        const prefill = mapPageToPrefill(page, file, created);

        expect(prefill.archiveFile).toBe(file);

        const base = initialFormState();
        const fields = {
          ...base,
          title: prefill.title,
          sameAs: prefill.sameAs,
          archiveFile: prefill.archiveFile,
          archiveDateCreatedAt: prefill.archiveDateCreatedAt,
        };
        expect(validateFormFields(fields)).toEqual({});

        const local = toDatetimeLocal(prefill.archiveDateCreatedAt);
        expect(local).not.toBeNull();
        expect(validateFormFields({ ...fields, archiveDateCreatedAt: local as string })).toEqual({});
        expect(isAtprotoDatetime(prefill.archiveDateCreatedAt)).toBe(true);
        const ms = Date.parse(prefill.archiveDateCreatedAt);
        expect(ms).toBeGreaterThanOrEqual(RANGE_MIN_MS);
        expect(ms).toBeLessThanOrEqual(RANGE_MAX_MS);
        const zoned = toDatetimeLocal(prefill.archiveDateCreatedAt, zone);
        expect(zoned).not.toBeNull();
        expect(validateFormFields({ ...fields, archiveDateCreatedAt: zoned as string })).toEqual({});
      }),
      { numRuns: 300 },
    );
  });
});
