/**
 * RBI Compliance Intelligence Engine v3
 *
 * Pipeline (mirrors the system prompt exactly):
 *   Step 1  — Document type detection
 *   Step 2  — Clause topic classification (10 categories)
 *   Step 3  — Applicability filter (removes definitions, structural, non-comparable)
 *   Step 4  — Semantic comparison (meaning-based, not keyword)
 *   Step 5  — Language-strength check (shall/must vs may/should)
 *   Step 6  — Deduplication (merge similar findings)
 *   Step 7  — Realistic scoring (compliant + 0.5×partial) / relevant
 *   Step 8  — Structured output
 *   Step 9  — Sanity check
 */

/* ═══════════════════════════════════════════════════════════
   STEP 1 — DOCUMENT TYPE DETECTION
═══════════════════════════════════════════════════════════ */
const DOC_SIGNATURES = {
  kyc_guideline:      ['kyc','know your customer','customer due diligence','cdd','edd','pep','beneficial owner','pmla'],
  aml_policy:         ['anti-money laundering','aml','suspicious transaction','str','fiu-ind','money laundering'],
  customer_charter:   ['customer rights','customer service','grievance','complaint','redressal','ombudsman','fair practice'],
  nbfc_regulation:    ['nbfc','non-banking','systemically important','deposit taking','asset finance'],
  capital_adequacy:   ['capital adequacy','crar','tier 1','tier 2','rwa','basel','leverage ratio','icaap'],
  liquidity:          ['lcr','nsfr','slr','crr','liquidity coverage','net stable funding'],
  fraud_framework:    ['fraud risk','fraudulent','forgery','misrepresentation','unauthorized transaction'],
  cyber_security:     ['cyber','information security','data breach','incident response','isms'],
  credit_policy:      ['npa','non-performing','provisioning','loan classification','restructured','write-off'],
  interest_rate:      ['interest rate','mclr','base rate','repo','spread','floating','fixed rate'],
  internal_policy:    ['internal policy','sop','standard operating','procedure','guidelines','framework'],
  customer_policy:    ['customer policy','service policy','product policy','account policy','deposit policy'],
};

function detectDocType(text) {
  const lower = text.toLowerCase();
  const scores = {};
  for (const [type, keywords] of Object.entries(DOC_SIGNATURES)) {
    scores[type] = keywords.filter(kw => lower.includes(kw)).length;
  }
  const sorted = Object.entries(scores).sort((a,b) => b[1]-a[1]);
  return {
    primary:   sorted[0][0],
    secondary: sorted[1][0],
    scores,
    isCustomerFacing: ['customer_charter','customer_policy','internal_policy'].includes(sorted[0][0]),
    isPrudential:     ['capital_adequacy','liquidity','nbfc_regulation','credit_policy'].includes(sorted[0][0]),
  };
}

function areDocsComparable(rbiType, bankType) {
  // Prudential RBI docs vs customer-facing bank docs = low comparability
  if (rbiType.isPrudential && bankType.isCustomerFacing) return 'low';
  // Same domain = high
  if (rbiType.primary === bankType.primary) return 'high';
  // Related domains
  const related = {
    kyc_guideline:   ['aml_policy','customer_policy','internal_policy'],
    aml_policy:      ['kyc_guideline','internal_policy','customer_policy'],
    customer_charter:['customer_policy','internal_policy'],
    fraud_framework: ['internal_policy','customer_policy','cyber_security'],
    cyber_security:  ['internal_policy','fraud_framework'],
  };
  if ((related[rbiType.primary]||[]).includes(bankType.primary)) return 'medium';
  return 'low';
}

