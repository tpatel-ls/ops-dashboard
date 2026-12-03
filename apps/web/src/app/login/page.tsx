import { login } from './actions';
import { safeNextPath } from '@/lib/auth-navigation';
import { Check, Grid2X2 } from 'lucide-react';

export const metadata = { title: 'Sign in · Taskify' };

const ERRORS: Record<string, string> = {
  invalid: 'Incorrect email or password.',
  'not-configured': 'Sync is not configured on this deployment yet.',
  'rate-limited': 'Too many sign-in attempts. Wait a minute, then try again.',
  unavailable: 'Could not reach the sign-in service. Check your connection and try again.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next: rawNext } = await searchParams;
  // `error` comes straight from the URL, so only own keys count: `constructor`
  // resolved to Object and the alert rendered empty.
  const message = error ? (Object.hasOwn(ERRORS, error) ? ERRORS[error] : 'Sign-in failed.') : null;
  // Only wrong credentials are a problem with what was typed in the fields.
  const fieldsInvalid = error === 'invalid' ? true : undefined;
  const localDevLogin = process.env.NODE_ENV !== 'production';
  const next = safeNextPath(rawNext);

  return (
    <div className="bg-bg-sunken flex min-h-[100dvh] w-full items-center justify-center p-4 sm:p-6">
      <div className="surface w-full max-w-md p-5 sm:p-6">
        <div className="border-border/70 mb-5 flex items-start gap-3 border-b pb-5">
          <span className="bg-primary text-primary-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
            <Grid2X2 className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-xl font-semibold">Taskify</h1>
            <p className="text-muted-foreground mt-1 text-sm">Sign in to your project workspace.</p>
          </div>
        </div>

        <form action={login} className="grid gap-3">
          <input type="hidden" name="next" value={next} />
          <label className="text-muted-foreground grid gap-1 text-xs">
            <span>Email</span>
            <input
              type="email"
              name="email"
              aria-invalid={fieldsInvalid}
              aria-describedby={message ? 'login-error' : undefined}
              autoComplete="username"
              required
              className="input min-h-11"
              placeholder="you@example.com"
            />
          </label>
          <label className="text-muted-foreground grid gap-1 text-xs">
            <span>Password</span>
            <input
              type="password"
              name="password"
              aria-invalid={fieldsInvalid}
              aria-describedby={message ? 'login-error' : undefined}
              autoComplete="current-password"
              required
              className="input min-h-11"
              placeholder="••••••••"
            />
          </label>

          {message ? (
            <div
              id="login-error"
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-xs"
            >
              {message}
            </div>
          ) : null}

          <button
            type="submit"
            className="bg-primary text-primary-foreground mt-1 min-h-11 rounded-md px-3 text-sm font-semibold transition-opacity hover:opacity-90"
          >
            Sign in
          </button>
        </form>

        <p className="text-muted-foreground mt-4 flex items-center gap-2 text-xs">
          <Check className="text-success size-3.5" aria-hidden />
          Approved accounts sync across signed-in devices.
        </p>

        {localDevLogin ? (
          <div className="mt-4 border-t pt-4">
            <a
              href={`/auth/dev-login?next=${encodeURIComponent(next)}`}
              className="bg-bg-sunken text-foreground hover:bg-accent flex min-h-11 w-full items-center justify-center rounded-md border px-3 text-sm font-medium transition-colors"
            >
              Continue locally
            </a>
            <p className="text-subtle-foreground mt-2 text-[11px] leading-relaxed">
              Development only. This bypass never works on production hosts.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
