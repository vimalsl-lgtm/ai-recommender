// api/recommend.js
// A Vercel Edge Function — runs in a lightweight, globally-distributed runtime
// that supports true streaming responses via the standard Web Streams API.
// We call Groq's OpenAI-compatible endpoint directly with fetch (rather than
// an SDK) so this works reliably in the Edge runtime with zero Node-specific
// dependencies.

export const config = { runtime: 'edge' };

const CATEGORY_LABELS = {
  movies: 'movies',
  books: 'books',
  careers: 'career paths',
  music: 'music',
  travel: 'travel destinations',
};

function buildPrompt(category, preferences) {
  const label = CATEGORY_LABELS[category] || category || 'items';
  return [
    `You are a friendly, knowledgeable recommendation engine.`,
    `A user wants personalized ${label} recommendations.`,
    ``,
    `Here is what they told you about their preferences, taste, and constraints:`,
    `"""${preferences}"""`,
    ``,
    `Give 5 specific, well-matched recommendations. For each one:`,
    `- Bold the title/name`,
    `- Give a 1-2 sentence reason it fits their stated preferences`,
    ``,
    `Keep the whole response concise, scannable, and warm in tone. Use markdown formatting.`,
  ].join('\n');
}

function jsonError(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export default async function handler(req) {
  if (req.method !== 'POST') {
    return jsonError('Method not allowed', 405);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const { category, preferences } = body || {};

  if (!preferences || typeof preferences !== 'string' || preferences.trim().length < 3) {
    return jsonError('Please describe your preferences in a bit more detail.', 400);
  }
  if (preferences.length > 2000) {
    return jsonError('Preferences text is too long (max 2000 characters).', 400);
  }

  const apiKey = process.env.GROQ_API_KEY;
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

  if (!apiKey) {
    return jsonError('Server is missing GROQ_API_KEY. Set it in Vercel project settings.', 500);
  }

  const prompt = buildPrompt(category, preferences);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        const upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            stream: true,
          }),
        });

        if (!upstream.ok || !upstream.body) {
          send('error', { message: 'The AI service ran into an issue. Please try again.' });
          controller.close();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop(); // keep incomplete last line for next chunk

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload);
              const delta = json.choices?.[0]?.delta?.content;
              if (delta) send('chunk', { text: delta });
            } catch {
              // ignore malformed/partial SSE lines
            }
          }
        }

        send('done', {});
        controller.close();
      } catch (err) {
        send('error', { message: 'The AI service ran into an issue. Please try again.' });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
