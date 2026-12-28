// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchWithTimeout = vi.fn();
vi.mock('@/lib/fetch-timeout', () => ({ fetchWithTimeout }));
const createJournalEntry = vi.fn();
vi.mock('@/lib/journal', () => ({ createJournalEntry }));
const toggleRoutineCheck = vi.fn();
vi.mock('@/lib/routines', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/routines')>()),
  toggleRoutineCheck,
}));
let routines: object[] = [];
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({ routines: { toArray: async () => routines } }),
}));

const { JournalUpload } = await import('./journal-upload');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  fetchWithTimeout.mockReset();
  createJournalEntry.mockReset();
  toggleRoutineCheck.mockReset();
  routines = [];
});

describe('JournalUpload mood picker', () => {
  it('tells assistive technology which mood is selected, and follows a change', async () => {
    fetchWithTimeout.mockResolvedValue({
      status: 200,
      json: async () => ({
        ok: true,
        result: { summary: 'A day', body: 'Walked.', mood: 'good', tags: [], habitsDone: [] },
      }),
    });
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: 'Walked.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));

    const group = await screen.findByRole('group', { name: 'Entry mood' });
    const pressed = () =>
      Array.from(group.querySelectorAll('[aria-pressed="true"]')).map((b) => b.textContent);
    expect(pressed()).toEqual([expect.stringContaining('Good')]);

    fireEvent.click(screen.getByRole('button', { name: /Rough/ }));
    expect(pressed()).toEqual([expect.stringContaining('Rough')]);
  });
});

describe('JournalUpload extracted details', () => {
  async function analyse(result: object) {
    fetchWithTimeout.mockResolvedValue({ status: 200, json: async () => ({ ok: true, result }) });
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: 'Walked.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));
    await screen.findByRole('group', { name: 'Entry mood' });
  }

  it('lists the extracted tags and habits under their labels', async () => {
    await analyse({
      summary: 'A day',
      body: 'Walked.',
      mood: 'good',
      tags: ['walk', 'park'],
      habitsDone: ['Morning walk'],
    });

    const items = (name: string) =>
      Array.from(screen.getByRole('list', { name }).querySelectorAll('li')).map(
        (item) => item.textContent,
      );
    expect(items('Tags')).toEqual(['#walk', '#park']);
    expect(items('Habits detected')).toEqual(['Morning walk']);
  });

  it('says when no tags were found instead of showing a bare label', async () => {
    await analyse({ summary: 'A day', body: 'Walked.', mood: 'good', tags: [], habitsDone: [] });

    expect(screen.queryByRole('list', { name: 'Tags' })).toBeNull();
    expect(screen.getByText('None found')).toBeTruthy();
    expect(screen.queryByText('Habits detected')).toBeNull();
  });
});

describe('JournalUpload habit check-ins', () => {
  it('skips a finished fixed routine instead of failing a saved entry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 19, 9));
    routines = [
      { id: 'walk', name: 'Morning walk', startDate: '2026-01-01' },
      {
        id: 'c25k',
        name: 'Couch to 5k',
        kind: 'fixed',
        durationDays: 30,
        startDate: '2026-09-01',
        endDate: '2026-09-30',
      },
    ];
    createJournalEntry.mockResolvedValue({});
    const onSaved = vi.fn();
    fetchWithTimeout.mockResolvedValue({
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          summary: 'A day',
          body: 'Walked, then ran.',
          mood: 'good',
          tags: [],
          habitsDone: ['Morning walk', 'Couch to 5k'],
        },
      }),
    });
    render(createElement(JournalUpload, { onSaved }));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: 'Walked, then ran.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));
    await screen.findByRole('group', { name: 'Entry mood' });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(toggleRoutineCheck).toHaveBeenCalledTimes(1);
    expect(toggleRoutineCheck).toHaveBeenCalledWith('walk', '2026-11-19', true, 'journal');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('JournalUpload failed check-in', () => {
  it('reports the entry as saved and names the habit left to check off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    routines = [
      { id: 'walk', name: 'Morning walk', startDate: '2026-01-01' },
      { id: 'read', name: 'Read', startDate: '2026-01-01' },
    ];
    createJournalEntry.mockResolvedValue({});
    toggleRoutineCheck.mockRejectedValueOnce(new Error('storage unavailable'));
    const onSaved = vi.fn();
    fetchWithTimeout.mockResolvedValue({
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          summary: 'A day',
          body: 'Walked, then read.',
          mood: 'good',
          tags: [],
          habitsDone: ['Morning walk', 'Read'],
        },
      }),
    });
    render(createElement(JournalUpload, { onSaved }));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: 'Walked, then read.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));
    await screen.findByRole('group', { name: 'Entry mood' });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText('Entry saved.')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not check off Morning walk. Check it off in Routines.',
    );
    // The other habit is still checked, and nothing offers to save again.
    expect(toggleRoutineCheck).toHaveBeenCalledTimes(2);
    expect(createJournalEntry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Save entry' })).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('JournalUpload long text', () => {
  it('keeps text longer than the extract route reads as written instead of truncating it', async () => {
    const long = 'Walked by the river. '.repeat(500).trim();
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: long },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/longer than AI analysis reads/);
    expect(
      (screen.getByRole('textbox', { name: 'Journal entry' }) as HTMLTextAreaElement).value,
    ).toBe(long);
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it('says why a manual entry was rejected and keeps the text', async () => {
    // The real validator rejects a body over 50000 characters before touching the database.
    const { createJournalEntry: realCreate } =
      await vi.importActual<typeof import('@/lib/journal')>('@/lib/journal');
    createJournalEntry.mockImplementation(realCreate);
    const long = 'x'.repeat(50_001);
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: long },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));
    await screen.findByRole('textbox', { name: 'Journal entry' });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText(/at most 50000 characters/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this entry. Your text is still here. Journal entry body must contain at most 50000 characters.',
    );
    expect(
      (screen.getByRole('textbox', { name: 'Journal entry' }) as HTMLTextAreaElement).value,
    ).toBe(long);
  });
});

