/**
 * llmProvider.js
 * ----------------
 * A tiny abstraction so the rest of the app doesn't care which LLM vendor
 * is behind /api/recommend. Controlled by the LLM_PROVIDER env var:
 *
 *   LLM_PROVIDER=anthropic  -> uses ANTHROPIC_API_KEY + CLAUDE_MODEL   (paid)
 *   LLM_PROVIDER=gemini     -> uses GEMINI_API_KEY + GEMINI_MODEL     (free tier)
 *   LLM_PROVIDER=groq       -> uses GROQ_API_KEY + GROQ_MODEL         (free tier)
 *
 * All branches expose the same shape:
 *   streamRecommendation(prompt, { onText(delta), onDone(), onError(err) })
 *
 * NOTE: this file is used by the Express/Docker/AWS deployment path
 * (server.js). The Vercel deployment path (api/recommend.js) is a separate,
 * self-contained implementation that talks to Groq directly and does not
 * import this file.
 */

const PROVIDER = (process.env.LLM_PROVIDER || 'anthropic').toLowerCase();

// ---------------------------------------------------------------------------
// Anthropic Claude
// ---------------------------------------------------------------------------
function makeAnthropicProvider() {
  const Anthropic = require('@anthropic-ai/sdk');
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const model = process.env.CLAUDE_MODEL || 'claude-sonnet-4-6';

  if (!apiKey) {
    throw new Error('LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set.');
  }

  const client = new Anthropic({ apiKey });

  return {
    label: `anthropic:${model}`,
    async streamRecommendation(prompt, { onText, onDone, onError }) {
      try {
        const stream = client.messages.stream({
          model,
          max_tokens: 1024,
          messages: [{ role: 'user', content: prompt }],
        });

        stream.on('text', (delta) => onText(delta));
        stream.on('error', (err) => onError(err));

        await stream.finalMessage();
        onDone();
      } catch (err) {
        onError(err);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Google Gemini (free tier — get a key at https://aistudio.google.com/apikey)
// ---------------------------------------------------------------------------
function makeGeminiProvider() {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!apiKey) {
    throw new Error('LLM_PROVIDER=gemini but GEMINI_API_KEY is not set.');
  }

  const client = new GoogleGenerativeAI(apiKey);
  const genModel = client.getGenerativeModel({ model });

  return {
    label: `gemini:${model}`,
    async streamRecommendation(prompt, { onText, onDone, onError }) {
      try {
        const result = await genModel.generateContentStream(prompt);
        for await (const chunk of result.stream) {
          const text = chunk.text();
          if (text) onText(text);
        }
        onDone();
      } catch (err) {
        onError(err);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Groq (free tier, OpenAI-compatible endpoint — get a key at https://console.groq.com)
// ---------------------------------------------------------------------------
function makeGroqProvider() {
  const OpenAI = require('openai');
  const apiKey = process.env.GROQ_API_KEY;
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

  if (!apiKey) {
    throw new Error('LLM_PROVIDER=groq but GROQ_API_KEY is not set.');
  }

  const client = new OpenAI({ apiKey, baseURL: 'https://api.groq.com/openai/v1' });

  return {
    label: `groq:${model}`,
    async streamRecommendation(prompt, { onText, onDone, onError }) {
      try {
        const stream = await client.chat.completions.create({
          model,
          messages: [{ role: 'user', content: prompt }],
          stream: true,
        });

        for await (const chunk of stream) {
          const delta = chunk.choices?.[0]?.delta?.content;
          if (delta) onText(delta);
        }
        onDone();
      } catch (err) {
        onError(err);
      }
    },
  };
}

// ---------------------------------------------------------------------------

function createProvider() {
  if (PROVIDER === 'gemini') return makeGeminiProvider();
  if (PROVIDER === 'anthropic') return makeAnthropicProvider();
  if (PROVIDER === 'groq') return makeGroqProvider();
  throw new Error(`Unknown LLM_PROVIDER "${PROVIDER}". Use "anthropic", "gemini", or "groq".`);
}

module.exports = { createProvider, PROVIDER };
