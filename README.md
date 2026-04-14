# 🏦 RBI Compliance Intelligence System v2

AI-powered web app that detects compliance gaps between RBI regulatory documents and bank policy documents — with a **full visual dashboard** (score gauge, donut chart, radar chart, bar charts, heatmap, trend line).

---

## ✨ Visual Dashboard

| Visual | What it shows |
|---|---|
| 🎯 Animated Score Gauge | Compliance score sweeping from 0 to result |
| 🍩 Donut Chart | Missing / Partial / Contradiction breakdown |
| 📊 Horizontal Bar Chart | Coverage % per regulation area |
| 🕸 Radar Chart | Bank coverage vs RBI requirements |
| 🔥 Heatmap | Risk level by department × category |
| 📈 Trend Line | Score decline over audit history |
| 📶 Severity Bar | High / Medium / Low violation counts |
| 🧱 Stacked Bar | Compliant vs violated clauses |

---

## 🚀 Setup — Only 3 steps

### 1. Add your OpenAI API key

```bash
cd backend
cp .env.example .env
# Edit .env: OPENAI_API_KEY=sk-your-key-here
```

### 2. Install backend dependencies

```bash
cd backend
npm install
```

### 3. Start (single command)

```bash
cd backend
npm run dev
```

Open **http://localhost:3001** — the full app loads directly.

> No frontend build step needed. The entire UI is served as a single HTML file.

---

## 💰 Cost per analysis (~$0.08)

| Step | Model | Cost |
|---|---|---|
| Embeddings | text-embedding-3-small | ~$0.002 |
| Violation analysis ×12 | gpt-4o | ~$0.06 |
| Audio summary | gpt-4o | ~$0.001 |
| TTS (optional) | tts-1 | ~$0.015 |

---

## 🔧 Troubleshooting

| Problem | Fix |
|---|---|
| Charts not showing | Ensure internet access (Chart.js loads from CDN) |
| "Could not extract text" | PDF is scanned/image. Use a text-based PDF |
| OpenAI errors | Check `.env` key and billing at platform.openai.com |
| Port conflict | Change `PORT` in `.env` |
