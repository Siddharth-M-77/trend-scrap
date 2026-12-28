# WinGo Data API SaaS Platform (Node.js + Express + MongoDB/Redis)

Multi-tenant **Draw Data Feed + API Key Management SaaS** — built with:
- Pluggable **`DATA_SOURCE=rng`** (provably-fair SHA-256 RNG) or **`DATA_SOURCE=feed`** (multi-mirror JSON feed failover)
- Pluggable **`STORAGE_MODE=file`** (zero-setup local JSON + in-memory cache/rate-limit) or **`STORAGE_MODE=mongo`** (MongoDB + Redis)
- **API Key Hashing** (SHA-256; raw key shown only once on creation/rotation)
- **IP + Domain Whitelisting** (`ip_only`, `domain_only`, `both`, `either`, IPv4 CIDR, wildcard `*.example.com`)
- **Plan Expiry**, **Allowed Games**, **Per-Minute Rate Limiting**, **Usage Logs**
- **3 Web Pages**: Live Feed (`/`), Admin Panel (`/admin`), Buyer Docs (`/docs`)

## Quick Start (Local — Zero DB Needed)

```bash
npm install
npm start
```

Open:
- Live Dashboard: `http://localhost:3000/`
- Admin Panel: `http://localhost:3000/admin` (login with `ADMIN_API_KEY` from `.env`, or the temp dev key printed on startup)
- API Docs: `http://localhost:3000/docs`

## IP Whitelist vs Domain Whitelist (`verifyMode`)

| Mode | Checked Field | Best For |
|---|---|---|
| `ip_only` | Real client IP (`req.ip`, IPv4 CIDR supported) | Backend-to-backend VPS calls (strongest security) |
| `domain_only` | `Origin` / `Referer` hostname (`*.example.com` supported) | Browser apps (React/Next.js) |
| `both` | BOTH IP **and** Domain must match | Strictest lock (key-leak + website lock) |
| `either` | IP **or** Domain matches | Mixed client setups |

> **Behind Nginx / Cloudflare?** Set `TRUST_PROXY=1` in `.env` so Express reads the real client IP instead of the proxy's IP.

## Production VPS Deployment (Docker + MongoDB + Redis)

```bash
cp .env.example .env
# Edit .env: set strong ADMIN_API_KEY, RNG_SERVER_SEED, STORAGE_MODE=mongo, DATA_SOURCE=rng|feed
docker compose up -d --build
```

## Customer API (`/api/v1/*`)

```bash
# Latest result + live countdown
curl -H "x-api-key: wga_live_..." "http://localhost:3000/api/v1/latest?game=WinGo_1M"

# Last 20 rounds
curl -H "x-api-key: wga_live_..." "http://localhost:3000/api/v1/history?game=WinGo_30S&limit=20"

# Client quota, expiry, detected IP/domain, worker health
curl -H "x-api-key: wga_live_..." "http://localhost:3000/api/v1/status"
```

## Admin API (`/api/admin/*`)

Header: `x-admin-key: <ADMIN_API_KEY>`
- `GET /api/admin/overview`
- `GET /api/admin/worker-status`
- `GET /api/admin/clients`
- `POST /api/admin/clients` (returns raw `apiKey` once)
- `PATCH /api/admin/clients/:id`
- `POST /api/admin/clients/:id/rotate-key` (returns new raw `apiKey` once, invalidates old)
- `POST /api/admin/clients/:id/extend` (`{ "days": 30 }`)
- `DELETE /api/admin/clients/:id`
- `GET /api/admin/logs?limit=100&statusCode=403`

## Tests

```bash
npm test
```

## Compliance Note

For a commercial SaaS product, use **your own provably-fair RNG (`DATA_SOURCE=rng`)** or a **licensed/authorized feed**. Reselling third-party site data without permission carries ToS, uptime, and legal risks.
