import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_SHORTCUTS, DEVICE_SETUPS, getInstallReadiness } from './device-setup';

describe('device setup model', () => {
  it('covers Tanay’s target device surfaces', () => {
    expect(DEVICE_SETUPS.map((device) => device.id)).toEqual([
      's24-ultra',
      'tab-s10-ultra',
      'galaxy-watch',
      'mac',
      'windows',
    ]);
  });

  it('keeps the watch guidance honest: capture is phone-bridged, not a full PWA', () => {
    const watch = DEVICE_SETUPS.find((device) => device.id === 'galaxy-watch');

    expect(watch).toBeDefined();
    expect(watch?.primaryAction).toContain('/api/capture');
    expect(watch?.limitations.join(' ')).toMatch(/paired phone/i);
  });

  it('defines manifest shortcuts for the daily operating loop', () => {
    expect(APP_SHORTCUTS.map((shortcut) => shortcut.url)).toEqual([
      '/dashboard',
      '/today',
      '/today?capture=1',
      '/tasks',
      '/projects',
      '/habits',
      '/routines',
      '/food',
      '/inbox',
      '/ask',
    ]);
  });

  // These become real shortcuts on the user's home screen and survive app
  // updates, so a url whose route was renamed or removed is a lasting 404 from
  // the launcher. The list above only compares against its own copy, so resolve
  // each one against the routes on disk too.
  it('points every manifest shortcut at a route that exists', () => {
    const missing = APP_SHORTCUTS.filter((shortcut) => {
      const path = shortcut.url.split(/[?#]/, 1)[0]!;
      return !existsSync(join(__dirname, '../app/(app)', path, 'page.tsx'));
    }).map((shortcut) => shortcut.url);
    expect(missing).toEqual([]);
  });

  it('detects install and voice readiness from browser capability facts', () => {
    expect(
      getInstallReadiness({
        standalone: false,
        serviceWorker: true,
        mediaRecorder: true,
        speechRecognition: false,
        notification: 'granted',
        online: true,
        syncState: 'live',
      }),
    ).toEqual({
      install: 'ready',
      voice: 'ready',
      notifications: 'ready',
      sync: 'ready',
    });

    expect(
      getInstallReadiness({
        standalone: true,
        serviceWorker: false,
        mediaRecorder: false,
        speechRecognition: false,
        notification: 'unsupported',
        online: false,
        syncState: 'live',
      }),
    ).toEqual({
      install: 'installed',
      voice: 'unavailable',
      notifications: 'unavailable',
      sync: 'offline',
    });
  });

  it.each([
    ['default', 'not-set-up'],
    ['denied', 'blocked'],
  ] as const)('does not call notifications ready while permission is %s', (permission, state) => {
    expect(
      getInstallReadiness({
        standalone: true,
        serviceWorker: true,
        mediaRecorder: true,
        speechRecognition: false,
        notification: permission,
        online: true,
        syncState: 'live',
      }).notifications,
    ).toBe(state);
  });

  it.each([
    ['off', 'not-set-up'],
    ['signed-out', 'not-set-up'],
    ['unconfigured', 'unavailable'],
    ['connecting', 'connecting'],
    ['error', 'attention'],
  ] as const)('does not call sync ready while the engine is %s', (syncState, state) => {
    expect(
      getInstallReadiness({
        standalone: true,
        serviceWorker: true,
        mediaRecorder: true,
        speechRecognition: false,
        notification: 'granted',
        online: true,
        syncState,
      }).sync,
    ).toBe(state);
  });
});
