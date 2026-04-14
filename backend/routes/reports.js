const express = require('express');
const { getRecent, getAnalysis } = require('../utils/db');
const router  = express.Router();

router.get('/', (_req, res) => {
  try { res.json(getRecent()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/:id/json', (req, res) => {
  const r = getAnalysis(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Disposition', `attachment; filename="compliance-${req.params.id}.json"`);
  res.json(r);
});

router.get('/:id/text', (req, res) => {
  const r = getAnalysis(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });

  const lines = [
    '='.repeat(60),
    'RBI COMPLIANCE INTELLIGENCE SYSTEM - REPORT',
    '='.repeat(60),
    `ID: ${r.id}`,
    `Date: ${new Date(r.analyzedAt).toLocaleString()}`,
    `RBI Doc: ${r.rbiFilename}`,
    `Bank Doc: ${r.bankFilename}`,
    '',
    `Compliance Score: ${r.complianceScore}/100`,
    `Risk Level: ${r.riskLevel}`,
    `Violations: ${r.violationsCount}`,
    '',
    '-'.repeat(60),
    'VIOLATIONS',
    '-'.repeat(60),
    '',
    ...r.violations.flatMap((v, i) => [
      `${i + 1}. [${v.type}] ${v.severity.toUpperCase()} severity | ${v.regulatoryReference || ''}`,
      `   RBI (p.${v.rbiClause.page}): "${v.rbiClause.text.substring(0, 200)}..."`,
      `   Bank: ${v.bankClause ? '"' + v.bankClause.text.substring(0, 200) + '..."' : 'NOT FOUND'}`,
      `   Issue: ${v.explanation}`,
      `   Fix: ${v.suggestedFix}`,
      '',
    ]),
    '='.repeat(60),
  ];

  res.setHeader('Content-Type', 'text/plain');
  res.setHeader('Content-Disposition', `attachment; filename="compliance-${req.params.id}.txt"`);
  res.send(lines.join('\n'));
});

module.exports = router;
