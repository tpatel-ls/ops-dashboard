import { describe, expect, it } from 'vitest';
import { timeBlockColumns } from './time-block-columns';

describe('timeBlockColumns', () => {
  it('gives a block that overlaps nothing the full width', () => {
    expect(timeBlockColumns([{ id: 'a', start: 540, end: 600 }]).get('a')).toEqual({
      column: 0,
      columns: 1,
    });
  });

  it('puts two blocks at the same time side by side', () => {
    const layout = timeBlockColumns([
      { id: 'a', start: 540, end: 600 },
      { id: 'b', start: 540, end: 600 },
    ]);
    expect(layout.get('a')).toEqual({ column: 0, columns: 2 });
    expect(layout.get('b')).toEqual({ column: 1, columns: 2 });
  });

  it('does not treat a block that starts as another ends as overlapping', () => {
    const layout = timeBlockColumns([
      { id: 'a', start: 540, end: 600 },
      { id: 'b', start: 600, end: 660 },
    ]);
    expect(layout.get('a')).toEqual({ column: 0, columns: 1 });
    expect(layout.get('b')).toEqual({ column: 0, columns: 1 });
  });

  it('shares one column count across a chain of overlaps and reuses freed columns', () => {
    // a 09:00-11:00 holds column 0; b 09:30-10:00 and c 10:00-10:30 take turns
    // in column 1; d 12:00 starts a new group.
    const layout = timeBlockColumns([
      { id: 'c', start: 600, end: 630 },
      { id: 'a', start: 540, end: 660 },
      { id: 'd', start: 720, end: 750 },
      { id: 'b', start: 570, end: 600 },
    ]);
    expect(layout.get('a')).toEqual({ column: 0, columns: 2 });
    expect(layout.get('b')).toEqual({ column: 1, columns: 2 });
    expect(layout.get('c')).toEqual({ column: 1, columns: 2 });
    expect(layout.get('d')).toEqual({ column: 0, columns: 1 });
  });

  it('places a longer block first when two start together, whatever the input order', () => {
    const layout = timeBlockColumns([
      { id: 'short', start: 540, end: 570 },
      { id: 'long', start: 540, end: 660 },
    ]);
    expect(layout.get('long')).toEqual({ column: 0, columns: 2 });
    expect(layout.get('short')).toEqual({ column: 1, columns: 2 });
  });

  it('skips spans with an unreadable start or end', () => {
    const layout = timeBlockColumns([
      { id: 'a', start: 540, end: 600 },
      { id: 'bad', start: Number.NaN, end: 600 },
    ]);
    expect(layout.get('a')).toEqual({ column: 0, columns: 1 });
    expect(layout.has('bad')).toBe(false);
  });
});
