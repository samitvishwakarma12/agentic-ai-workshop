# Opportunity Radar

Opportunity Radar helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

It combines:
- **TinyFish Search & Fetch APIs** to search across 20 trusted student portals and extract clean page text in real time.
- **OpenRouter (`openrouter/free`)** with structured JSON output to understand your profile, triage promising URLs, extract active opportunities, and score fit.
- **Server-Sent Events (SSE)** for live progress streaming (`Understanding you -> Searching trusted sites -> Reading pages -> Matching -> Done`).

All TinyFish and Gemini API calls run exclusively in server-side Next.js API routes. API keys are never exposed to the browser.

## Setup in 4 Steps

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Add your API keys to `.env.local`**
   Copy `.env.example` to `.env.local` and fill in your keys:
   ```env
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   OPENROUTER_API_KEY=your_openrouter_api_key_here
   # Optional: defaults to openrouter/free
   OPENROUTER_MODEL=openrouter/free
   ```

3. **Test all 20 trusted sources**
   ```bash
   npm run test:sources
   ```
   This fetches all 20 source URLs using TinyFish Fetch and prints a status table (`ok`, `thin`, or `failed`), character count, and a 120-character preview.

4. **Start the app**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

## Adding or Removing Sources

All 20 portals live in [`config/sources.ts`](./config/sources.ts). Each entry has:
```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons",
  jsHeavy: false,
}
```
Add, edit, or remove entries in `TRUSTED_SOURCES`—the pipeline, search domain filters, and the UI Sources panel update automatically.

## Note on `jsHeavy` Sources

Sources marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) render much of their listing content client-side. They may return thin text (`< 500` chars) with TinyFish Fetch and are candidates for the **TinyFish Agent API** in a future version.
