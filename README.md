# Marked

Paste any public YouTube link and get a quiz on it. Share the link so others can take it, get graded against what the video actually said, and see a report (score, retention, understanding, moments to rewatch) plus a leaderboard.

- AI: Google Gemini (free tier), which watches the video directly from its URL. A pasted transcript works as a fallback.
- Hosting: Vercel (static `public/` + Node functions in `api/`), storage in Vercel Blob.

## Run locally

```
npm install
node dev.mjs          # http://localhost:8888, mock AI answers without a key
```

Set `GEMINI_API_KEY` in the environment to use the real model locally.

## Deploy

```
vercel link --yes
vercel env add GEMINI_API_KEY production
vercel blob create-store marked-store --access private --yes
vercel deploy --prod
```
