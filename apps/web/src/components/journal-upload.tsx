'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  FileText,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { getDb, matchByName, todayIso } from '@ops-dashboard/core';
import { createJournalEntry } from '@/lib/journal';
import { saveErrorMessage } from '@/lib/save-error';
import { isRoutineActiveOn, toggleRoutineCheck } from '@/lib/routines';
import { cn } from '@ops-dashboard/ui';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
import {
  JOURNAL_TEXT_TOO_LONG_MESSAGE,
  journalExtractErrorMessage,
  MAX_JOURNAL_EXTRACT_TEXT_LENGTH,
  journalTextTooLongForExtract,
} from '@/lib/journal-extract-error';
import {
  JOURNAL_IMAGE_TYPES,
  journalImageProblem,
  journalImageTypeFromBytes,
  MAX_JOURNAL_IMAGE_BYTES,
} from '@/lib/journal-image-rules';

type Mode = 'idle' | 'text' | 'photo';
type Stage = 'input' | 'processing' | 'confirm' | 'done' | 'manual-fallback';

interface ExtractResult {
  summary: string;
  body: string;
  mood: string;
  tags: string[];
  habitsDone: string[];
}

const MOOD_EMOJI: Record<string, string> = {
  great: '✦',
  good: '◆',
  neutral: '◇',
  low: '▽',
  rough: '△',
};

const MOOD_LABEL: Record<string, string> = {
  great: 'Great',
  good: 'Good',
  neutral: 'Neutral',
  low: 'Low',
  rough: 'Rough',
};

const JOURNAL_IMAGE_PROBLEM_MESSAGE = {
  'image-too-large': `That photo is too large to read (the limit is ${MAX_JOURNAL_IMAGE_BYTES / 1024 / 1024} MB). Choose a smaller photo.`,
  'invalid-image-type':
    'That photo format is not supported. Choose a JPEG, PNG, GIF, or WebP image.',
} as const;