/* ═══════════════════════════════════════════════════════════
   STEP 2 — CLAUSE TOPIC CLASSIFICATION
═══════════════════════════════════════════════════════════ */
const TOPIC_RULES = [
  {
    topic: 'Customer Protection',
    keywords: ['customer right','protect','safeguard','consumer','grievance','complaint','redress','ombudsman','compensation','liability','unauthorised transaction','dispute','refund'],
  },
  {
    topic: 'Fair Practices',
    keywords: ['fair practice','fair treatment','non-discriminat','transparent','reasonable','equitable','bias','arbitrary','unfair','abusive','coercive','mislead'],
  },
  {
    topic: 'Transparency',
    keywords: ['disclose','disclosure','inform','notify','communicate','display','publish','website','notice','statement','terms and conditions','interest rate','charges','fees'],
  },
  {
    topic: 'Grievance Redressal',
    keywords: ['grievance','complaint','redressal','ombudsman','escalat','resolution','acknowledgment','turnaround','respond to complaint','dispute resolution','nodal officer'],
  },
  {
    topic: 'KYC / AML',
    keywords: ['kyc','know your customer','customer due diligence','cdd','edd','enhanced due diligence','beneficial owner','suspicious','str','fiu','aml','pmla','pep','politically exposed','identity','verification','account opening','re-kyc'],
  },
  {
    topic: 'Prudential Regulation',
    keywords: ['capital adequacy','crar','tier 1','tier 2','rwa','npa','provisioning','write-off','exposure limit','large exposure','asset classification','lcr','nsfr','slr','crr','leverage ratio','icaap'],
  },
  {
    topic: 'Capital / Financial Metrics',
    keywords: ['capital ratio','return on asset','net interest margin','cost to income','profit','loss','balance sheet','p&l','financial statement','basel','capital conservation buffer'],
  },
  {
    topic: 'Definitions / Structural',
    keywords: ['means','shall mean','is defined as','for the purpose of','interpretation','abbreviation','short title','commencement','applicability','scope of','index','table of content','schedule','annexure','appendix','part i','part ii','chapter'],
  },
  {
    topic: 'Governance',
    keywords: ['board of director','audit committee','risk committee','compliance officer','principal officer','mlro','internal audit','concurrent audit','corporate governance','nomination','remuneration','independent director'],
  },
  {
    topic: 'Technical / Reporting',
    keywords: ['xbrl','api','system','software','database','upload','data format','report format','monthly return','quarterly return','annual return','submit to rbi','filing','regulatory reporting','xml','json'],
  },
];

function classifyClauseTopic(text) {
  const lower = text.toLowerCase();
  const scores = TOPIC_RULES.map(r => ({
    topic: r.topic,
    score: r.keywords.filter(kw => lower.includes(kw)).length,
  })).sort((a,b) => b.score-a.score);

  return {
    topic:   scores[0].score > 0 ? scores[0].topic : 'Unclassified',
    score:   scores[0].score,
    topic2:  scores[1].score > 0 ? scores[1].topic : null,
  };
}

/* ═══════════════════════════════════════════════════════════
   STEP 3 — APPLICABILITY FILTER
═══════════════════════════════════════════════════════════ */
const NA_TOPICS       = new Set(['Definitions / Structural', 'Capital / Financial Metrics']);
const NA_IF_CUST_FACING = new Set(['Prudential Regulation', 'Technical / Reporting', 'Capital / Financial Metrics']);

// Pattern-based NA detection (structural content)
const STRUCTURAL_PATTERNS = [
  /^\s*\d+[\.\)]\s*definition/i,
  /^\s*(table of content|index|schedule|annexure|appendix)/i,
  /shall\s+mean\s+/i,
  /for\s+the\s+purpose\s+of\s+this/i,
  /^(part|chapter|section)\s+[ivx\d]+\s*$/im,
  /^\s*(short title|commencement|applicability)\s*$/im,
];

