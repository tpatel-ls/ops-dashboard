// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendTranscript, useVoiceInput } from './use-voice-input';

const { transcribeBlobMock } = vi.hoisted(() => ({
  transcribeBlobMock: vi.fn(),
}));

vi.mock('./transcribe', () => ({
  pickAudioMime: () => 'audio/webm',
  transcribeBlob: transcribeBlobMock,
  whisperEnabled: true,
}));

class FakeMediaRecorder {
  static isTypeSupported() {
    return true;
  }

  state: RecordingState = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio']) } as BlobEvent);
    this.onstop?.();
  }
}

function setMediaDevices(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
}

afterEach(() => {
  transcribeBlobMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useVoiceInput', () => {
  it('coalesces rapid microphone starts while access is pending', async () => {
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: stopTrack }],
    });
    setMediaDevices(getUserMedia);
    const { result } = renderHook(() => useVoiceInput({ onTranscript: vi.fn() }));

    act(() => {
      result.current.toggle();
      result.current.toggle();
    });

    expect(getUserMedia).toHaveBeenCalledOnce();
    await waitFor(() => expect(result.current.listening).toBe(true));
    act(() => result.current.toggle());
    await waitFor(() => expect(stopTrack).toHaveBeenCalledOnce());
  });

  it('reports when microphone access is unavailable', async () => {
    setMediaDevices(vi.fn().mockRejectedValue(new Error('denied')));
    const { result } = renderHook(() => useVoiceInput({ onTranscript: vi.fn() }));

    act(() => result.current.toggle());

    await waitFor(() => {
      expect(result.current.error).toBe('Microphone access was not available.');
    });
  });

  it('explains when server transcription is unavailable offline', async () => {
    setMediaDevices(vi.fn());
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { result } = renderHook(() => useVoiceInput({ onTranscript: vi.fn() }));

    act(() => result.current.toggle());

    await waitFor(() => {
      expect(result.current.error).toBe('Voice transcription requires a network connection.');
    });
  });

  it('releases microphone tracks when recorder setup fails', async () => {
    const stopTrack = vi.fn();
    setMediaDevices(
      vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: stopTrack }],
      }),
    );
    vi.stubGlobal(
      'MediaRecorder',
      class {
        constructor() {
          throw new Error('unsupported recorder options');
        }
      },
    );
    const { result } = renderHook(() => useVoiceInput({ onTranscript: vi.fn() }));

    act(() => result.current.toggle());

    await waitFor(() => expect(result.current.error).toBe('Microphone access was not available.'));
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it('releases microphone access that resolves after unmount', async () => {
    const stopTrack = vi.fn();
    let resolveStream:
      ((stream: { getTracks: () => Array<{ stop: () => void }> }) => void) | undefined;
    setMediaDevices(
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolveStream = resolve;
          }),
      ),
    );
    const { result, unmount } = renderHook(() => useVoiceInput({ onTranscript: vi.fn() }));

    act(() => result.current.toggle());
    unmount();
    await act(async () => {
      resolveStream?.({ getTracks: () => [{ stop: stopTrack }] });
      await Promise.resolve();
    });

    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it('says when a recording was cut off at the time limit', async () => {
    vi.useFakeTimers();
    try {
      setMediaDevices(vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }));
      transcribeBlobMock.mockResolvedValue('First minute');
      const onTranscript = vi.fn();
      const { result } = renderHook(() => useVoiceInput({ onTranscript }));

      await act(async () => result.current.toggle());
      expect(result.current.listening).toBe(true);
      await act(async () => vi.advanceTimersByTimeAsync(60_000));

      expect(onTranscript).toHaveBeenCalledWith('First minute');
      expect(result.current.error).toBe(
        'Recording stopped at the 60 second limit. Anything after that was not heard.',
      );

      // A take the user ends themselves reports nothing.
      await act(async () => result.current.toggle());
      await act(async () => result.current.toggle());
      expect(onTranscript).toHaveBeenCalledTimes(2);
      expect(result.current.error).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports when Whisper cannot produce a transcript', async () => {
    const stopTrack = vi.fn();
    setMediaDevices(
      vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: stopTrack }],
      }),
    );
    transcribeBlobMock.mockResolvedValue(null);
    const { result } = renderHook(() => useVoiceInput({ onTranscript: vi.fn() }));

    act(() => result.current.toggle());
    await waitFor(() => expect(result.current.listening).toBe(true));
    act(() => result.current.toggle());

    await waitFor(() => {
      expect(result.current.error).toBe(
        'I could not transcribe that recording. Try again or type the task.',
      );
    });
    expect(stopTrack).toHaveBeenCalledOnce();
  });
});

describe('appendTranscript', () => {
  it('adds the take after typed text with one space', () => {
    expect(appendTranscript('Call Dana about  ', 'the invoice')).toBe(
      'Call Dana about the invoice',
    );
  });

  it('uses the take alone when nothing was typed', () => {
    expect(appendTranscript('', 'Book flights')).toBe('Book flights');
    expect(appendTranscript('   ', 'Book flights')).toBe('Book flights');
  });
});
