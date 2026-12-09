// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useRemovalFocus } from './use-removal-focus';

afterEach(cleanup);

function List({ items }: { items: string[] }) {
  const { containerRef, remember } = useRemovalFocus<HTMLDivElement>(items);
  return createElement(
    'div',
    { ref: containerRef, tabIndex: -1, 'aria-label': 'List' },
    items.map((item) =>
      createElement(
        'button',
        {
          key: item,
          type: 'button',
          'data-removal-focus': '',
          onClick: (event: { currentTarget: HTMLElement }) => remember(event.currentTarget),
        },
        item,
      ),
    ),
  );
}

function removeFocused(view: ReturnType<typeof render>, name: string, rest: string[]) {
  const button = screen.getByRole('button', { name });
  button.focus();
  button.click();
  view.rerender(createElement(List, { items: rest }));
}

describe('useRemovalFocus', () => {
  it('moves focus to the row that took the removed row’s place', () => {
    const view = render(createElement(List, { items: ['a', 'b', 'c'] }));

    removeFocused(view, 'b', ['a', 'c']);

    expect(document.activeElement?.textContent).toBe('c');
  });

  it('moves focus back to the new last row when the last one goes', () => {
    const view = render(createElement(List, { items: ['a', 'b'] }));

    removeFocused(view, 'b', ['a']);

    expect(document.activeElement?.textContent).toBe('a');
  });

  it('focuses the list itself once it is empty', () => {
    const view = render(createElement(List, { items: ['a'] }));

    removeFocused(view, 'a', []);

    expect(document.activeElement).toBe(screen.getByLabelText('List'));
  });

  it('leaves focus alone when the user has moved it elsewhere', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    const view = render(createElement(List, { items: ['a', 'b'] }));
    screen.getByRole('button', { name: 'a' }).click();
    outside.focus();

    view.rerender(createElement(List, { items: ['b'] }));

    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('lands on the same action in the next row when rows have several', () => {
    function Rows({ items }: { items: string[] }) {
      const { containerRef, remember } = useRemovalFocus<HTMLDivElement>(items);
      const action = (item: string, group: string) =>
        createElement(
          'button',
          {
            key: group,
            type: 'button',
            'data-removal-focus': group,
            onClick: (event: { currentTarget: HTMLElement }) => remember(event.currentTarget),
          },
          `${group} ${item}`,
        );
      return createElement(
        'div',
        { ref: containerRef, tabIndex: -1 },
        items.map((item) =>
          createElement('div', { key: item }, [action(item, 'dismiss'), action(item, 'delete')]),
        ),
      );
    }
    const view = render(createElement(Rows, { items: ['a', 'b'] }));
    const button = screen.getByRole('button', { name: 'delete a' });
    button.focus();
    button.click();

    view.rerender(createElement(Rows, { items: ['b'] }));

    expect(document.activeElement?.textContent).toBe('delete b');
  });
});
