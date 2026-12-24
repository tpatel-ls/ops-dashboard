import { describe, expect, it } from 'vitest';
import Fuse from 'fuse.js';
import { matchesPaletteEntry, orderTaskMatches } from './palette-match';

describe('matchesPaletteEntry', () => {
  it('keeps every entry for a blank query', () => {
    expect(matchesPaletteEntry('', ['Settings'])).toBe(true);
    expect(matchesPaletteEntry('   ', ['Settings'])).toBe(true);
  });

  it('matches the label or a keyword, ignoring case and width', () => {
    expect(matchesPaletteEntry('sett', ['Settings'])).toBe(true);
    expect(matchesPaletteEntry('ROLL', ['Review today', 'daily', 'review', 'roll forward'])).toBe(
      true,
    );
    expect(matchesPaletteEntry('ｓｅｔｔｉｎｇｓ', ['Settings'])).toBe(true);
    expect(matchesPaletteEntry('inbox', ['Settings'])).toBe(false);
  });

  it('requires every query word to match somewhere', () => {
    const lane = ['Switch to Personal', 'switch', 'context', 'Personal'];
    expect(matchesPaletteEntry('switch personal', lane)).toBe(true);
    expect(matchesPaletteEntry('switch acme', lane)).toBe(false);
  });
});

describe('orderTaskMatches', () => {
  const copy = (
    id: string,
    status: 'todo' | 'done',
    updatedAt: string,
    title = 'Weekly review',
  ) => ({
    id,
    title,
    status,
    updatedAt,
  });

  it('lists the open copy of a repeating task before its done copies', () => {
    const tasks = [
      copy('a', 'done', '2026-12-01T12:00:00.000Z'),
      copy('b', 'done', '2026-12-08T12:00:00.000Z'),
      copy('c', 'todo', '2026-12-08T12:00:00.000Z'),
    ];
    const fuse = new Fuse(tasks, { keys: ['title'], includeScore: true });

    expect(orderTaskMatches(fuse.search('weekly review')).map((task) => task.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });

  it('still puts a better match first when it is done', () => {
    const exact = copy('a', 'done', '2026-12-01T12:00:00.000Z');
    const loose = copy('b', 'todo', '2026-12-08T12:00:00.000Z', 'Review the weekly numbers');

    expect(
      orderTaskMatches([
        { item: loose, score: 0.4 },
        { item: exact, score: 0.01 },
      ]),
    ).toEqual([exact, loose]);
  });
});
