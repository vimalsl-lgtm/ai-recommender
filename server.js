/**
 * AI Recommendation Engine — Backend (Express / Docker / AWS path)
 * -------------------------------------------------------------------
 * Express server that:
 *  - Serves the static frontend
 *  - Exposes POST /api/recommend which streams live recommendations
 *    from an LLM provider back to the browser (Server-Sent Events)
 *  - Keeps API keys strictly server-side (never sent to the client)
 *
 * NOTE: this file is only used when running locally with `npm start`,
 * building the Docker image, or deploying to AWS Elastic Beanstalk. The
 * Vercel deployment path uses api/recommend.js and api/health.js instead
 * and does not use this file.
 */

require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { createProvider } = require('./llmProvider');

// ---- Config / sanity checks -------------------------------------------------

const PORT = process.env.PORT || 8080;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*'; // set to your domain in prod

let llm;
try {
  llm = createProvider();
  console.log(`LLM provider ready: ${llm.label}`);
} catch (err) {
  console.error('FATAL:', err.message);
  console.error('Set LLM_PROVIDER (anthropic|gemini|groq) and the matching API key in .env.');
  process.exit(1);
}

// ---- App setup ---------------------------------------------------------------

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
      },
    },
  })
);

app.use(cors({ origin: ALLOWED_ORIGIN }));
app.use(compression());
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});
app.use('/api/', limiter);

// ---- Helpers -------------------------------------------------------------

const CATEGORY_LABELS = {
  movies: 'movies',
  books: 'books',
  careers: 'career paths',
  music: 'music',
  travel: 'travel destinations',
};

function buildPrompt({ category, preferences }) {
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

// ---- Routes ----------------------------------------------------------------

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', provider: llm.label });
});

app.post('/api/recommend', async (req, res) => {
  const { category, preferences } = req.body || {};

  if (!preferences || typeof preferences !== 'string' || preferences.trim().length < 3) {
    return res.status(400).json({ error: 'Please describe your preferences in a bit more detail.' });
  }
  if (preferences.length > 2000) {
    return res.status(400).json({ error: 'Preferences text is too long (max 2000 characters).' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  const send = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const prompt = buildPrompt({ category, preferences });

  try {
    await llm.streamRecommendation(prompt, {
      onText: (delta) => send('chunk', { text: delta }),
      onDone: () => {
        send('done', {});
        res.end();
      },
      onError: (err) => {
        console.error(`${llm.label} stream error:`, err);
        send('error', { message: 'The AI service ran into an issue. Please try again.' });
        res.end();
      },
    });
  } catch (err) {
    console.error('Recommendation error:', err);
    if (res.headersSent) {
      send('error', { message: 'The AI service ran into an issue. Please try again.' });
      res.end();
    } else {
      res.status(500).json({ error: 'Failed to generate recommendations.' });
    }
  }

  req.on('close', () => {
    // Client disconnected early — nothing further to clean up.
  });
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`AI Recommendation Engine listening on port ${PORT}`);
});
