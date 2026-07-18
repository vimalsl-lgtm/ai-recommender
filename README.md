# Compass — AI Recommendation Engine

A full-stack app that takes a user's stated preferences (movies, books, career
paths, music, travel) and streams back five personalized recommendations from
an AI model in real time.

This project supports **two independent deployment paths** — use whichever
fits your situation. Both share the same frontend (`public/`).

| | AWS path | Vercel path |
|---|---|---|
| Backend | Express server (`server.js` + `llmProvider.js`) | Edge Functions (`api/recommend.js`, `api/health.js`) |
| Packaging | Docker (`Dockerfile`) | None needed — zero-config |
| Hosting | AWS Elastic Beanstalk | Vercel |
| AI providers supported | Anthropic Claude, Google Gemini, or Groq (switch via `LLM_PROVIDER`) | Groq only |
| Cost | Free-tier eligible EC2 + free CloudFront for HTTPS; Anthropic needs paid credit | Genuinely free, no card |

```
ai-recommender/
├── server.js                # AWS/Docker path: Express backend
├── llmProvider.js           # AWS/Docker path: multi-provider abstraction
├── Dockerfile                # AWS/Docker path: container packaging
├── .dockerignore
├── .ebextensions/
│   └── healthcheck.config    # AWS/Docker path: EB health check + single-instance config
├── api/
│   ├── recommend.js          # Vercel path: streams recommendations via Groq
│   └── health.js             # Vercel path: health check
├── public/
│   ├── index.html
│   ├── style.css
│   └── script.js
├── package.json               # dependencies for the AWS/Docker path only
├── .env.example                # template — copy to .env, never commit the real one
└── .gitignore
```

---

## Path A — Vercel (recommended: free, no card, HTTPS built in)

### 1. Get a free Groq API key
https://console.groq.com/keys — sign up, no card required, create a key.

### 2. Run it locally
```bash
npm install -g vercel
vercel login
cp .env.example .env
# edit .env, set GROQ_API_KEY to your real key
vercel dev
```
Visit `http://localhost:3000`.

### 3. Deploy live
**Via GitHub (browser-only after this):**
1. Push this repo to GitHub.
2. https://vercel.com/signup → **Continue with GitHub**.
3. **Add New → Project** → import the repo.
4. Add environment variables `GROQ_API_KEY` and `GROQ_MODEL` before deploying.
5. Click **Deploy** → get a live `https://your-project.vercel.app` URL.

**Or via CLI:**
```bash
vercel env add GROQ_API_KEY
vercel env add GROQ_MODEL
vercel --prod
```

---

## Path B — AWS Elastic Beanstalk (Docker)

### 1. Install dependencies and set up `.env`
```bash
npm install
cp .env.example .env
# set LLM_PROVIDER and the matching API key (anthropic / gemini / groq)
```

### 2. Run locally
```bash
npm start
```
Visit `http://localhost:8080`.

### 3. Test with Docker
```bash
docker build -t compass-recommender .
docker run --rm -p 8080:8080 --env-file .env compass-recommender
```

### 4. Deploy to Elastic Beanstalk
```bash
eb init -p docker compass-recommender --region us-east-1
eb create compass-recommender-env \
  --instance-type t3.micro \
  --envvars LLM_PROVIDER=groq,GROQ_API_KEY=your-real-key,GROQ_MODEL=llama-3.3-70b-versatile
eb open
```

`.ebextensions/healthcheck.config` configures `EnvironmentType: SingleInstance`
so no Application Load Balancer is created — this keeps the deployment inside
AWS's free tier (the ALB is the main cost driver otherwise).

### 5. HTTPS without a custom domain
Put a CloudFront distribution in front of the EB environment's HTTP URL, with
**Viewer protocol policy: Redirect HTTP to HTTPS**. CloudFront's own
`*.cloudfront.net` domain gets you a free public HTTPS URL with no domain
purchase needed.

### 6. Rotate keys / redeploy / tear down
```bash
eb setenv GROQ_API_KEY=your-new-key
eb deploy
eb terminate compass-recommender-env
```

---

## Security checklist (both paths)

- ✅ API keys are read only via `process.env` on the server side — never
  referenced anywhere under `public/`.
- ✅ `.env` is git-ignored and docker-ignored; only `.env.example` (no real
  secrets) is committed.
- ✅ Input length is validated server-side before it's sent to the model.
- ✅ AWS path: Helmet security headers, CORS lockdown, rate limiting, non-root
  Docker user.
- ✅ Vercel path: environment variables are encrypted at rest and never
  shipped to the browser bundle.

---

## How the streaming works

Both paths open a `text/event-stream` response and forward each token from
the AI provider to the browser as an SSE `chunk` event as soon as it arrives.
The frontend (`public/script.js`) reads the response body with a
`ReadableStream` reader and appends new text into the page immediately — so
recommendations visibly type themselves out rather than appearing all at
once.
