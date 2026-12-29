import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createCapture: vi.fn(),
  dismissCapture: vi.fn(),
  addTask: vi.fn(),
  fetchWithTimeout: vi.fn(),
  toggleRoutineCheck: vi.fn(),
  putRecord: vi.fn(async (_table: string, record: object) => record),
  routines: [] as object[],
  routineChecks: [] as object[],
}));

vi.mock('@ops-dashboard/core', async () => {
  const actual = await vi.importActual<typeof import('@ops-dashboard/core')>('@ops-dashboard/core');
  const emptyQuery = { filter: () => ({ toArray: async () => [] }) };
  const routineQuery = {
    filter: (keep: (routine: object) => boolean) => ({
      toArray: async () => mocks.routines.filter(keep),
    }),
  };
  return {
    ...actual,
    getDb: () => ({
      projects: emptyQuery,
      routines: routineQuery,
      routineChecks: {
        where: () => ({ equals: () => ({ toArray: async () => mocks.routineChecks }) }),
      },
    }),
  };
});

vi.mock('./captures', () => ({
  createCapture: mocks.createCapture,
  dismissCapture: mocks.dismissCapture,
  setCaptureRoute: vi.fn(),
}));
vi.mock('./tasks', () => ({
  addTask: mocks.addTask,
  addTaskToProject: vi.fn(),
  softDeleteTask: vi.fn(),
}));
vi.mock('./fetch-timeout', () => ({ fetchWithTimeout: mocks.fetchWithTimeout }));
vi.mock('./records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./records')>()),
  putRecord: mocks.putRecord,
}));
vi.mock('./routines', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./routines')>()),
  toggleRoutineCheck: mocks.toggleRoutineCheck,
}));

import { MAX_BRAIN_DUMP_TEXT_LENGTH } from './brain-dump-result';
import { FOOD_LOG_PREFIX, processBrainDump } from './route-items';

