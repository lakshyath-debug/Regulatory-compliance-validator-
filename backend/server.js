require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs');

const app  = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Ensure directories exist
['uploads','data'].forEach(d => {
  const dir = path.join(__dirname, d);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// FIX 1: All routes registered BEFORE listen()
app.use('/api/analyze', require('./routes/analyze'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/audio',   require('./routes/audio'));
app.use('/api/debug',   require('./routes/debug'));   // was after listen() — broken
app.get('/api/health',  (_req, res) => res.json({ status:'ok', version:'2.0' }));

// Frontend
const frontendFile = path.join(__dirname, '..', 'frontend', 'index.html');
app.get('*', (_req, res) => res.sendFile(frontendFile));

app.listen(PORT, () => {
  console.log(`\n🏦 RBI Compliance Intelligence System v2`);
  console.log(`✅ App    → http://localhost:${PORT}`);
  console.log(`🔑 API Key: ${process.env.OPENAI_API_KEY ? 'Configured ✓' : 'Not set (free mode)'}\n`);
});
