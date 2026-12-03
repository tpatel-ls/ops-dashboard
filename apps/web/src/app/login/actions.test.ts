import { afterEach, describe, expect, it, vi } from 'vitest';

const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
);
const signInWithPassword = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/utils/supabase/server', () => ({
  createClient: async () => ({ auth: { signInWithPassword } }),
}));

const { login } = await import('./actions');

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

afterEach(() => {
  redirect.mockClear();
  signInWithPassword.mockReset();
});

describe('login', () => {
  it('keeps the requested page when the password is wrong', async () => {
    signInWithPassword.mockResolvedValue({ error: { message: 'Invalid login credentials' } });

    await expect(
      login(form({ email: 'me@example.com', password: 'wrong', next: '/projects' })),
    ).rejects.toThrow('redirect:/login?error=invalid&next=%2Fprojects');
  });

  it('says the auth server could not be reached instead of blaming the password', async () => {
    signInWithPassword.mockResolvedValue({
      error: { name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' },
    });

    await expect(login(form({ email: 'me@example.com', password: 'right' }))).rejects.toThrow(
      'redirect:/login?error=unavailable',
    );
  });

  it('says sign-in is rate limited instead of blaming the password', async () => {
    signInWithPassword.mockResolvedValue({
      error: {
        status: 429,
        code: 'over_request_rate_limit',
        message: 'Request rate limit reached',
      },
    });

    await expect(login(form({ email: 'me@example.com', password: 'right' }))).rejects.toThrow(
      'redirect:/login?error=rate-limited',
    );
  });

  it('still reports wrong credentials as such', async () => {
    signInWithPassword.mockResolvedValue({
      error: { status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' },
    });

    await expect(login(form({ email: 'me@example.com', password: 'wrong' }))).rejects.toThrow(
      'redirect:/login?error=invalid',
    );
  });

  it('goes to the requested page once sign-in succeeds', async () => {
    signInWithPassword.mockResolvedValue({ error: null });

    await expect(
      login(form({ email: 'me@example.com', password: 'right', next: '/projects' })),
    ).rejects.toThrow('redirect:/projects');
  });
});