describe('processBrainDump failure recovery', () => {
  it('does not replay accepted AI items after routing fails', async () => {
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, items: [{ kind: 'task', title: 'Call supplier' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    mocks.createCapture.mockRejectedValue(new Error('storage unavailable'));

    await expect(processBrainDump('Call supplier', 'text')).resolves.toEqual([]);

    expect(mocks.createCapture).toHaveBeenCalledOnce();
    expect(mocks.addTask).not.toHaveBeenCalled();
  });

  it('hands back an item that failed with its date and detail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [
            { kind: 'task', title: 'Call supplier', dueText: 'tomorrow 2pm', notes: 'Ask for Kim' },
            { kind: 'task', title: 'Email Sam' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    mocks.createCapture.mockReset();
    mocks.createCapture.mockRejectedValueOnce(new Error('storage unavailable'));
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => ({ id: title, title }));
    const failed: string[] = [];

    const results = await processBrainDump('both', 'notepad', (text) => failed.push(text));

    expect(results.map((result) => result.title)).toEqual(['Email Sam']);
    expect(failed).toEqual(['Call supplier tomorrow 2pm Ask for Kim']);
  });

  it('sends a dump longer than the route limit in pieces so no line is lost', async () => {
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockImplementation(
      async () =>
        new Response(JSON.stringify({ ok: true, items: [{ kind: 'task', title: 'Item' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    mocks.createCapture.mockReset();
    mocks.createCapture.mockRejectedValue(new Error('storage unavailable'));
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index} ${'x'.repeat(400)}`);

    await processBrainDump(lines.join('\n'), 'notepad');

    const sent = mocks.fetchWithTimeout.mock.calls.map(
      ([, init]) => (JSON.parse((init as RequestInit).body as string) as { text: string }).text,
    );
    expect(sent.length).toBeGreaterThan(1);
    for (const text of sent) {
      expect(Array.from(text).length).toBeLessThanOrEqual(MAX_BRAIN_DUMP_TEXT_LENGTH);
    }
    expect(sent.flatMap((text) => text.split('\n'))).toEqual(lines);
  });

  it('captures every line of a long offline dump as a task', async () => {
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockRejectedValue(new TypeError('offline'));
    mocks.createCapture.mockReset();
    mocks.createCapture.mockImplementation(async () => ({ id: 'capture' }));
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => ({ id: title, title }));
    const lines = Array.from({ length: 150 }, (_, index) => `task ${index}`);

    const results = await processBrainDump(lines.join('\n'), 'notepad');

    expect(results.map((result) => result.title)).toEqual(lines);
  });
});

describe('processBrainDump offline', () => {
  it('saves the lines after one that cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockRejectedValue(new TypeError('offline'));
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => {
      if (title === 'two') throw new Error('refused');
      return { id: title, title };
    });

    const failed: string[] = [];
    const results = await processBrainDump('one\ntwo\nthree', 'notepad', (text) =>
      failed.push(text),
    );

    expect(results.map((result) => result.title)).toEqual(['one', 'three']);
    expect(failed).toEqual(['two']);
  });
});

describe('processBrainDump habit routing', () => {
  it('routes a habit for a finished fixed routine to a task instead of failing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 19, 9));
    mocks.routines = [
      {
        id: 'c25k',
        name: 'Couch to 5k',
        kind: 'fixed',
        durationDays: 30,
        startDate: '2026-09-01',
        endDate: '2026-09-30',
      },
    ];
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [{ kind: 'habit', title: 'Couch to 5k', routineName: 'Couch to 5k' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => ({ id: 'task', title }));

    try {
      const results = await processBrainDump('Did couch to 5k', 'text');

      expect(mocks.toggleRoutineCheck).not.toHaveBeenCalled();
      expect(mocks.addTask).toHaveBeenCalledOnce();
      expect(results).toHaveLength(1);
    } finally {
      vi.useRealTimers();
      mocks.routines = [];
    }
  });
});

describe('processBrainDump habit undo', () => {
  async function captureStretch(checks: object[]) {
    mocks.routines = [{ id: 'stretch', name: 'Stretch', kind: 'ongoing', startDate: '2026-01-01' }];
    mocks.routineChecks = checks;
    mocks.toggleRoutineCheck.mockReset();
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [{ kind: 'habit', title: 'Stretched', routineName: 'Stretch' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    const [result] = await processBrainDump('Stretched', 'text');
    await result!.undo();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 26, 9));
  });
  afterEach(() => {
    vi.useRealTimers();
    mocks.routines = [];
    mocks.routineChecks = [];
  });

  it('keeps a check-in made before the capture', async () => {
    const check = { routineId: 'stretch', date: '2026-12-26' };
    await captureStretch([
      { ...check, id: 'phone', done: false },
      { ...check, id: 'laptop', done: true },
    ]);
    expect(mocks.toggleRoutineCheck).not.toHaveBeenCalled();

    await captureStretch([
      { ...check, id: 'synced', done: true, date: new Date(2026, 11, 26, 7).toISOString() },
    ]);
    expect(mocks.toggleRoutineCheck).not.toHaveBeenCalled();
  });

  it('clears the check-in the capture itself made', async () => {
    await captureStretch([
      {
        id: 'deleted',
        routineId: 'stretch',
        date: '2026-12-26',
        done: true,
        deletedAt: '2026-12-26T08:00:00.000Z',
      },
    ]);

    expect(mocks.toggleRoutineCheck.mock.calls.map(([id, , done]) => [id, done])).toEqual([
      ['stretch', true],
      ['stretch', false],
    ]);
  });
});

describe('processBrainDump task details', () => {
  async function overridesFor(item: object) {
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, items: [{ kind: 'task', ...item }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => ({ id: 'task', title }));
    await processBrainDump('text', 'notepad');
    return mocks.addTask.mock.calls[0]![1] as object;
  }

  it('keeps tags and priority marks the model left in the title', async () => {
    const overrides = await overridesFor({ title: 'Fix the login #web !!' });

    expect(overrides).toEqual({ tags: ['web'] });
  });

  it('adds the tags and uses the priority the model returned', async () => {
    const overrides = await overridesFor({
      title: 'Fix the login #web',
      tags: ['bugs', 'web'],
      priority: 3,
    });

    expect(overrides).toEqual({ tags: ['web', 'bugs'], priority: 3 });
  });
});

describe('processBrainDump failed captures', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fetchWithTimeout.mockReset();
    mocks.dismissCapture.mockReset();
    mocks.createCapture.mockReset();
    mocks.createCapture.mockImplementation(async (title: string) => ({ id: `capture ${title}` }));
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => {
      if (title === 'two') throw new Error('refused');
      return { id: title, title };
    });
  });

  it('dismisses the capture of an item it hands back', async () => {
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [
            { kind: 'task', title: 'one' },
            { kind: 'task', title: 'two' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    await processBrainDump('one, two', 'notepad');

    expect(mocks.dismissCapture.mock.calls).toEqual([['capture two']]);
  });

  it('does the same offline, and still hands the line back if that fails too', async () => {
    mocks.fetchWithTimeout.mockRejectedValue(new TypeError('offline'));
    mocks.dismissCapture.mockRejectedValue(new Error('storage unavailable'));
    const failed: string[] = [];

    const results = await processBrainDump('one\ntwo\nthree', 'notepad', (text) =>
      failed.push(text),
    );

    expect(mocks.dismissCapture.mock.calls).toEqual([['capture two']]);
    expect(failed).toEqual(['two']);
    expect(results.map((result) => result.title)).toEqual(['one', 'three']);
  });
});

describe('processBrainDump quotes', () => {
  it('keeps what was said about a quote as its first thought', async () => {
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [{ kind: 'quote', title: 'Keep going.', notes: 'Sam, at the offsite' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.putRecord.mockClear();

    const results = await processBrainDump('Sam said keep going', 'text');

    expect(results).toHaveLength(1);
    expect(mocks.putRecord).toHaveBeenCalledWith(
      'quotes',
      expect.objectContaining({
        text: 'Keep going.',
        thoughts: [expect.objectContaining({ text: 'Sam, at the offsite' })],
      }),
    );
  });
});

describe('processBrainDump food log offline', () => {
  it('titles the task without the marker meant for the model', async () => {
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockRejectedValue(new Error('offline'));
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => ({ id: 'task', title }));

    const results = await processBrainDump(`${FOOD_LOG_PREFIX}2 eggs`, 'text');

    expect(results.map((result) => result.title)).toEqual(['Log food: 2 eggs']);
  });
});

describe('processBrainDump long line offline', () => {
  it('keeps the whole line in the notes when the title cannot hold it', async () => {
    mocks.fetchWithTimeout.mockReset();
    mocks.fetchWithTimeout.mockRejectedValue(new Error('offline'));
    mocks.createCapture.mockReset();
    mocks.createCapture.mockResolvedValue({ id: 'capture' });
    mocks.addTask.mockReset();
    mocks.addTask.mockImplementation(async (title: string) => ({ id: 'task', title }));
    const line = `${'x'.repeat(499)}😀 and the part that used to be lost`;

    const results = await processBrainDump(`${line}\nshort one`, 'notepad');

    expect(results).toHaveLength(2);
    expect(mocks.addTask.mock.calls).toEqual([
      [`${'x'.repeat(499)}😀`, { notes: line }],
      ['short one'],
    ]);
  });
});
