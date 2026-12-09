// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

const fetchWithTimeout = vi.fn();
vi.mock('@/lib/fetch-timeout', () => ({ fetchWithTimeout }));

const { default: AskPage } = await import('./page');

// jsdom has no layout, so the chat log's scroll to the newest message is a stub.
Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  cleanup();
  fetchWithTimeout.mockReset();
});

async function ask(question: string) {
  render(createElement(AskPage));
  const field = screen.getByRole('textbox', { name: 'Chat input' }) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: question } });
  await act(async () => {
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 });
  });
  return field;
}

describe('AskPage', () => {
  it('puts the question back in the input when the request fails', async () => {
    fetchWithTimeout.mockRejectedValue(new TypeError('Failed to fetch'));

    const field = await ask('What is overdue this week?');

    expect(screen.getByRole('log').textContent).toContain('Network error');
    expect(field.value).toBe('What is overdue this week?');
  });

  it('puts the question back when the route answers with an error', async () => {
    fetchWithTimeout.mockResolvedValue(
      new Response(JSON.stringify({ ok: false, reason: 'error' }), { status: 200 }),
    );

    const field = await ask('What is overdue this week?');

    expect(screen.getByRole('log').textContent).toContain('Something went wrong');
    expect(field.value).toBe('What is overdue this week?');
  });

  it('leaves the input empty once the question is answered', async () => {
    fetchWithTimeout.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, answer: 'Nothing is overdue.' }), { status: 200 }),
    );

    const field = await ask('What is overdue this week?');

    expect(screen.getByRole('log').textContent).toContain('Nothing is overdue.');
    expect(field.value).toBe('');
  });
});
