# DamanClub WinGo Scraper (Node.js)

`https://damanclub.bar/#/` ke **WinGo 30s, 1Min, 3Min, aur 5Min** results scrape karne ke liye Node.js + Playwright scraper aur zero-dependency local JSON API server.

## Features

- Sabhi 4 WinGo intervals: **`30s`**, **`1min`**, **`3min`**, **`5min`**
- Persistent Chromium profile (`./.browser-profile`) — sirf ek baar manually login karo (CAPTCHA/OTP safe, password code mein hardcode nahi hota)
- **Discovery mode** (`npm run discover`) — WinGo tabs ke real JSON API endpoints aur sample payload shape `data/discovered-endpoints.json` mein save karta hai (tokens/secrets redacted)
- **API interception + DOM fallback** — `Game History` JSON responses ko parse karta hai; agar match na ho to visible DOM rows padhta hai
- Deduplicated atomic writes per interval:
  - `data/wingo-30s.json` / `.csv`
  - `data/wingo-1min.json` / `.csv`
  - `data/wingo-3min.json` / `.csv`
  - `data/wingo-5min.json` / `.csv`
  - `data/latest.json`
- Watch mode (`npm run watch`) — lagatar naye results collect karta rehta hai
- Local JSON API server (`npm run api`)

## Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

*(Ya agar already Google Chrome installed hai aur Chromium download nahi karna chahte, to `.env` mein `BROWSER_CHANNEL=chrome` set kar do.)*

*(Optional: `.env` mein `SITE_PHONE` aur `SITE_PASSWORD` bhar sakte ho to login fields auto-fill ho jayengi, lekin `.env` ko kabhi commit mat karna.)*

## Usage

### 1. First-time Login & Endpoint Discovery

```bash
npm run discover
```

1. Jo Chromium window khule, usme `damanclub.bar` par login karo (CAPTCHA/verification manually complete karo).
2. WinGo game page open karo.
3. Ek-ek karke **WinGo 30s**, **1Min**, **3Min**, aur **5Min** tabs par click karo aur Game History load hone do.
4. Terminal mein **ENTER** dabao.
5. `data/discovered-endpoints.json` save ho jayega aur login session `./.browser-profile` mein persist ho jayega.

### 2. Scrape Results (One-shot)

```bash
npm run scrape
```

Sirf ek interval scrape karna ho to:

```bash
node --env-file-if-exists=.env src/scraper.js --interval=1min
```

### 3. Live Watch Mode

```bash
npm run watch
```

Headless mode mein chalane ke liye `.env` mein `HEADLESS=true` set karo (session pehle `npm run discover` se save hona chahiye).

### 4. Local JSON API Server

```bash
npm run api
```

Endpoints:
- `GET http://localhost:3000/health`
- `GET http://localhost:3000/api/wingo/latest`
- `GET http://localhost:3000/api/wingo/30s?limit=20`
- `GET http://localhost:3000/api/wingo/1min?limit=20`
- `GET http://localhost:3000/api/wingo/3min?limit=20`
- `GET http://localhost:3000/api/wingo/5min?limit=20`

## Output Format

```json
{
  "issue": "20261228100010103",
  "number": 7,
  "size": "big",
  "color": "green",
  "premium": "417",
  "interval": "1min",
  "source": "api:...",
  "scrapedAt": "2026-12-28T08:30:00.000Z"
}
```

## Notes

- Agar `npm run discover` ke baad koi tab button match na ho ya custom API field names hon, to `data/discovered-endpoints.json` (credentials hata kar) share kar dena — exact selectors aur endpoint pattern lock kar denge.
- Is repo mein koi hardcoded credentials nahi hain. `.env` aur `.browser-profile/` `.gitignore` mein hain.
