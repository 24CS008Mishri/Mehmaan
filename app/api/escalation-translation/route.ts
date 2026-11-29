const sourceCodes = {
  hindi: 'hi-IN',
  hinglish: 'hi-IN',
  gujarati: 'gu-IN',
} as const;

export async function POST(request: Request) {
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) return Response.json({ translation: null }, { status: 503 });

  const body = await request.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const language = body?.language;
  if (!text || text.length > 500 || typeof language !== 'string' || !Object.hasOwn(sourceCodes, language)) {
    return Response.json({ translation: null }, { status: 400 });
  }

  try {
    const response = await fetch('https://api.sarvam.ai/translate', {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        input: text,
        source_language_code: sourceCodes[language as keyof typeof sourceCodes],
        target_language_code: 'en-IN',
        model: 'mayura:v1',
      }),
    });
    if (!response.ok) return Response.json({ translation: null }, { status: 502 });
    const result = await response.json();
    const translation = typeof result.translated_text === 'string' ? result.translated_text.trim() : '';
    return Response.json({ translation: translation || null });
  } catch {
    return Response.json({ translation: null }, { status: 502 });
  }
}
