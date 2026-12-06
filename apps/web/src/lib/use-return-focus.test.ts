// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useReturnFocus } from './use-return-focus';

afterEach(cleanup);

function Disclosure() {
  const [open, setOpen] = useState(false);
  const triggerRef = useReturnFocus<HTMLButtonElement>(open);
  return open
    ? createElement(
        'div',
        null,
        createElement('button', { type: 'button', onClick: () => setOpen(false) }, 'Cancel'),
        createElement('input', { 'aria-label': 'Elsewhere' }),
      )
    : createElement(
        'button',
        { type: 'button', ref: triggerRef, onClick: () => setOpen(true) },
        'Add',
      );
}

describe('useReturnFocus', () => {
  it('does not take focus on the first render', () => {
    render(createElement(Disclosure));
    expect(document.activeElement).toBe(document.body);
  });

  it('refocuses the remounted trigger when the panel closes', () => {
    render(createElement(Disclosure));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    // Clicking Cancel unmounts it, which is what dropped focus to the body.
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }));
  });

  it('leaves focus alone when something else already holds it', () => {
    render(createElement(Disclosure));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
