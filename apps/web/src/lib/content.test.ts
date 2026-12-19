import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  putRecord: vi.fn(async (_table: string, record: unknown) => record),
  patchRecord: vi.fn(async (_table: string, _id: string, patch: object) => patch),
}));

vi.mock('./records', async () => {
  const actual = await vi.importActual<typeof import('./records')>('./records');
  return {
    ...actual,
    newRecord: (fields: object) => ({
      id: 'content-test',
      createdAt: '2026-08-28T12:00:00.000Z',
      updatedAt: '2026-08-28T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
      ...fields,
    }),
    putRecord: mocks.putRecord,
    patchRecord: mocks.patchRecord,
  };
});

import { compareContentOrder, contentPublishLabel, createContent, updateContent } from './content';

describe('content links', () => {
  beforeEach(() => {
    mocks.putRecord.mockClear();
    mocks.patchRecord.mockClear();
  });

  it('accepts normalized absolute web links', async () => {
    await expect(
      createContent({ title: 'Launch post', url: '  https://example.test/post  ' }),
    ).resolves.toMatchObject({ url: 'https://example.test/post' });
  });

  it('keeps safe dashboard-relative links', async () => {
    await expect(
      createContent({ title: 'Launch post', url: '  /launch  ' }),
    ).resolves.toMatchObject({ url: '/launch' });
  });

  it.each([
    'relative',
    '//example.test/path',
    'javascript:alert(1)',
    'https://user:secret@example.test',
  ])('rejects unsafe link %s', (url) => {
    expect(() => createContent({ title: 'Launch post', url })).toThrow('Content URL');
    expect(mocks.putRecord).not.toHaveBeenCalled();
  });
});

describe('compareContentOrder', () => {
  it('uses title and id ties for stable pipeline ordering', () => {
    const items = [
      { id: 'z', title: 'Beta', order: 1 },
      { id: 'b', title: 'Alpha', order: 1 },
      { id: 'a', title: 'Alpha', order: 1 },
    ];

    expect(items.sort(compareContentOrder).map((item) => item.id)).toEqual(['a', 'b', 'z']);
  });

  it('puts malformed synced order values after valid items', () => {
    const items = [
      { id: 'invalid', title: 'Alpha', order: Number.NaN },
      { id: 'valid', title: 'Zulu', order: 2 },
    ];

    expect(items.sort(compareContentOrder).map((item) => item.id)).toEqual(['valid', 'invalid']);
  });

  it('keeps content ordering available when a synced title is malformed', () => {
    const malformed = { id: 'malformed', title: null as never, order: 1 };
    const valid = { id: 'valid', title: 'Launch', order: 1 };

    expect([valid, malformed].sort(compareContentOrder).map((item) => item.id)).toEqual([
      'malformed',
      'valid',
    ]);
  });
});

describe('updateContent', () => {
  it('rejects a malformed publish date', async () => {
    expect(() => {
      updateContent('content-1', { publishDate: '2026-13-40' });
    }).toThrow('Content publish date must be a valid calendar day.');
    expect(mocks.patchRecord).not.toHaveBeenCalled();
  });

  it('accepts a valid publish date and forwards normalized patch fields', async () => {
    await expect(updateContent('content-1', { publishDate: '2026-09-12' })).resolves.toMatchObject({
      publishDate: '2026-09-12',
    });
  });
});

describe('contentPublishLabel', () => {
  const today = '2026-11-19';
  const short = (date: Date) =>
    date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  it('adds the year to a publish day in another year', () => {
    expect(contentPublishLabel('2025-09-19', today)).toBe(
      new Date(2025, 8, 19).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    );
    expect(contentPublishLabel('2025-09-19', today)).toContain('2025');
  });

  it('labels a real calendar day in the local month and day', () => {
    expect(contentPublishLabel('2026-09-19', today)).toBe(short(new Date(2026, 8, 19)));
  });

  it('does not shift the day backwards in timezones west of UTC', () => {
    // `new Date('2026-01-01')` is midnight UTC, which is Dec 31 locally in the
    // Americas. The label must stay on the stored calendar day.
    expect(contentPublishLabel('2026-01-01', today)).toBe(short(new Date(2026, 0, 1)));
  });

  it('labels a synced timestamp by its local day, as the editor shows it', () => {
    // Concatenating 'T00:00:00' onto a timestamp once rendered "Invalid Date";
    // the card now reads it the way the edit form's date field does.
    expect(contentPublishLabel(new Date(2026, 8, 19, 22, 0).toISOString(), today)).toBe(
      short(new Date(2026, 8, 19)),
    );
  });

  it('has no label for a value the write path would have rejected', () => {
    expect(contentPublishLabel(undefined, today)).toBeUndefined();
    expect(contentPublishLabel('', today)).toBeUndefined();
    expect(contentPublishLabel('2026-02-30', today)).toBeUndefined();
    expect(contentPublishLabel('not-a-day', today)).toBeUndefined();
  });

  it('never returns the literal Invalid Date string', () => {
    for (const value of ['2026-09-19T10:00:00.000Z', '2026-02-30', 'not-a-day']) {
      expect(contentPublishLabel(value, today)).not.toBe('Invalid Date');
    }
  });
});

describe('content field bounds', () => {
  beforeEach(() => {
    mocks.putRecord.mockClear();
    mocks.patchRecord.mockClear();
  });

  it('accepts a title at the limit and rejects one past it', async () => {
    await expect(createContent({ title: 'a'.repeat(500) })).resolves.toMatchObject({
      title: 'a'.repeat(500),
    });
    expect(() => createContent({ title: 'a'.repeat(501) })).toThrow(
      'Content title must contain at most 500 characters.',
    );
  });

  it('counts the title bound in characters, not UTF-16 units', async () => {
    // An astral character costs two UTF-16 units, so a `.length` bound would
    // reject a title half the documented limit.
    await expect(createContent({ title: '\u{1F600}'.repeat(500) })).resolves.toMatchObject({
      type: 'video',
    });
  });

  it('bounds the channel, domain reference, and outline', () => {
    // The editor shows these messages verbatim, so a field the user typed
    // names itself and its limit; "details" left them guessing which one.
    expect(() => createContent({ title: 'Post', channel: 'c'.repeat(201) })).toThrow(
      'Content channel must contain at most 200 characters.',
    );
    expect(() => createContent({ title: 'Post', domainId: 'd'.repeat(129) })).toThrow(
      'Content details must be valid.',
    );
    expect(() => updateContent('content-1', { outline: 'o'.repeat(4001) })).toThrow(
      'Content outline must contain at most 4000 characters.',
    );
  });

  it('rejects non-string metadata without leaking a type error', () => {
    expect(() => createContent({ title: 'Post', channel: 42 as never })).toThrow(
      'Content details must be valid.',
    );
    expect(() => updateContent('content-1', { domainId: 42 as never })).toThrow(
      'Content details must be valid.',
    );
    expect(() => updateContent('content-1', { url: 42 as never })).toThrow(
      'Content URL must be valid.',
    );
    expect(mocks.putRecord).not.toHaveBeenCalled();
    expect(mocks.patchRecord).not.toHaveBeenCalled();
  });

  it('bounds the link even when it is otherwise a safe URL', () => {
    const long = `https://example.test/${'a'.repeat(2048)}`;

    expect(() => createContent({ title: 'Post', url: long })).toThrow(
      'Content URL must contain at most 2048 characters.',
    );
    expect(mocks.putRecord).not.toHaveBeenCalled();
  });
});
