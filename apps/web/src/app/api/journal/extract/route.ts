import Anthropic from '@anthropic-ai/sdk';
import { NextResponse } from 'next/server';
import { getAnthropic, MODELS } from '@/lib/server/ai';
import { requestAllowed } from '@/lib/server/guard';
import { type JournalImageMediaType, validateJournalImage } from '@/lib/server/journal-image';
import { boundedText, boundedTextList } from '@/lib/server/input';
import { MAX_JOURNAL_EXTRACT_TEXT_LENGTH } from '@/lib/journal-extract-error';
import {
  journalExtractionSystem,
  normalizeJournalExtraction,
} from '@/lib/server/journal-extraction';

export const runtime = 'nodejs';

const MAX_ROUTINE_NAMES = 100;
const MAX_ROUTINE_NAME_LENGTH = 200;

export async function POST(req: Request): Promise<Response> {
  if (!(await requestAllowed(req))) {
    return NextResponse.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
  }

  let text = '';
  let imageBase64: string | undefined;
  let mediaType: JournalImageMediaType | undefined;
  let routineNames: string[] = [];

  try {
    const body = (await req.json()) as {
      text?: unknown;
      imageBase64?: unknown;
      mediaType?: unknown;
      routineNames?: unknown;
    };
    text = boundedText(body?.text, MAX_JOURNAL_EXTRACT_TEXT_LENGTH);
    imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : undefined;
    const requestedMediaType = typeof body?.mediaType === 'string' ? body.mediaType : 'image/jpeg';
    if (imageBase64) {
      const image = validateJournalImage(imageBase64, requestedMediaType);
      if (!image.ok) {
        return NextResponse.json(
          { ok: false, reason: image.reason },
          { status: image.reason === 'image-too-large' ? 413 : 400 },
        );
      }
      imageBase64 = image.data;
      mediaType = image.mediaType;
    }
    routineNames = boundedTextList(body?.routineNames, MAX_ROUTINE_NAMES, MAX_ROUTINE_NAME_LENGTH);
  } catch {
    /* ignore malformed body */
  }

  if (!text && !imageBase64) {
    return NextResponse.json({ ok: false, reason: 'empty' }, { status: 400 });
  }

  const client = getAnthropic();
  if (!client) return NextResponse.json({ ok: false, reason: 'no-key' }, { status: 503 });

  const entryText = text || '(see image)';

  const userContent: Anthropic.MessageParam['content'] = imageBase64
    ? [
        {
          type: 'image',
          source: {
            type: 'base64',
            media_type: mediaType || 'image/jpeg',
            data: imageBase64,
          },
        },
        { type: 'text', text: entryText },
      ]
    : entryText;

  try {
    const resp = await client.messages.create({
      model: MODELS.vision,
      // The reply repeats the whole entry as `body`, and the text alone may run
      // to 8,000 characters (about 2,000 tokens), so 1024 cut long entries off.
      max_tokens: 4096,
      system: journalExtractionSystem(routineNames),
      tool_choice: { type: 'tool', name: 'extract_journal' },
      tools: [
        {
          name: 'extract_journal',
          description: 'Extract structured fields from a journal entry (text or photo).',
          input_schema: {
            type: 'object',
            properties: {
              summary: {
                type: 'string',
                description: 'One concise sentence summarising the entry.',
              },
              body: {
                type: 'string',
                description: "Cleaned, readable journal text preserving the user's voice.",
              },
              mood: {
                type: 'string',
                enum: ['great', 'good', 'neutral', 'low', 'rough'],
                description: 'Inferred mood from the entry.',
              },
              tags: {
                type: 'array',
                items: { type: 'string' },
                description: 'Up to 6 lowercase topic tags.',
              },
              habitsDone: {
                type: 'array',
                items: { type: 'string' },
                description:
                  'Subset of the provided routineNames that were clearly completed today, matched case-insensitively but returned with original casing.',
              },
            },
            required: ['summary', 'body', 'mood', 'tags', 'habitsDone'],
          },
        },
      ],
      messages: [{ role: 'user', content: userContent }],
    });

    // A cut-off reply can still hold a summary and the start of the body, which
    // was shown for review as if it were the whole entry.
    if (resp.stop_reason === 'max_tokens') {
      return NextResponse.json({ ok: false, reason: 'truncated' });
    }

    const toolUse = resp.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const result = normalizeJournalExtraction(toolUse?.input, routineNames);
    if (!result) return NextResponse.json({ ok: false, reason: 'no-result' });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    console.error('[api/journal/extract] error:', err);
    return NextResponse.json({ ok: false, reason: 'error' });
  }
}
