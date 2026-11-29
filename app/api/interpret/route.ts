import { items, type Item } from '../../../workflows/requests';

export async function POST(request: Request) {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) return Response.json({ items: [], message: 'OpenRouter key not set' });

  const body = await request.json().catch(() => null);
  if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > 500) {
    return Response.json({ items: [] }, { status: 400 });
  }

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: process.env.OPENROUTER_MODEL?.trim() || 'openai/gpt-6-luna',
        messages: [
          { role: 'system', content: 'Classify hotel guest utterances in English, Hindi, Gujarati or Hinglish. Return only a JSON array of requested items using this exact vocabulary: ' + items.join(', ') + '. Only include items explicitly requested for delivery. Return [] for questions, complaints, cancellations, or mixed unrelated intents.' },
          { role: 'user', content: body.text },
        ],
      }),
    });
    if (!response.ok) return Response.json({ items: [] }, { status: 502 });
    const result = await response.json();
    const proposed: unknown = JSON.parse(result.choices[0].message.content);
    const valid = Array.isArray(proposed) && proposed.every((item) => items.includes(item as Item));
    return Response.json({ items: valid ? [...new Set(proposed)] : [] });
  } catch {
    return Response.json({ items: [] }, { status: 502 });
  }
}