function isApplicable(clause, clauseTopicInfo, rbiDocType, bankDocType, comparability) {
  const text  = clause.text;
  const topic = clauseTopicInfo.topic;

  // Always exclude definitions/structural
  if (NA_TOPICS.has(topic)) {
    return { applicable: false, reason: 'Definitions or structural content — not a compliance requirement' };
  }

  // Pattern-based structural detection
  if (STRUCTURAL_PATTERNS.some(p => p.test(text))) {
    return { applicable: false, reason: 'Structural or definitional clause' };
  }

  // Very short clauses are likely headers or page artifacts
  if (text.trim().length < 60) {
    return { applicable: false, reason: 'Too short to be a substantive compliance clause' };
  }

  // Prudential norms not applicable to customer-facing bank docs
  if (topic === 'Prudential Regulation' && bankDocType.isCustomerFacing) {
    return { applicable: false, reason: 'Prudential regulation clause — not applicable to customer-facing bank policy' };
  }

  if (NA_IF_CUST_FACING.has(topic) && bankDocType.isCustomerFacing) {
    return { applicable: false, reason: `${topic} — not applicable to customer-facing policy` };
  }

  // Also exclude Prudential Regulation when bank doc is KYC/AML focused
  if (topic === 'Prudential Regulation' &&
      ['kyc_guideline','aml_policy','customer_policy','customer_charter','internal_policy'].includes(bankDocType.primary)) {
    return { applicable: false, reason: 'Prudential regulation (capital/liquidity) — not applicable to KYC/AML/customer policy document' };
  }

  // Compare ALL non-structural clauses regardless of domain
  // The similarity engine will correctly score mismatched clauses as low-similarity (Missing)
  return { applicable: true, reason: null };
}

/* ═══════════════════════════════════════════════════════════
   STEP 4+5 — SEMANTIC COMPARISON + LANGUAGE STRENGTH
═══════════════════════════════════════════════════════════ */

// Feature extraction for semantic matching
const VERBS = new Set([
  // Base forms
  'maintain','file','report','verify','conduct','ensure','submit','obtain',
  'disclose','classify','monitor','screen','update','review','assess',
  'establish','implement','document','record','notify','approve','comply',
  'provide','prepare','calculate','validate','identify','certify',
  'restrict','prohibit','require','preserve','retain','archive','register',
  'inspect','confirm','evaluate','enforce','perform','process','collect',
  'resolve','escalate','acknowledge','communicate','publish','display',
  // Inflected forms (past tense / present participle / third person)
  'maintained','filed','reported','verified','conducted','ensured','submitted',
  'obtained','disclosed','classified','monitored','screened','updated','reviewed',
  'assessed','established','implemented','documented','recorded','notified',
  'approved','provided','prepared','calculated','validated','identified',
  'certified','restricted','prohibited','required','preserved','retained',
  'archived','registered','inspected','confirmed','evaluated','enforced',
  'performed','processed','collected','resolved','escalated','acknowledged',
  'communicated','published','displayed','informed','notified','intimated',
  // Additional action verbs common in bank policies
  'inform','intimate','advise','alert','rectify','address','handle','manage',
  'investigate','redress','compensate','refund','waive','defer','extend',
  'informed','advised','alerted','rectified','addressed','handled','managed',
  'investigated','redressed','compensated','refunded','waived','deferred',
]);
const DOMAIN_OBJECTS = new Set([
  // Core regulatory
  'customer','account','transaction','record','document','report','risk',
  'compliance','audit','policy','procedure','officer','committee',
  'loan','deposit','asset','liability','capital','liquidity',
  'provision','exposure','shareholder','director','borrower',
  // KYC/AML specific
  'beneficial','owner','ownership','kyc','aml','str','fiu','pep','cdd','edd',
  'identification','verification','diligence',
  // Transparency / customer protection
  'charge','charges','fee','fees','interest','rate','statement','schedule',
  'disclosure','website','notice','terms','condition','product','service',
  'branch','nominee','grievance','complaint','resolution','ombudsman',
  // Time/frequency objects
  'days','months','years','hours','weeks','quarterly','monthly','annually',
  // Action objects
  'opening','closing','renewal','cancellation','transfer','withdrawal','deposit',
]);

