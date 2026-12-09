// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_CHAT_QUESTION_LENGTH } from '@/lib/ask-context';
import { ChatPanel } from './chat-panel';

afterEach(cleanup);

function panelProps(loading: boolean, onSubmit = vi.fn()) {
  return {
    messages: [],
    input: '会議の準備',
    onInputChange: vi.fn(),
    onSubmit,
    loading,
  };
}

function renderPanel() {
  const onSubmit = vi.fn();
  const view = render(createElement(ChatPanel, panelProps(false, onSubmit)));
  return { onSubmit, view, field: screen.getByPlaceholderText('Ask about your work') };
}

describe('ChatPanel', () => {
  it('sends the question on Enter', () => {
    const { onSubmit, field } = renderPanel();

    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 });

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('leaves the Enter that confirms an IME conversion to the input method', () => {
    const { onSubmit, field } = renderPanel();

    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13, isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('stops the question at the length the chat route reads', () => {
    const { field } = renderPanel();

    expect((field as HTMLTextAreaElement).maxLength).toBe(MAX_CHAT_QUESTION_LENGTH);
  });

  it('returns focus to the input once the answer settles', () => {
    const { onSubmit, view, field } = renderPanel();
    field.focus();

    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 });
    view.rerender(createElement(ChatPanel, panelProps(true, onSubmit)));
    field.blur();
    view.rerender(createElement(ChatPanel, panelProps(false, onSubmit)));

    expect(document.activeElement).toBe(field);
  });

  it('returns focus to the input after sending with the button', () => {
    const { onSubmit, view, field } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    view.rerender(createElement(ChatPanel, panelProps(true, onSubmit)));
    view.rerender(createElement(ChatPanel, panelProps(false, onSubmit)));

    expect(document.activeElement).toBe(field);
  });

  it('leaves focus alone if the user moved it while the answer loaded', () => {
    const { onSubmit, view, field } = renderPanel();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);

    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 });
    view.rerender(createElement(ChatPanel, panelProps(true, onSubmit)));
    elsewhere.focus();
    view.rerender(createElement(ChatPanel, panelProps(false, onSubmit)));

    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});

describe('ChatPanel input height', () => {
  function heightProps(input: string) {
    return { messages: [], input, onInputChange: vi.fn(), onSubmit: vi.fn(), loading: false };
  }

  it('shrinks back once a multi-line question is sent and the input clears', () => {
    // jsdom has no layout, so report a height that follows the line count.
    const scrollHeight = vi
      .spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(function (this: HTMLTextAreaElement) {
        return 24 * Math.max(1, this.value.split('\n').length);
      });
    const view = render(createElement(ChatPanel, heightProps('one\ntwo\nthree')));
    const field = screen.getByPlaceholderText('Ask about your work');
    expect(field.style.height).toBe('72px');

    view.rerender(createElement(ChatPanel, heightProps('')));

    expect(field.style.height).toBe('24px');
    scrollHeight.mockRestore();
  });
});

describe('ChatPanel messages', () => {
  it('says who wrote each message, since the avatars are decorative', () => {
    // jsdom has no layout, so the auto-scroll to the newest message is a stub.
    Element.prototype.scrollIntoView = vi.fn();
    render(
      createElement(ChatPanel, {
        messages: [
          { id: 'q', role: 'user', text: 'What is overdue?' },
          { id: 'a', role: 'assistant', text: 'Nothing is overdue.' },
        ],
        input: '',
        onInputChange: vi.fn(),
        onSubmit: vi.fn(),
        loading: false,
      }),
    );

    const log = screen.getByRole('log');
    expect(log.textContent).toContain('You: What is overdue?');
    expect(log.textContent).toContain('Assistant: Nothing is overdue.');
  });

  it('jumps to the newest message instead of animating when motion is reduced', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const matchMedia = vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    render(
      createElement(ChatPanel, {
        messages: [{ id: 'q', role: 'user', text: 'What is overdue?' }],
        input: '',
        onInputChange: vi.fn(),
        onSubmit: vi.fn(),
        loading: false,
      }),
    );
    vi.unstubAllGlobals();

    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto' });
  });

  it('animates the scroll to the newest message otherwise', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    render(
      createElement(ChatPanel, {
        messages: [{ id: 'q', role: 'user', text: 'What is overdue?' }],
        input: '',
        onInputChange: vi.fn(),
        onSubmit: vi.fn(),
        loading: false,
      }),
    );
    vi.unstubAllGlobals();

    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth' });
  });
});
