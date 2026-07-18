// api/health.js
export const config = { runtime: 'edge' };

export default function handler() {
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  return new Response(JSON.stringify({ status: 'ok', provider: `groq:${model}` }), {
    headers: { 'Content-Type': 'application/json' },
  });
}
