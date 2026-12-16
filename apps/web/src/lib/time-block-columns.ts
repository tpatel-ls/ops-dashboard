/** A drawn time block: where it starts and ends on its grid, in any one unit. */
export interface TimeBlockSpan {
  id: string;
  start: number;
  end: number;
}

/** Which side-by-side column a block takes, out of how many its group needs. */
export interface TimeBlockColumn {
  column: number;
  columns: number;
}

/**
 * Side-by-side columns for time blocks that overlap on a grid.
 *
 * The week calendar and the Today rail drew every block across the full width
 * of its day, so two blocks that overlapped (two 09:00 meetings, or a long
 * block with a short one inside it) were stacked on the same spot. The later
 * one covered the earlier one completely, which left it unreadable and
 * impossible to click open.
 *
 * Blocks that overlap, directly or through a chain of overlaps, form a group.
 * Each block takes the first column whose previous block has ended, and every
 * block in a group is given the group's column count so they share the width
 * evenly. A block that only touches another (one ends at 10:00, the next
 * starts at 10:00) does not overlap it. Spans with no positive length are
 * treated as ending where they start.
 */
export function timeBlockColumns(spans: readonly TimeBlockSpan[]): Map<string, TimeBlockColumn> {
  const sorted = spans
    .filter((span) => Number.isFinite(span.start) && Number.isFinite(span.end))
    .map((span) => ({ ...span, end: Math.max(span.start, span.end) }))
    .sort((a, b) => a.start - b.start || b.end - a.end || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const layout = new Map<string, TimeBlockColumn>();
  let group: Array<{ id: string; column: number }> = [];
  let columnEnds: number[] = [];
  let groupEnd = Number.NEGATIVE_INFINITY;

  const closeGroup = () => {
    for (const { id, column } of group) layout.set(id, { column, columns: columnEnds.length });
    group = [];
    columnEnds = [];
  };

  for (const span of sorted) {
    if (group.length > 0 && span.start >= groupEnd) closeGroup();
    let column = columnEnds.findIndex((end) => end <= span.start);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(span.end);
    } else {
      columnEnds[column] = span.end;
    }
    group.push({ id: span.id, column });
    groupEnd = group.length === 1 ? span.end : Math.max(groupEnd, span.end);
  }
  closeGroup();
  return layout;
}
