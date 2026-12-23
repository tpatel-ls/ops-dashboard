import { NextResponse } from 'next/server';
import { getAnthropic, MODELS } from '@/lib/server/ai';
import { requestAllowed } from '@/lib/server/guard';
import { boundedText } from '@/lib/server/input';
import { MAX_CHAT_QUESTION_LENGTH } from '@/lib/ask-context';

export const runtime = 'nodejs';

const MAX_CONTEXT = 60_000;

const CUT_OFF_NOTE =
  '(This answer reached its length limit and stops here. Ask about fewer items to see the rest.)';

const CHAT_SYSTEM = `You are the project intelligence assistant inside Taskify. The user is asking about their organizations, projects, domains, schedules, and open tasks.

Answer using ONLY the information provided in the CONTEXT block below. Be concise and direct. If the context does not contain enough information to answer, say so honestly. Do not invent data. Format your response in plain text - no markdown headers, keep lists minimal.`;

export async function POST(req: Request): Promise<Response> {
  if (!(await requestAllowed(req))) {
    return NextResponse.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
  }

  let question = '';
  let context = '';
  try {
    const body = (await req.json()) as { question?: unknown; context?: unknown };
    question = boundedText(body?.question, MAX_CHAT_QUESTION_LENGTH);
    context = boundedText(body?.context, MAX_CONTEXT);
  } catch {
    /* ignore malformed body */
  }

  if (!question) return NextResponse.json({ ok: false, reason: 'empty' }, { status: 400 });
  const client = getAnthropic();
  if (!client) return NextResponse.json({ ok: false, reason: 'no-key' }, { status: 503 });

  try {
    const resp = await client.messages.create({
      model: MODELS.chat,
      max_tokens: 1024,
      system: CHAT_SYSTEM,
      messages: [
        {
          role: 'user',
          content: `${question}\n\nCONTEXT:\n${context}`,
        },
      ],
    });

    const answer = resp.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();
    if (!answer) return NextResponse.json({ ok: false, reason: 'no-result' });

    // A list that stopped at the token limit read as the complete list.
    const cutOff = resp.stop_reason === 'max_tokens';
    return NextResponse.json({
      ok: true,
      answer: cutOff ? `${answer}\n\n${CUT_OFF_NOTE}` : answer,
    });
  } catch (err) {
    console.error('[api/chat] error:', err);
    return NextResponse.json({ ok: false, reason: 'error' });
  }
}