export function JournalUpload({ onSaved }: { onSaved?: () => void }) {
  const reviewId = useId();
  const [mode, setMode] = useState<Mode>('idle');
  const [stage, setStage] = useState<Stage>('input');
  const [text, setText] = useState('');
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState('image/jpeg');
  const [result, setResult] = useState<ExtractResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [manualBody, setManualBody] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const readerRef = useRef<FileReader | null>(null);
  // Each step replaces the whole card, so the button that moved the flow on
  // (Analyse, Save entry, Discard, a mode button) unmounts and focus fell to
  // the page. When nothing else holds focus, move it to the new step's target.
  // Each step's root is keyed so React replaces it rather than reusing the
  // previous step's node, which would keep focus on a node that is no longer
  // focusable.
  const stageTargetRef = useRef<HTMLElement | null>(null);
  const stageKey = `${mode}:${stage}`;
  useEffect(() => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    stageTargetRef.current?.focus();
  }, [stageKey]);
  function stageTarget(element: HTMLElement | null) {
    stageTargetRef.current = element;
  }

  function clearImagePreview() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setImagePreviewUrl(null);
  }

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    [],
  );

  function reset() {
    setMode('idle');
    setStage('input');
    setText('');
    setImageBase64(null);
    readerRef.current = null;
    clearImagePreview();
    setResult(null);
    setError(null);
    setSaving(false);
    setManualBody('');
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const problem = journalImageProblem(file);
    if (problem) {
      setError(JOURNAL_IMAGE_PROBLEM_MESSAGE[problem]);
      e.target.value = '';
      return;
    }
    setError(null);
    setMediaType(file.type || 'image/jpeg');
    clearImagePreview();
    const previewUrl = URL.createObjectURL(file);
    previewUrlRef.current = previewUrl;
    setImagePreviewUrl(previewUrl);
    // Until the new photo is read, the previous one's data is still held. Left
    // in place, Analyse stayed enabled and sent the old photo under the new
    // one's media type, and a slow earlier read could land after a later one
    // and replace the photo on screen with one the user had swapped out.
    setImageBase64(null);
    const reader = new FileReader();
    readerRef.current = reader;
    reader.onload = (ev) => {
      if (readerRef.current !== reader) return;
      const dataUrl = ev.target?.result as string;
      // strip "data:<mime>;base64," prefix
      const base64 = dataUrl.split(',')[1] ?? '';
      // With no reported type, name the format from the bytes: sent as JPEG,
      // a PNG or WebP was refused by the route as unreadable.
      if (!file.type) setMediaType(journalImageTypeFromBytes(base64) ?? 'image/jpeg');
      setImageBase64(base64);
    };
    // A photo that cannot be read (moved, or not yet downloaded from cloud
    // storage) stayed in the preview with Analyse disabled and nothing said.
    reader.onerror = () => {
      if (readerRef.current !== reader) return;
      readerRef.current = null;
      clearImagePreview();
      if (fileRef.current) fileRef.current.value = '';
      setError('Could not read that photo. Choose it again, or pick another one.');
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit() {
    setError(null);
    // A photo is still worth analysing, and its context field stops at the
    // limit, so only text-only entries fall back to the manual editor.
    if (!imageBase64 && journalTextTooLongForExtract(text)) {
      setError(JOURNAL_TEXT_TOO_LONG_MESSAGE);
      setManualBody(text.trim());
      setStage('manual-fallback');
      return;
    }
    setStage('processing');

    try {
      const db = getDb();
      const today = todayIso();
      const allRoutines = await db.routines.toArray();
      // A finished fixed routine refuses check-ins. Matching one threw after
      // the entry was saved, so the user saw a save error and a retry saved
      // the entry twice.
      const activeRoutines = allRoutines.filter(
        (r) => !r.deletedAt && !r.archivedAt && isRoutineActiveOn(r, today),
      );
      const routineNames = activeRoutines.map((r) => r.name);

      const resp = await fetchWithTimeout('/api/journal/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim() || undefined,
          imageBase64: imageBase64 ?? undefined,
          mediaType,
          routineNames,
        }),
      });

      const data = (await resp.json().catch(() => null)) as
        { ok: true; result: ExtractResult } | { ok: false; reason: string } | null;

      if (!data?.ok) {
        const reason = data?.reason;
        if (reason === 'no-key') {
          // graceful fallback: show plain textarea
          setManualBody(text.trim());
          setStage('manual-fallback');
          return;
        }
        console.error('[journal-upload] extract error:', resp.status, reason);
        setError(journalExtractErrorMessage(resp.status, reason));
        setManualBody(text.trim());
        setStage('manual-fallback');
        return;
      }

      setResult(data.result);
      setStage('confirm');
    } catch (err) {
      console.error('[journal-upload] extract error:', err);
      setError(journalExtractErrorMessage(0, undefined));
      setManualBody(text.trim());
      setStage('manual-fallback');
    }
  }

  // Pasted or typed text was saved as an upload too, so the journal put an
  // "upload" badge on entries that never had a photo.
  const entrySource = imageBase64 ? 'upload' : 'text';

  async function handleConfirm() {
    if (!result) return;
    setSaving(true);
    try {
      const db = getDb();
      const today = todayIso();
      const allRoutines = await db.routines.toArray();
      // A finished fixed routine refuses check-ins. Matching one threw after
      // the entry was saved, so the user saw a save error and a retry saved
      // the entry twice.
      const activeRoutines = allRoutines.filter(
        (r) => !r.deletedAt && !r.archivedAt && isRoutineActiveOn(r, today),
      );

      await createJournalEntry({
        body: result.body,
        mood: result.mood,
        tags: result.tags,
        source: entrySource,
      });

      // Mark each detected habit. The entry is saved by now, so a check that
      // fails must not read as a failed save: "Your text is still here" led to
      // a second try, which saved the whole entry again.
      const unchecked: string[] = [];
      for (const name of result.habitsDone) {
        const routine = matchByName(activeRoutines, name);
        if (!routine) continue;
        try {
          await toggleRoutineCheck(routine.id, today, true, 'journal');
        } catch (err) {
          console.error('[journal-upload] habit check error:', err);
          unchecked.push(routine.name);
        }
      }

      setStage('done');
      // The parent closes this card once saved, so stay open to say what is left.
      if (unchecked.length > 0) {
        setError(`Could not check off ${unchecked.join(', ')}. Check it off in Routines.`);
        return;
      }
      setError(null);
      onSaved?.();
    } catch (err) {
      console.error('[journal-upload] save error:', err);
      setError(saveErrorMessage('Could not save this entry. Your text is still here.', err));
      setSaving(false);
    }
  }

  async function handleManualSave() {
    const body = manualBody.trim();
    if (!body) return;
    setSaving(true);
    try {
      await createJournalEntry({ body, source: entrySource });
      setError(null);
      setStage('done');
      onSaved?.();
    } catch (err) {
      console.error('[journal-upload] manual save error:', err);
      setError(saveErrorMessage('Could not save this entry. Your text is still here.', err));
      setSaving(false);
    }
  }

  // --- DONE ---
  if (stage === 'done') {
    return (
      <div
        key="done"
        ref={stageTarget}
        tabIndex={-1}
        className="surface flex flex-col items-center gap-3 px-6 py-8 text-center outline-none"
      >
        <CheckCircle2 className="text-success size-8" />
        <p className="text-sm font-medium">Entry saved.</p>
        {error ? (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          onClick={reset}
          className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-xs font-medium"
        >
          Add another
        </button>
      </div>
    );
  }

  // --- CONFIRM ---
  if (stage === 'confirm' && result) {
    return (
      <div key="confirm" className="surface flex flex-col gap-4 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="text-primary size-4" />
            <span ref={stageTarget} tabIndex={-1} className="text-sm font-medium outline-none">
              AI extracted - review before saving
            </span>
          </div>
          <button
            type="button"
            onClick={reset}
            className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md"
            aria-label="Discard"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Summary */}
        <div className="bg-primary-soft text-foreground rounded-[10px] px-3 py-2 text-sm">
          {result.summary}
        </div>

        {/* Body */}
        <div>
          <div className="text-subtle-foreground mb-1 font-mono text-[10px] tracking-[0.18em] uppercase">
            Body
          </div>
          <textarea
            value={result.body}
            onChange={(e) => setResult((prev) => (prev ? { ...prev, body: e.target.value } : prev))}
            rows={5}
            className="input resize-none"
            aria-label="Extracted journal body"
          />
        </div>

        {/* Mood + Tags */}
        <div className="flex flex-wrap gap-4">
          <div>
            <div className="text-subtle-foreground mb-1 font-mono text-[10px] tracking-[0.18em] uppercase">
              Mood
            </div>
            <div className="flex gap-1" role="group" aria-label="Entry mood">
              {(['great', 'good', 'neutral', 'low', 'rough'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={result.mood === m}
                  onClick={() => setResult((prev) => (prev ? { ...prev, mood: m } : prev))}
                  className={cn(
                    'rounded-md px-2 py-1 text-xs transition-colors',
                    result.mood === m
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-accent text-accent-foreground hover:bg-accent/80',
                  )}
                >
                  {MOOD_EMOJI[m]} {MOOD_LABEL[m]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div
              id={`${reviewId}-tags`}
              className="text-subtle-foreground mb-1 font-mono text-[10px] tracking-[0.18em] uppercase"
            >
              Tags
            </div>
            {result.tags.length > 0 ? (
              <ul aria-labelledby={`${reviewId}-tags`} className="flex flex-wrap gap-1">
                {result.tags.map((tag) => (
                  <li
                    key={tag}
                    className="bg-accent text-accent-foreground rounded-full px-2 py-0.5 text-[10px]"
                  >
                    #{tag}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-subtle-foreground text-[11px]">None found</p>
            )}
          </div>
        </div>

        {/* Habits detected */}
        {result.habitsDone.length > 0 && (
          <div>
            <div
              id={`${reviewId}-habits`}
              className="text-subtle-foreground mb-1 font-mono text-[10px] tracking-[0.18em] uppercase"
            >
              Habits detected
            </div>
            <ul aria-labelledby={`${reviewId}-habits`} className="flex flex-wrap gap-1.5">
              {result.habitsDone.map((h) => (
                <li
                  key={h}
                  className="bg-success/15 text-success inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px]"
                >
                  <Check className="size-3" strokeWidth={3} aria-hidden />
                  {h}
                </li>
              ))}
            </ul>
            <p className="text-subtle-foreground mt-1 text-[11px]">
              These routines will be marked done for today.
            </p>
          </div>
        )}

        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={reset}
            className="text-muted-foreground hover:text-foreground rounded-md px-3 py-1.5 text-xs"
          >
            Discard
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={saving}
            className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-60"
          >
            {saving && <Loader2 className="size-3 animate-spin" />}
            Save entry
          </button>
        </div>
      </div>
    );
  }

  // --- MANUAL FALLBACK ---
  if (stage === 'manual-fallback') {
    return (
      <div key="manual-fallback" className="surface flex flex-col gap-4 p-4">
        <div className="flex items-center gap-2">
          <FileText className="text-muted-foreground size-4" />
          <span className="text-sm font-medium">Write your entry</span>
        </div>
        {error && (
          <p role="alert" className="bg-warning/10 text-warning rounded-[10px] px-3 py-2 text-xs">
            {error}
          </p>
        )}
        <textarea
          value={manualBody}
          onChange={(e) => setManualBody(e.target.value)}
          placeholder="What happened today? Reflections, wins, struggles…"
          aria-label="Journal entry"
          rows={6}
          className="input resize-none"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={reset}
            className="text-muted-foreground hover:text-foreground rounded-md px-3 py-1.5 text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleManualSave}
            disabled={saving || !manualBody.trim()}
            className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-60"
          >
            {saving && <Loader2 className="size-3 animate-spin" />}
            Save entry
          </button>
        </div>
      </div>
    );
  }

  // --- PROCESSING ---
  if (stage === 'processing') {
    return (
      <div
        key="processing"
        ref={stageTarget}
        tabIndex={-1}
        role="status"
        className="surface flex flex-col items-center gap-3 px-6 py-8 text-center outline-none"
      >
        <Loader2 className="text-primary size-6 animate-spin" />
        <p className="text-muted-foreground text-sm">Analysing your entry…</p>
      </div>
    );
  }

  // --- IDLE: mode picker ---
  if (mode === 'idle') {
    return (
      <div key="idle" className="surface-flat flex gap-2 p-3">
        <button
          ref={stageTarget}
          type="button"
          onClick={() => setMode('text')}
          className={cn(
            'border-border flex flex-1 items-center justify-center gap-2 rounded-[10px] border px-3 py-3 text-sm transition-colors',
            'hover:border-primary hover:bg-primary-soft hover:text-primary',
          )}
        >
          <FileText className="size-4" />
          Paste text
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('photo');
            setTimeout(() => fileRef.current?.click(), 50);
          }}
          className={cn(
            'border-border flex flex-1 items-center justify-center gap-2 rounded-[10px] border px-3 py-3 text-sm transition-colors',
            'hover:border-primary hover:bg-primary-soft hover:text-primary',
          )}
        >
          <Camera className="size-4" />
          Upload photo
        </button>
      </div>
    );
  }

  // --- TEXT / PHOTO INPUT ---
  return (
    <div key={mode} className="surface flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          {mode === 'text' ? (
            <>
              <FileText className="text-primary size-4" /> Paste journal text
            </>
          ) : (
            <>
              <Camera className="text-primary size-4" /> Upload a photo
            </>
          )}
        </div>
        <button
          type="button"
          onClick={reset}
          className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md"
          aria-label="Cancel"
        >
          <X className="size-4" />
        </button>
      </div>

      {mode === 'text' && (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste or type your journal entry here - raw notes, voice transcript, anything…"
          aria-label="Journal text to analyze"
          rows={7}
          className="input resize-none"
          autoFocus
        />
      )}

      {mode === 'photo' && (
        <div>
          <input
            ref={fileRef}
            type="file"
            // No `capture`: on a phone it opens the camera directly with no
            // way to pick a page photographed earlier, which "Upload photo"
            // and "Tap to choose a photo" promise. Without it the system sheet
            // still offers the camera alongside the photo library.
            accept={JOURNAL_IMAGE_TYPES.join(',')}
            className="sr-only"
            onChange={handleFileChange}
            aria-label="Journal image"
          />
          {imagePreviewUrl ? (
            <div className="relative overflow-hidden rounded-[10px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imagePreviewUrl}
                alt="Journal page preview"
                className="max-h-64 w-full object-contain"
              />
              <button
                type="button"
                onClick={() => {
                  // Drop a read still running, or it finished after the photo
                  // was removed and Analyse sent the photo anyway.
                  readerRef.current = null;
                  setImageBase64(null);
                  clearImagePreview();
                  if (fileRef.current) fileRef.current.value = '';
                }}
                className="bg-background/80 absolute top-2 right-2 inline-flex size-6 items-center justify-center rounded-full backdrop-blur-sm"
                aria-label="Remove image"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ) : (
            <button
              ref={stageTarget}
              type="button"
              onClick={() => fileRef.current?.click()}
              className="border-border text-muted-foreground hover:border-primary hover:text-primary flex w-full flex-col items-center gap-2 rounded-[10px] border border-dashed px-4 py-8 text-sm"
            >
              <Upload className="size-5" />
              Tap to choose a photo
            </button>
          )}
          {imagePreviewUrl && (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Optional: add any context or notes to go along with the photo…"
              aria-label="Journal image context"
              maxLength={MAX_JOURNAL_EXTRACT_TEXT_LENGTH}
              rows={3}
              className="input mt-3 resize-none"
            />
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={mode === 'text' ? !text.trim() : !imageBase64}
          className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          <Sparkles className="size-3.5" />
          Analyse with AI
          <ChevronRight className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