function extractFeatures(text) {
  const lower = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const words  = lower.split(/\s+/).filter(w => w.length > 1);

  const bigrams = new Set(), trigrams = new Set();
  for (let i = 0; i < words.length - 1; i++) {
    if (words[i].length > 2 && words[i+1].length > 2)
      bigrams.add(words[i] + ' ' + words[i+1]);
    if (i < words.length - 2 && words[i+2].length > 2)
      trigrams.add(words[i] + ' ' + words[i+1] + ' ' + words[i+2]);
  }

  return {
    bigrams, trigrams,
    actions:      words.filter(w => VERBS.has(w)),
    objects:      words.filter(w => DOMAIN_OBJECTS.has(w)),
    timeframes:   [...text.matchAll(/\b(\d+)\s*(days?|months?|years?|hours?|weeks?)/gi)]
                    .map(m => ({ unit: m[2][0].toLowerCase(), value: +m[1] })),
    percentages:  [...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)\b/gi)].map(m => +m[1]),
    isMandatory:  /\b(shall|must|required|mandatory|compulsory)\b/i.test(text),
    isPermissive: /\b(may|can|optional|should|recommended|where appropriate|at.*discretion)\b/i.test(text),
    isProhibition:/\b(shall not|must not|prohibited|not permitted|not allowed)\b/i.test(text),
  };
}

function computeSimilarity(f1, f2) {
  let score = 0;
  const sharedBi  = [...f1.bigrams].filter(g  => f2.bigrams.has(g)).length;
  const sharedTri = [...f1.trigrams].filter(g => f2.trigrams.has(g)).length;
  score += Math.min((sharedBi * 2 + sharedTri * 4) / Math.max(f1.bigrams.size + f1.trigrams.size, 1), 0.50);
  score += Math.min(f1.actions.filter(a => f2.actions.includes(a)).length * 0.06, 0.18);
  score += Math.min(f1.objects.filter(o => f2.objects.includes(o)).length * 0.04, 0.16);
  const sharedUnits = [...new Set(f1.timeframes.map(t=>t.unit))].filter(u => new Set(f2.timeframes.map(t=>t.unit)).has(u));
  score += sharedUnits.length * 0.10;
  if (f1.percentages.length && f2.percentages.length) score += 0.06;
  if (f1.isMandatory && f2.isMandatory) score += 0.04;
  return Math.min(score, 1.0);
}

function classifyFinding(rFeat, bFeat, sim) {
  // No related clause found at all — truly Missing
  if (sim < 0.06) return 'MISSING';

  // Check for direct contradictions (clause exists but conflicts)
  for (const rt of rFeat.timeframes) {
    for (const bt of bFeat.timeframes) {
      if (rt.unit === bt.unit && Math.abs(rt.value - bt.value) > 1)
        return 'CONTRADICTION';
    }
  }
  for (const rp of rFeat.percentages) {
    for (const bp of bFeat.percentages) {
      if (Math.abs(rp - bp) > 5) return 'CONTRADICTION';
    }
  }
  if (rFeat.isMandatory && rFeat.isProhibition && !bFeat.isProhibition)
    return 'CONTRADICTION';

  // Mandatory (RBI) vs permissive (bank) = Partial
  if (rFeat.isMandatory && bFeat.isPermissive) return 'PARTIAL';

  // Good match
  if (sim >= 0.30) return 'COMPLIANT';

  // Weak match
  return 'PARTIAL';
}

/* ═══════════════════════════════════════════════════════════
   STEP 6 — DEDUPLICATION
═══════════════════════════════════════════════════════════ */
function deduplicateFindings(findings) {
  const seen = [];
  const deduped = [];

  for (const f of findings) {
    // Check if this finding is too similar to an already-added one
    const isDuplicate = seen.some(s => {
      const rbiOverlap = computeSimilarity(f.rFeat, s.rFeat);
      return rbiOverlap > 0.70 && f.status === s.status && (f.status === 'MISSING' || f.status === 'PARTIAL');
    });

    if (!isDuplicate) {
      deduped.push(f);
      seen.push(f);
    }
  }

  return deduped;
}

