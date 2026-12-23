import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { ARCHIVE_MAX_BYTES } from './archiveLimits';
import { validateFormFields, type FormFields } from '../formValidation';

/** Creates a File whose reported size is `size`, without allocating that many bytes. */
function fileOfSize(size: number): File {
  const file = new File([new Uint8Array(1)], 'archive.wacz', { type: 'application/wacz' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function fields(archiveFile: File): FormFields {
  return {
    title: 'Valid Title',
    description: '',
    archiveFile,
    coverImage: null,
    bskyPostRef: '',
    sameAs: ['https://example.com'],
    tags: [],
    archiveDateCreatedAt: '2024-01-01T00:00:00',
    uploadedAt: '',
  };
}

describe('ARCHIVE_MAX_BYTES', () => {
  it('equals archiveFile.maxSize in the session lexicon', () => {
    const lexicon = JSON.parse(
      readFileSync(resolve(__dirname, '../../../lexicons/at/archiving/session.json'), 'utf-8'),
    );
    const found: number[] = [];
    const walk = (node: unknown, key?: string): void => {
      if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if (k === 'archiveFile' && v && typeof v === 'object' && 'maxSize' in v) {
            found.push((v as { maxSize: number }).maxSize);
          }
          walk(v, k);
        }
      }
    };
    walk(lexicon);
    expect(found).toHaveLength(1);
    expect(ARCHIVE_MAX_BYTES).toBe(found[0]);
  });

  it('is 52,428,800 bytes', () => {
    expect(ARCHIVE_MAX_BYTES).toBe(52_428_800);
  });

  it('accepts a file of exactly 52,428,800 bytes in validateFormFields', () => {
    expect(validateFormFields(fields(fileOfSize(52_428_800))).archiveFile).toBeUndefined();
  });

  it('rejects a file of 52,428,801 bytes in validateFormFields', () => {
    expect(validateFormFields(fields(fileOfSize(52_428_801))).archiveFile).toBeDefined();
  });
});
