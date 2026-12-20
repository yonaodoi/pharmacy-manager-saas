const DEFAULT_AI_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_AI_MODEL = 'gpt-4o-mini';
const text = (value, max) => String(value ?? '').trim().slice(0, max);

function unavailable(error) {
  return Object.freeze({ available: false, error, suggest: null });
}

/**
 * Optional AI helper for the public URS form. Any OpenAI-compatible chat
 * completions endpoint works (OpenAI, OpenRouter, Groq, ...), configured with
 * URS_AI_API_KEY, URS_AI_API_URL and URS_AI_MODEL. Without a key the form
 * keeps its built-in, offline suggestions.
 */
export function createUrsAssistant(env = process.env, fetchImpl = globalThis.fetch) {
  const apiKey = text(env.URS_AI_API_KEY, 500);
  if (!apiKey) return unavailable('AI assistance is not configured. Set URS_AI_API_KEY in the server environment.');
  if (typeof fetchImpl !== 'function') return unavailable('AI assistance requires the Node.js fetch API.');
  let endpoint;
  try {
    endpoint = new URL(text(env.URS_AI_API_URL, 500) || DEFAULT_AI_URL);
  } catch {
    return unavailable('URS_AI_API_URL must be a valid HTTPS URL.');
  }
  if (endpoint.protocol !== 'https:') return unavailable('URS_AI_API_URL must use HTTPS.');
  const model = text(env.URS_AI_MODEL, 120) || DEFAULT_AI_MODEL;

  const suggest = async ({ mode, fields }) => {
    const details = {
      clientName: text(fields?.clientName, 120),
      organization: text(fields?.organization, 160),
      service: text(fields?.service, 200),
      quantity: Number(fields?.quantity) || 1,
      priority: ['normal', 'high', 'urgent'].includes(fields?.priority) ? fields.priority : 'normal',
      neededBy: text(fields?.neededBy, 10),
      notes: text(fields?.notes, 2000),
    };
    const instruction = mode === 'rephrase'
      ? 'Rewrite the notes more clearly, keeping the client\'s meaning and facts.'
      : 'Draft the requirements from the details provided.';
    let response;
    try {
      response = await fetchImpl(endpoint.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 220,
          messages: [
            {
              role: 'system',
              content: 'You write short requirement notes for Nayotec Solutions, a pharmacy software company in Uganda. Use plain English, 1 to 3 sentences or short bullets, at most 90 words. Use only facts the client provided: never invent prices, dates, promises or contact details. Do not add greetings or signatures. Return only the suggested text.',
            },
            { role: 'user', content: `${instruction}\n\nClient details:\n${JSON.stringify(details)}` },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (cause) {
      const error = new Error(`Could not reach the AI service: ${cause?.message || 'network error'}.`);
      error.code = 'urs_ai_unreachable';
      throw error;
    }
    if (!response.ok) {
      const error = new Error(`The AI service returned HTTP ${response.status}.`);
      error.code = 'urs_ai_failed';
      throw error;
    }
    const result = await response.json().catch(() => null);
    const suggestion = text(result?.choices?.[0]?.message?.content, 1200);
    if (!suggestion) {
      const error = new Error('The AI service returned an empty suggestion.');
      error.code = 'urs_ai_empty';
      throw error;
    }
    return suggestion;
  };

  return Object.freeze({ available: true, error: null, suggest });
}