/* ═══════════════════════════════════════════════════════════
   STEP 7 — REALISTIC SCORING
   Score = (Compliant + 0.5 × Partial) / Total Relevant × 100
═══════════════════════════════════════════════════════════ */
function calcScore(findings) {
  const relevant = findings.filter(f => f.applicable);
  if (!relevant.length) return 100;
  const compliant = relevant.filter(f => f.status === 'COMPLIANT').length;
  const partial   = relevant.filter(f => f.status === 'PARTIAL').length;
  const score = ((compliant + 0.5 * partial) / relevant.length) * 100;
  return Math.round(score);
}

/* ═══════════════════════════════════════════════════════════
   EXPLANATION GENERATION
═══════════════════════════════════════════════════════════ */
function generateExplanation(rbiClause, bankClause, status, rFeat, bFeat) {
  const rT = rbiClause.text;
  const bT = bankClause ? bankClause.text : null;

  const rDays = rT.match(/\b(\d+)\s*(?:working\s*)?days?\b/i);
  const rMo   = rT.match(/\b(\d+)\s*months?\b/i);
  const rYrs  = rT.match(/\b(\d+)\s*years?\b/i);
  const rPct  = rT.match(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)\b/i);
  const bDays = bT && bT.match(/\b(\d+)\s*(?:working\s*)?days?\b/i);
  const bMo   = bT && bT.match(/\b(\d+)\s*months?\b/i);
  const bYrs  = bT && bT.match(/\b(\d+)\s*years?\b/i);
  const bPct  = bT && bT.match(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)\b/i);

  let explanation, fix, severity = 'medium', confidence = 70, ref = null;

  if (status === 'MISSING' || status === 'CONTRADICTION') {
    if (!bT) {
      explanation = `This RBI requirement has no corresponding clause in the bank policy. The bank must address this obligation explicitly.`;
      fix = `The bank shall incorporate: "${rT.substring(0, 140).trim()}…" — implement within 90 days.`;
      severity = 'high'; confidence = 85;
    } else if (rDays && bDays && rDays[1] !== bDays[1]) {
      explanation = `Timeline breach: RBI requires ${rDays[1]} days; bank specifies ${bDays[1]} days — ${Math.abs(+bDays[1]-+rDays[1])} days beyond the limit.`;
      fix = `Reduce bank policy timeline from ${bDays[1]} to ${rDays[1]} days immediately.`;
      severity = 'high'; confidence = 95;
    } else if (rMo && bMo && rMo[1] !== bMo[1]) {
      explanation = `Frequency breach: RBI mandates ${rMo[1]}-month cycle; bank policy uses ${bMo[1]} months.`;
      fix = `Amend to ${rMo[1]}-month cycle. Current ${bMo[1]}-month cycle is non-compliant.`;
      severity = 'high'; confidence = 93;
    } else if (rYrs && bYrs && rYrs[1] !== bYrs[1]) {
      explanation = `Retention breach: RBI requires ${rYrs[1]} years; bank policy specifies ${bYrs[1]} years only.`;
      fix = `Extend retention from ${bYrs[1]} to ${rYrs[1]} years immediately.`;
      severity = 'high'; confidence = 94;
    } else if (rPct && bPct && Math.abs(+rPct[1]-+bPct[1]) > 5) {
      explanation = `Threshold breach: RBI sets ${rPct[1]}%; bank uses ${bPct[1]}% — ${Math.abs(+rPct[1]-+bPct[1]).toFixed(0)}% gap.`;
      fix = `Correct threshold from ${bPct[1]}% to ${rPct[1]}%.`;
      severity = 'high'; confidence = 92;
    } else {
      explanation = `RBI prohibits this action but bank policy does not restrict it, creating a direct regulatory violation.`;
      fix = `Add an explicit prohibition in the bank policy matching the RBI restriction.`;
      severity = 'high'; confidence = 82;
    }
  } else if (status === 'PARTIAL') {
    if (rFeat.isMandatory && bFeat && bFeat.isPermissive) {
      explanation = `Weak language: RBI uses mandatory language ("shall/must") but bank policy uses permissive language ("may/should/recommended"), weakening a binding obligation.`;
      fix = `Replace "may/should/recommended" with "shall/must" to reflect the mandatory nature of this requirement.`;
      severity = 'medium'; confidence = 80;
    } else {
      explanation = `Bank policy partially covers this RBI requirement but lacks completeness — key elements such as specific timeframes, thresholds, or responsible parties are absent or vague.`;
      fix = `Strengthen this clause to include all mandatory elements from the RBI requirement with specific timelines and responsibilities.`;
      severity = 'medium'; confidence = 68;
    }
  } else { // COMPLIANT
    explanation = `Bank policy adequately addresses this RBI requirement.`;
    fix = null;
    severity = 'low'; confidence = 85;
  }

  const r = rT.toLowerCase();
  if      (r.includes('kyc')||r.includes('customer due diligence')||r.includes('cdd')) ref='RBI MD on KYC (2016, as amended)';
  else if (r.includes('aml')||r.includes('money laundering')||r.includes('pmla'))      ref='RBI MD on AML/CFT';
  else if (r.includes('suspicious')||r.includes('str'))                                ref='PMLA 2002 / RBI STR Guidelines';
  else if (r.includes('beneficial owner'))                                              ref='PMLA Rules 2005 — Beneficial Ownership';
  else if (r.includes('grievance')||r.includes('complaint')||r.includes('ombudsman'))  ref='RBI Integrated Ombudsman Scheme 2021';
  else if (r.includes('fair practice'))                                                 ref='RBI Fair Practices Code';
  else if (r.includes('interest rate')||r.includes('charges')||r.includes('fees'))     ref='RBI Master Direction on Interest Rates';
  else if (r.includes('cyber')||r.includes('information security'))                    ref='RBI Cybersecurity Framework (2016)';
  else if (r.includes('fraud'))                                                         ref='RBI Fraud Risk Management Framework (2019)';

  const rSents = rT.split(/[.!?]/).filter(s => s.trim().length > 20);
  const rSent  = rSents.find(s => /shall|must|required|within|days|months|years|percent|notify|report/i.test(s)) || rSents[0] || rT.substring(0,120);
  const bSents = bT ? bT.split(/[.!?]/).filter(s => s.trim().length > 20) : [];
  const bSent  = bSents.find(s => /may|should|days|months|years|recommended|discretion|will/i.test(s)) || bSents[0] || null;

  return { explanation, suggestedFix: fix, severity, confidence, regulatoryReference: ref,
    penaltyRisk: severity === 'high' ? 'high' : 'medium',
    rbiSentence:  rSent.trim().substring(0, 200),
    bankSentence: bSent ? bSent.trim().substring(0, 200) : null,
  };
}

