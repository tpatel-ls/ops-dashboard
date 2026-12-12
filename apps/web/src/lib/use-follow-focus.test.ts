// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useFollowFocus } from './use-follow-focus';

afterEach(cleanup);

type Rows = Record<'left' | 'right', string[]>;

/** Two groups; each button is keyed by its group, so a move remounts it. */
function Board({ rows, onFollow }: { rows: Rows; onFollow?: 'forget' }) {
  const { containerRef, follow, forget } = useFollowFocus<HTMLDivElement>(rows);
  return createElement(
    'div',
    { ref: containerRef },
    (['left', 'right'] as const).map((group) =>
      createElement(
        'section',
        { key: group },
        rows[group].map((item) =>
          createElement(
            'button',
            {
              key: `${group}-${item}`,
              type: 'button',
              'data-follow-focus': `${item}-move`,
              onClick: (event: { currentTarget: HTMLElement }) => {
                follow(event.currentTarget);
                if (onFollow === 'forget') forget();
              },
            },
            `${item} in ${group}`,
          ),
        ),
      ),
    ),
  );
}

describe('useFollowFocus', () => {
  it('refocuses the control after its row is remounted in another group', () => {
    const view = render(createElement(Board, { rows: { left: ['a', 'b'], right: [] } }));
    const button = screen.getByRole('button', { name: 'a in left' });
    button.focus();
    button.click();

    view.rerender(createElement(Board, { rows: { left: ['b'], right: ['a'] } }));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'a in right' }));
  });

  it('does nothing once the failed write is forgotten', () => {
    const props = { rows: { left: ['a'], right: [] }, onFollow: 'forget' as const };
    const view = render(createElement(Board, props));
    const button = screen.getByRole('button', { name: 'a in left' });
    button.focus();
    button.click();
    button.blur();

    view.rerender(createElement(Board, { ...props, rows: { left: [], right: ['a'] } }));

    expect(document.activeElement).toBe(document.body);
  });

  it('leaves focus alone when the user has moved it elsewhere', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    const view = render(createElement(Board, { rows: { left: ['a'], right: [] } }));
    screen.getByRole('button', { name: 'a in left' }).click();
    outside.focus();

    view.rerender(createElement(Board, { rows: { left: [], right: ['a'] } }));

    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
