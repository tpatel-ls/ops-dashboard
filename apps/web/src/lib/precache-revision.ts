import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

type GitRunner = () => { status: number | null; stdout: string | Buffer | null };

const runGit: GitRunner = () =>
  spawnSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

/**
 * Precache revision for pages the service worker caches by URL, such as
 * `/~offline`.
 *
 * The offline page was pinned at revision "v1" from the first commit, so an
 * installed app kept the very first copy it cached: later builds changed the
 * page (the Taskify rebrand, the recovery screen) and its CSS chunk URLs, and
 * the service worker never fetched it again. A revision that changes with
 * each build makes it refresh on update. The commit hash is used when git is
 * available, as Serwist's docs suggest, otherwise a fresh random value.
 */
export function precacheRevision(run: GitRunner = runGit): string {
  try {
    const result = run();
    const hash = typeof result.stdout === 'string' ? result.stdout.trim() : '';
    if (result.status === 0 && /^[0-9a-f]{7,64}$/.test(hash)) return hash;
  } catch {
    /* no git in this build environment */
  }
  return randomUUID();
}
