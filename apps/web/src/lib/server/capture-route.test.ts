import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createMessage: vi.fn(),
  aiConfigured: false,
  createAdminClient: vi.fn(),
  getSingleUserId: vi.fn(),
  requestAllowed: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/lib/server/ai', () => ({
  getAnthropic: () => (mocks.aiConfigured ? { messages: { create: mocks.createMessage } } : null),
  MODELS: { triage: 'test-model' },
}));
vi.mock('@/lib/server/guard', () => ({
  requestAllowed: mocks.requestAllowed,
  bearerSecretMatches: (authorization: string | null, secret: string | undefined) =>
    authorization === `Bearer ${secret}`,
}));
vi.mock('@/lib/server/timezone', () => ({
  normalizeTimezoneOffset: () => undefined,
  timeZoneOffsetMinutes: () => undefined,
}));
vi.mock('@/lib/server/capture-time', () => ({
  captureCallerInstant: (iso: string) => iso,
  captureParserNow: () => new Date(),
}));
vi.mock('@/lib/server/input', () => ({
  boundedText: (value: unknown) => (typeof value === 'string' ? value.trim() : ''),
}));
vi.mock('@/lib/server/triage-result', () => ({
  normalizeTriageResult: (input: unknown) => input ?? null,
}));
vi.mock('@/lib/journal-source', () => ({ journalEntrySource: (source: string) => source }));
vi.mock('@/lib/sync/mapping', () => ({
  SYNC_TABLES: {
    tasks: 'tasks',
    journalEntries: 'journal_entries',
    captures: 'captures',
    notifications: 'notifications',
  },
  toRow: (record: object) => record,
}));
vi.mock('@/utils/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
  getSingleUserId: mocks.getSingleUserId,
}));
vi.mock('@/utils/supabase/server', () => ({ createClient: vi.fn().mockResolvedValue(null) }));

import { MAX_ROUTED_TITLE_LENGTH } from '@/lib/brain-dump-result';
import { POST } from '../../app/api/capture/route';

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.aiConfigured = false;
});

describe('capture API persistence', () => {
  it('does not acknowledge watch captures when persistence is unavailable', async () => {
    vi.stubEnv('OPS_API_SECRET', 'watch-secret');
    mocks.createAdminClient.mockReturnValue(null);
    const request = new Request('https://dashboard.example/api/capture', {
      method: 'POST',
      headers: {
        authorization: 'Bearer watch-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ raw: 'Call the customer' }),
    });

    const response = await POST(request);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      ok: false,
      reason: 'persistence-unavailable',
    });
  });

  it('keeps a long capture without AI within the task title limit', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    const raw = `Call the customer about ${'the renewal '.repeat(100)}`.trim();
    const request = new Request('https://dashboard.example/api/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raw }),
    });

    const response = await POST(request);
    const body = (await response.json()) as { record: { title: string; notes?: string } };

    expect(Array.from(body.record.title).length).toBeLessThanOrEqual(MAX_ROUTED_TITLE_LENGTH);
    expect(raw.startsWith(body.record.title)).toBe(true);
    expect(body.record.notes).toBe(raw);
  });

  it('leaves a short capture without AI as its own title', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    const request = new Request('https://dashboard.example/api/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raw: 'Call the customer' }),
    });

    const body = (await (await POST(request)).json()) as {
      record: { title: string; notes?: string };
    };

    expect(body.record.title).toBe('Call the customer');
    expect(body.record.notes).toBeUndefined();
  });

  it('keeps the full text when the AI reply was cut off', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    mocks.aiConfigured = true;
    mocks.createMessage.mockResolvedValue({
      stop_reason: 'max_tokens',
      content: [
        { type: 'tool_use', name: 'route_capture', input: { kind: 'task', title: 'Call the c' } },
      ],
    });
    const request = new Request('https://dashboard.example/api/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raw: 'Call the customer' }),
    });

    const body = (await (await POST(request)).json()) as { record: { title: string } };

    expect(mocks.createMessage).toHaveBeenCalledOnce();
    expect(body.record.title).toBe('Call the customer');
  });

  it('keeps the priority and tags typed into a title the model returned as is', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    mocks.aiConfigured = true;
    const capture = async (extra: object) => {
      mocks.createMessage.mockResolvedValue({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            name: 'route_capture',
            input: { kind: 'task', title: 'Fix the login #web !!', ...extra },
          },
        ],
      });
      const request = new Request('https://dashboard.example/api/capture', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ raw: 'Fix the login #web !!' }),
      });
      return ((await (await POST(request)).json()) as { record: object }).record;
    };

    expect(await capture({ priority: 0, tags: ['bugs'] })).toMatchObject({
      title: 'Fix the login',
      priority: 2,
      tags: ['web', 'bugs'],
    });
    expect(await capture({ priority: 3 })).toMatchObject({ priority: 3, tags: ['web'] });
  });

  it('keeps the stored capture notification within the feed title limit', async () => {
    vi.stubEnv('OPS_API_SECRET', 'watch-secret');
    const writes: Array<{ table: string; row: { title?: string } }> = [];
    mocks.createAdminClient.mockReturnValue({
      from: (table: string) => ({
        upsert: (row: { title?: string }) => {
          writes.push({ table, row });
          return Promise.resolve({ error: null });
        },
      }),
    });
    mocks.getSingleUserId.mockResolvedValue('user-1');
    const raw = `Call the customer about ${'the renewal '.repeat(100)}`.trim();
    const request = new Request('https://dashboard.example/api/capture', {
      method: 'POST',
      headers: { authorization: 'Bearer watch-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ raw }),
    });

    expect((await POST(request)).status).toBe(200);
    const title = writes.find((write) => write.table === 'notifications')?.row.title ?? '';
    expect(title.startsWith('Captured: Call the customer about')).toBe(true);
    expect(Array.from(title).length).toBeLessThanOrEqual(200);
  });
});