describe('JournalUpload photo checks', () => {
  function choose(file: File) {
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Upload photo/ }));
    const input = screen.getByLabelText('Journal image') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    return input;
  }

  it('offers only the image types the extract route reads', () => {
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Upload photo/ }));
    expect(screen.getByLabelText('Journal image').getAttribute('accept')).toBe(
      'image/jpeg,image/png,image/gif,image/webp',
    );
  });

  it('lets a phone choose an existing photo instead of forcing the camera', () => {
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Upload photo/ }));
    expect(screen.getByLabelText('Journal image').hasAttribute('capture')).toBe(false);
  });

  it('refuses a photo over the size limit before uploading it', () => {
    const big = new File(['x'], 'big.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    const input = choose(big);

    expect(screen.getByRole('alert').textContent).toBe(
      'That photo is too large to read (the limit is 5 MB). Choose a smaller photo.',
    );
    expect(input.value).toBe('');
    expect(screen.queryByAltText('Journal page preview')).toBeNull();
    expect(
      (screen.getByRole('button', { name: /Analyse with AI/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('refuses a format the route cannot read', () => {
    choose(new File(['x'], 'page.heic', { type: 'image/heic' }));

    expect(screen.getByRole('alert').textContent).toBe(
      'That photo format is not supported. Choose a JPEG, PNG, GIF, or WebP image.',
    );
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});

describe('JournalUpload photo reading', () => {
  // A FileReader whose loads the test finishes by hand, in any order.
  const readers: Array<{ file: Blob; finish: () => void; fail: () => void }> = [];
  class ManualReader {
    onload: ((event: { target: { result: string } }) => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(file: Blob) {
      readers.push({
        file,
        finish: () =>
          this.onload?.({ target: { result: `data:${file.type};base64,${(file as File).name}` } }),
        fail: () => this.onerror?.(),
      });
    }
  }

  function setup() {
    readers.length = 0;
    vi.stubGlobal('FileReader', ManualReader);
    // jsdom has no object URLs for the preview.
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => {};
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Upload photo/ }));
    const input = screen.getByLabelText('Journal image') as HTMLInputElement;
    const choose = (name: string, type: string) =>
      act(() => {
        fireEvent.change(input, { target: { files: [new File(['x'], name, { type })] } });
      });
    const analyse = () =>
      screen.getByRole('button', { name: /Analyse with AI/ }) as HTMLButtonElement;
    return { choose, analyse };
  }

  afterEach(() => vi.unstubAllGlobals());

  it('does not offer the previous photo while a newly chosen one is read', () => {
    const { choose, analyse } = setup();
    choose('first.png', 'image/png');
    act(() => readers[0]!.finish());
    expect(analyse().disabled).toBe(false);

    choose('second.jpg', 'image/jpeg');

    expect(analyse().disabled).toBe(true);
  });

  it('sends the photo chosen last even when an earlier read finishes later', async () => {
    fetchWithTimeout.mockResolvedValue({ status: 200, json: async () => ({ ok: false }) });
    const { choose, analyse } = setup();
    choose('first.png', 'image/png');
    choose('second.jpg', 'image/jpeg');
    act(() => readers[1]!.finish());
    act(() => readers[0]!.finish());

    await act(async () => fireEvent.click(analyse()));

    const body = JSON.parse(fetchWithTimeout.mock.calls[0]![1].body as string);
    expect(body).toMatchObject({ imageBase64: 'second.jpg', mediaType: 'image/jpeg' });
  });

  it('does not offer a photo that was removed while it was being read', () => {
    const { choose, analyse } = setup();
    choose('first.png', 'image/png');
    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));

    act(() => readers[0]!.finish());

    expect(analyse().disabled).toBe(true);
  });

  it('says when the photo could not be read and takes it off the form', () => {
    const { choose, analyse } = setup();
    choose('first.png', 'image/png');
    act(() => readers[0]!.fail());

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not read that photo. Choose it again, or pick another one.',
    );
    expect(screen.queryByRole('button', { name: 'Remove image' })).toBeNull();

    choose('second.png', 'image/png');
    act(() => readers[1]!.finish());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(analyse().disabled).toBe(false);
  });

  it('saves an entry read from a photo as an upload', async () => {
    createJournalEntry.mockResolvedValue({});
    fetchWithTimeout.mockResolvedValue({
      status: 200,
      json: async () => ({
        ok: true,
        result: { summary: 'A day', body: 'Walked.', mood: 'good', tags: [], habitsDone: [] },
      }),
    });
    const { choose, analyse } = setup();
    choose('first.png', 'image/png');
    act(() => readers[0]!.finish());
    await act(async () => fireEvent.click(analyse()));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save entry' })));

    expect(createJournalEntry.mock.calls[0]![0]).toMatchObject({ source: 'upload' });
  });

  it('names an untyped photo by its bytes instead of sending it as JPEG', async () => {
    fetchWithTimeout.mockResolvedValue({ status: 200, json: async () => ({ ok: false }) });
    const { choose, analyse } = setup();
    // The reader stub returns the file name as the base64 data: a PNG signature.
    choose('iVBORw0KGgo=', '');
    act(() => readers[0]!.finish());

    await act(async () => fireEvent.click(analyse()));

    const body = JSON.parse(fetchWithTimeout.mock.calls[0]![1].body as string);
    expect(body).toMatchObject({ imageBase64: 'iVBORw0KGgo=', mediaType: 'image/png' });
  });
});

describe('JournalUpload focus between steps', () => {
  function extractResult() {
    return {
      status: 200,
      json: async () => ({
        ok: true,
        result: { summary: 'A day', body: 'Walked.', mood: 'good', tags: [], habitsDone: [] },
      }),
    };
  }

  it('keeps focus in the card from Analyse through review and Discard', async () => {
    let respond: (value: unknown) => void = () => {};
    fetchWithTimeout.mockReturnValue(new Promise((resolve) => (respond = resolve)));
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: 'Walked.' },
    });
    const analyse = screen.getByRole('button', { name: /Analyse with AI/ });
    analyse.focus();
    fireEvent.click(analyse);

    const status = await screen.findByRole('status');
    expect(document.activeElement).toBe(status);

    await act(async () => respond(extractResult()));
    await screen.findByRole('group', { name: 'Entry mood' });
    expect(document.activeElement?.textContent).toBe('AI extracted - review before saving');

    // The footer Discard, not the close icon with the same name.
    const discard = screen.getAllByRole('button', { name: 'Discard' }).at(-1)!;
    discard.focus();
    fireEvent.click(discard);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Paste text/ }));
  });

  it('focuses the first choice when it opens in place of a removed control', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    opener.remove();

    render(createElement(JournalUpload));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Paste text/ }));
  });

  it('leaves focus alone when it opens beside a control that keeps it', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();

    render(createElement(JournalUpload));

    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('JournalUpload entry source', () => {
  it('saves pasted text as text, so the journal does not badge it as an upload', async () => {
    createJournalEntry.mockResolvedValue({});
    fetchWithTimeout.mockResolvedValue({
      status: 200,
      json: async () => ({ ok: false, reason: 'no-key' }),
    });
    render(createElement(JournalUpload));
    fireEvent.click(screen.getByRole('button', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Journal text to analyze' }), {
      target: { value: 'Walked.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyse with AI/ }));
    await screen.findByRole('textbox', { name: 'Journal entry' });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));

    await screen.findByText('Entry saved.');
    expect(createJournalEntry).toHaveBeenCalledWith({ body: 'Walked.', source: 'text' });
  });
});
