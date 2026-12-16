# Hero Aggregator API (Render Free Tier)

Ultra-lightweight Node.js aggregator that fronts the 5 main Cloudflare Hero Workers plus a backup Worker. Designed for **Render Free Tier (0.1 CPU, 512 MB RAM)** with **zero npm dependencies** and native `fetch`.
---

## 🧩 Files

| File | Responsibility |
|---|---|
| `src/server.mjs` | Node HTTP server (built-in `http`, no Express) |
| `src/config.mjs` | Env parsing, dynamic worker discovery (`HERO_WORKER_1..N`) |
| `src/router.mjs` | Path/method → handler dispatch (`Set` lookups) |
| `src/handlers.mjs` | Request handling (`/hero`, `/health`, OPTIONS) |
| `src/aggregator.mjs` | Random → retry → backup orchestration |
| `src/worker-client.mjs` | Outbound fetch with 3s timeout + UA + error classification |
| `src/response.mjs` | Response builders (CORS, Cache-Control, `X-Hero-Worker`) |
| `src/logger.mjs` | Tagged structured logs (`[module] ...`) |
| `render.yaml` | Render Blueprint (auto-config) |
| `package.json` | Zero dependencies, `start: node src/server.mjs` |

---

## ⚙️ Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` / `HEAD` | `/`, `/hero`, `/api/hero` | Aggregated hero payload |
| `GET` / `HEAD` | `/health`, `/api/health` | Fast health check (no outbound calls) |
| `OPTIONS` | any | CORS preflight (204) |
| `GET` | `/favicon.ico` | 204 (avoids log noise) |

**Query params:** `?nocache=1` or `?refresh=1` forces `Cache-Control: no-store`.

**Headers on success:**
**On total failure (all 3 attempts):**
---

## 🚀 Render Deployment (GitHub → Render)

### Option A — Blueprint (recommended, fully automatic)
1. Push this repo to GitHub (`hero-aggregator`).
2. Render Dashboard → **New +** → **Blueprint**.
3. Connect this repo → Render auto-reads `render.yaml` → **Apply**.
4. Wait ~1 min. The service goes live at `https://hero-aggregator-xxxx.onrender.com`.

### Option B — Manual Web Service
1. Render Dashboard → **New +** → **Web Service** → Connect repo.
2. Settings:
   - **Runtime:** Node
   - **Build Command:** `echo 'No build required'`
   - **Start Command:** `node src/server.mjs`
   - **Health Check Path:** `/health`
   - **Instance Type:** Free
3. Add Environment Variables:
4. 4. **Create Web Service**.

---

## 🩺 Keep-Alive (prevent Render 15-minute sleep)

Render free web services sleep after 15 min of inactivity (cold start ≈ 30–50 s).

Set up a free monitor that pings `https://<your-service>.onrender.com/health` every 10–14 minutes:
- **UptimeRobot** (free): New Monitor → HTTP(s) → URL `/health` → interval 5–10 min.
- **cron-job.org** (free): New Cronjob → URL `/health` → every 10 min.

`/health` does **no outbound calls**, so pings cost ~0 CPU.

---

## 🧪 Testing (Termux / curl)

Replace `<HOST>` with your Render URL.

```bash
# 1. Health
curl -s https://<HOST>/health | python3 -m json.tool

# 2. Hero (shows which worker answered)
curl -s -D - https://<HOST>/hero | head -30
# look for: X-Hero-Worker: w-3  (or w-backup)

# 3. Force no browser cache
curl -s "https://<HOST>/hero?nocache=1" | python3 -m json.tool

# 4. Same response via / (alias)
curl -s https://<HOST>/ | python3 -m json.tool
HERO_WORKER_6=https://hero-api-6.example.workers.dev
[config] configuration loaded ... mainWorkers=6 workerIds=w-1,w-2,w-3,w-4,w-5,w-6
---

## ✅ সব ফাইল সম্পন্ন — এখন আপনার করণীয়

১. **`README.md`** ফাইলটি রিপোতে অ্যাড করুন এবং **Commit changes** করুন।
২. Render-এর ড্যাশবোর্ডে যান → **New +** → **Blueprint** (অথবা **Web Service**) → আপনার `hero-aggregator` GitHub রিপো কানেক্ট করুন।
৩. Render `render.yaml` পড়ে সব কনফিগ (এনভায়রনমেন্ট ভ্যারিয়েবলসহ) অটোমেটিক্যালি সেট করবে।
৪. **Apply / Deploy** দিন — ১–২ মিনিটে সার্ভিস লাইভ হবে।
৫. Render আপনাকে একটি URL দেবে (যেমন `https://hero-aggregator-xxxx.onrender.com`)।
৬. Termux থেকে চেক করুন:
```bash
curl -s -D - https://<YOUR_RENDER_URL>/health | head -20
curl -s -D - https://<YOUR_RENDER_URL>/hero | head -40