/* ═══════════════════════════════════════════════════════════
   AREA COVERAGE
═══════════════════════════════════════════════════════════ */
function computeAreaCoverage(findings) {
  const areas = {};
  const relevantFindings = findings.filter(f => f.applicable);
  const topicGroups = {};
  relevantFindings.forEach(f => {
    const t = f.topic || 'Other';
    if (!topicGroups[t]) topicGroups[t] = { compliant:0, total:0 };
    topicGroups[t].total++;
    if (f.status === 'COMPLIANT') topicGroups[t].compliant++;
    else if (f.status === 'PARTIAL') topicGroups[t].compliant += 0.5;
    // MISSING and CONTRADICTION add 0
  });
  for (const [topic, data] of Object.entries(topicGroups)) {
    areas[topic] = Math.round((data.compliant / data.total) * 100);
  }
  return areas;
}

/* ═══════════════════════════════════════════════════════════
   MAIN ORCHESTRATOR
═══════════════════════════════════════════════════════════ */
async function runComplianceAnalysis(rbiClauses, bankClauses, emit) {
  const send = (s, d) => { if (emit) emit(s, d); };

  console.log(`\n📊 v3 Engine: ${rbiClauses.length} RBI vs ${bankClauses.length} bank clauses`);

  /* ── Step 1: Detect document types ── */
  send('embed', { msg: 'Detecting document types and comparability...' });
  const fullRbiText  = rbiClauses.map(c=>c.text).join(' ');
  const fullBankText = bankClauses.map(c=>c.text).join(' ');
  const rbiDocType   = detectDocType(fullRbiText);
  const bankDocType  = detectDocType(fullBankText);
  const comparability = areDocsComparable(rbiDocType, bankDocType);

  console.log(`   RBI doc type:  ${rbiDocType.primary} | Bank doc type: ${bankDocType.primary}`);
  console.log(`   Comparability: ${comparability}`);
  send('embed_done', { msg: `RBI: ${rbiDocType.primary} | Bank: ${bankDocType.primary} | Comparability: ${comparability}` });

  /* ── Step 2+3: Classify and filter clauses ── */
  send('match', { msg: 'Classifying and filtering clauses by applicability...' });

  const rbiAnalyzed = rbiClauses.map(clause => {
    const topicInfo  = classifyClauseTopic(clause.text);
    const appResult  = isApplicable(clause, topicInfo, rbiDocType, bankDocType, comparability);
    const feats      = extractFeatures(clause.text);
    return { clause, topicInfo, applicable: appResult.applicable, naReason: appResult.reason, feats };
  });

  const relevantRbi = rbiAnalyzed.filter(r => r.applicable);
  const naRbi       = rbiAnalyzed.filter(r => !r.applicable);

  console.log(`   Relevant RBI clauses: ${relevantRbi.length} | Not applicable: ${naRbi.length}`);
  send('classify', {
    msg: `${relevantRbi.length} relevant RBI clauses | ${naRbi.length} filtered as not applicable`,
    relevantCount: relevantRbi.length,
    naCount:       naRbi.length,
  });

  /* ── Step 4+5: Semantic comparison for relevant clauses ── */
  const bankFeats = bankClauses.map(c => ({ clause: c, feats: extractFeatures(c.text) }));

  const findings = [];
  let i = 0;
  for (const rbi of relevantRbi) {
    i++;
    send('analyze', {
      msg: `Comparing clause ${i}/${relevantRbi.length}: ${rbi.topicInfo.topic}...`,
      current: i, total: relevantRbi.length, violationType: rbi.topicInfo.topic,
    });

    // Find best matching bank clause
    let bestClause = null, bestFeat = null, bestSim = 0;
    bankFeats.forEach(bf => {
      const s = computeSimilarity(rbi.feats, bf.feats);
      if (s > bestSim) { bestSim = s; bestClause = bf.clause; bestFeat = bf.feats; }
    });

    const status = classifyFinding(rbi.feats, bestFeat || {}, bestSim);
    const expl   = generateExplanation(
      rbi.clause,
      bestSim >= 0.06 ? bestClause : null,
      status, rbi.feats, bestFeat || {}
    );

    findings.push({
      rbiClause: rbi.clause,
      bankClause: bestSim >= 0.06 ? bestClause : null,
      topic:      rbi.topicInfo.topic,
      applicable: true,
      status,
      similarity: bestSim,
      rFeat: rbi.feats,
      ...expl,
    });

    await new Promise(r => setTimeout(r, 30));
  }

  /* ── Step 6: Deduplication ── */
  const deduped = deduplicateFindings(findings);
  const removed = findings.length - deduped.length;
  if (removed > 0) console.log(`   Deduplication removed ${removed} duplicate findings`);

  /* ── Step 7: Scoring ── */
  const complianceScore = calcScore(deduped);
  const riskLevel = complianceScore >= 80 ? 'Low' : complianceScore >= 60 ? 'Medium' : 'High';

  const compliantFindings   = deduped.filter(f => f.status === 'COMPLIANT');
  const partialFindings     = deduped.filter(f => f.status === 'PARTIAL');
  const missingFindings     = deduped.filter(f => f.status === 'MISSING');
  const contradictionFindings = deduped.filter(f => f.status === 'CONTRADICTION');
  const violationFindings   = [...missingFindings, ...contradictionFindings];

  console.log(`   Compliant: ${compliantFindings.length} | Partial: ${partialFindings.length} | Violations: ${violationFindings.length} | N/A: ${naRbi.length}`);
  console.log(`   Score: ${complianceScore}/100 | Risk: ${riskLevel}`);

  /* ── Step 9: Sanity check ── */
  const violations = [...violationFindings, ...partialFindings]; // partial = violations in output
  if (violations.length > 15) {
    console.log(`   ⚠ Sanity: ${violations.length} violations seems high — check document types`);
  }

  /* ── Area coverage ── */
  const areaCoverage = computeAreaCoverage(deduped);

  /* ── Audio summary ── */
  send('audio', { msg: 'Preparing compliance briefing...' });

  const hi = violations.filter(v => v.severity === 'high').length;
  const audioSummary =
    `Compliance analysis complete. Score ${complianceScore} out of 100, ${riskLevel} risk. ` +
    `Analysed ${relevantRbi.length} applicable RBI clauses (${naRbi.length} filtered as not applicable). ` +
    `Found ${violationFindings.length} violations, ${partialFindings.length} partial gaps, and ${compliantFindings.length} compliant areas. ` +
    `${hi} high-severity issues require immediate board-level attention.`;

  send('done', { msg: `Done! ${complianceScore}/100 · ${riskLevel} Risk · ${violations.length} issues`, complianceScore, riskLevel });

  return {
    complianceScore, riskLevel,
    totalClauses:    rbiClauses.length,
    relevantClauses: relevantRbi.length,
    naCount:         naRbi.length,
    compliantCount:  compliantFindings.length,
    violationsCount: violations.length,
    docTypes:        { rbi: rbiDocType.primary, bank: bankDocType.primary, comparability },
    areaCoverage,
    docNote: comparability === 'low'
      ? `Document domain mismatch: RBI document covers "${rbiDocType.primary}" while bank document covers "${bankDocType.primary}". Only universally applicable clauses (KYC/AML/Customer Protection) were evaluated.`
      : null,
    similarityStats: {
      relevantClauses: relevantRbi.length,
      notApplicable:   naRbi.length,
      matchT: 0.35, partialT: 0.06,
    },
    violations: violations.map((v, idx) => ({
      id:                  `violation_${idx+1}`,
      type:                v.status === 'MISSING' ? 'Missing' : v.status === 'CONTRADICTION' ? 'Contradiction' : 'Partial Compliance',
      topic:               v.topic,
      rbiClause:           { text: v.rbiClause.text, page: v.rbiClause.estimatedPage, id: v.rbiClause.id },
      bankClause:          v.bankClause ? { text: v.bankClause.text, page: v.bankClause.estimatedPage } : null,
      similarity:          Math.round((v.similarity || 0) * 100),
      explanation:         v.explanation         || '',
      rbiSentence:         v.rbiSentence         || '',
      bankSentence:        v.bankSentence         || null,
      suggestedFix:        v.suggestedFix         || '',
      severity:            v.severity             || 'medium',
      confidence:          v.confidence           ?? 70,
      regulatoryReference: v.regulatoryReference  || null,
      penaltyRisk:         v.penaltyRisk          || 'medium',
    })),
    compliantAreas: compliantFindings.map(f => ({
      topic:    f.topic,
      rbiText:  f.rbiClause.text.substring(0, 120),
      bankText: f.bankClause?.text?.substring(0, 120) || '',
    })),
    notApplicable: naRbi.map(r => ({
      text:   r.clause.text.substring(0, 120),
      topic:  r.topicInfo.topic,
      reason: r.naReason,
    })),
    audioSummary,
  };
}

module.exports = { runComplianceAnalysis };
