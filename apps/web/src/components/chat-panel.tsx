'use client';

import { useRef, useEffect, useLayoutEffect } from 'react';
import { Send, Bot, User, Loader2, KeyRound } from 'lucide-react';
import { cn } from '@ops-dashboard/ui';
import { MAX_CHAT_QUESTION_LENGTH } from '@/lib/ask-context';
import { isComposingKeyEvent } from '@/lib/hotkeys';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  loading?: boolean;
  error?: boolean;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: () => void;
  loading: boolean;
  noKey?: boolean;
}

export function ChatPanel({
  messages,
  input,
  onInputChange,
  onSubmit,
  loading,
  noKey,
}: ChatPanelProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-scroll to bottom when messages change. An explicit smooth behavior
  // overrides the global reduced-motion `scroll-behavior: auto` rule, so ask
  // the media query directly.
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    bottomRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
  }, [messages]);

  // Size the input from its value rather than in onChange alone. Sending a
  // question clears the value from the parent, and a suggested prompt fills
  // it there too; neither fires onChange, so the field stayed tall after a
  // multi-line question was sent.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 120)}px`;
  }, [input]);

  // The input and the send button are disabled while an answer loads, and
  // disabling the focused element drops its focus, so every question left the
  // user clicking back into the field to ask a follow-up. Hand focus back to
  // the input once the answer settles, unless the user has moved focus on.
  const refocusAfterAnswer = useRef(false);
  useEffect(() => {
    if (loading || !refocusAfterAnswer.current) return;
    refocusAfterAnswer.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    textareaRef.current?.focus();
  }, [loading]);

  function submit() {
    refocusAfterAnswer.current = true;
    onSubmit();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (isComposingKeyEvent(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!loading && input.trim()) submit();
    }
  }

  const isEmpty = messages.length === 0;

  return (
    <div className="surface flex h-[min(680px,calc(100dvh-10rem))] min-h-[420px] flex-col overflow-hidden">
      {/* Message list */}
      <div
        className="flex-1 scrollbar-thin overflow-y-auto p-3 sm:p-4 md:p-6"
        role="log"
        aria-live="polite"
      >
        {isEmpty ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 py-16 text-center">
            <div className="bg-primary-soft flex size-12 items-center justify-center rounded-full">
              <Bot className="text-primary size-5" aria-hidden />
            </div>
            <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
              Ask anything
            </div>
            <h2 className="text-base font-semibold">Project intelligence</h2>
            <p className="text-muted-foreground max-w-sm text-sm">
              Ask about organizations, project status, deadlines, and open tasks.
            </p>
            <div className="grid w-full max-w-sm gap-2 sm:grid-cols-2">
              {['What is overdue?', 'What should I do next?', 'Summarize LSG work'].map(
                (prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      onInputChange(prompt);
                      textareaRef.current?.focus();
                    }}
                    className="bg-card text-muted-foreground hover:bg-accent hover:text-foreground min-h-10 rounded-md border px-3 py-2 text-left text-xs"
                  >
                    {prompt}
                  </button>
                ),
              )}
            </div>
            {noKey && (
              <div className="border-warning/40 bg-warning/10 text-warning mt-2 flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                <KeyRound className="size-4 shrink-0" aria-hidden />
                <span>
                  Add <code className="kbd">ANTHROPIC_API_KEY</code> to{' '}
                  <code className="kbd">.env.local</code> to chat with your data.
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={cn('flex gap-3', msg.role === 'user' ? 'flex-row-reverse' : 'flex-row')}
              >
                {/* Avatar */}
                <div
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-full',
                    msg.role === 'user'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-primary-soft text-primary',
                  )}
                >
                  {msg.role === 'user' ? (
                    <User className="size-3.5" aria-hidden />
                  ) : (
                    <Bot className="size-3.5" aria-hidden />
                  )}
                </div>

                {/* Bubble */}
                <div
                  className={cn(
                    'max-w-[88%] rounded-lg px-3 py-2.5 text-sm leading-relaxed sm:max-w-[78%] sm:px-4 sm:py-3',
                    msg.role === 'user'
                      ? 'bg-primary text-primary-foreground'
                      : 'surface-flat text-foreground',
                    msg.error && 'border-destructive/30 text-destructive',
                  )}
                >
                  {/* The avatars are decorative, so without this the log read
                      questions and answers with no sign of who said which. */}
                  <span className="sr-only">{msg.role === 'user' ? 'You: ' : 'Assistant: '}</span>
                  {msg.loading ? (
                    <span className="text-muted-foreground flex items-center gap-2">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      Thinking…
                    </span>
                  ) : (
                    <span className="whitespace-pre-wrap">{msg.text}</span>
                  )}
                </div>
              </div>
            ))}

            {/* Inline no-key notice when it surfaces after a send */}
            {noKey && messages.length > 0 && (
              <div className="border-warning/40 bg-warning/10 text-warning flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                <KeyRound className="size-4 shrink-0" aria-hidden />
                <span>
                  Add <code className="kbd">ANTHROPIC_API_KEY</code> to{' '}
                  <code className="kbd">.env.local</code> to chat with your data.
                </span>
              </div>
            )}
            <div ref={bottomRef} aria-hidden />
          </div>
        )}
      </div>

      {/* Divider */}
      <div className="hairline border-t" />

      {/* Input row */}
      <div className="flex items-end gap-2 p-3 md:p-4">
        <textarea
          ref={textareaRef}
          className="input min-h-[40px] flex-1 resize-none leading-relaxed"
          rows={1}
          placeholder="Ask about your work"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
          maxLength={MAX_CHAT_QUESTION_LENGTH}
          aria-label="Chat input"
        />
        <button
          type="button"
          onClick={submit}
          disabled={loading || !input.trim()}
          aria-label="Send message"
          className={cn(
            'inline-flex size-11 shrink-0 items-center justify-center rounded-md transition-colors',
            loading || !input.trim()
              ? 'bg-muted text-muted-foreground cursor-not-allowed'
              : 'bg-primary text-primary-foreground hover:opacity-90',
          )}
        >
          {loading ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Send className="size-4" aria-hidden />
          )}
        </button>
      </div>
    </div>
  );
}
