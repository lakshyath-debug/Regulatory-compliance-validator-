const fs   = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, '..', 'data', 'analyses.json');

function load() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return { analyses: [] }; }
}
function save(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function saveAnalysis(id, data) {
  const db  = load();
  const idx = db.analyses.findIndex(a => a.id === id);
  const rec = { id, created_at: new Date().toISOString(), data };
  if (idx >= 0) db.analyses[idx] = rec;
  else db.analyses.unshift(rec);
  if (db.analyses.length > 50) db.analyses = db.analyses.slice(0, 50);
  save(db);
}

function getAnalysis(id) {
  const rec = load().analyses.find(a => a.id === id);
  return rec ? rec.data : null;
}

function getRecent(limit = 20) {
  return load().analyses.slice(0, limit).map(a => ({
    id:              a.id,
    created_at:      a.created_at,
    rbi_filename:    a.data.rbiFilename,
    bank_filename:   a.data.bankFilename,
    compliance_score: a.data.complianceScore,
    risk_level:      a.data.riskLevel,
    violations_count: a.data.violationsCount,
  }));
}

module.exports = { saveAnalysis, getAnalysis, getRecent };
