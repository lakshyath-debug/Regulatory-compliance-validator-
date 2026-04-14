const express = require('express');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const { extractTextFromPDF, splitIntoClauses } = require('../utils/pdfUtils');
const router  = express.Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_r,_f,cb) => cb(null, path.join(__dirname,'..','uploads')),
    filename:    (_r,f,cb)  => cb(null, Date.now()+'-'+f.originalname),
  }),
  limits: { fileSize: 20*1024*1024 },
});

// POST /api/debug — upload 2 PDFs, get raw similarity scores back
router.post('/', upload.fields([{name:'rbiDoc',maxCount:1},{name:'bankDoc',maxCount:1}]), async (req,res) => {
  const rbiFile  = req.files?.rbiDoc?.[0];
  const bankFile = req.files?.bankDoc?.[0];
  if (!rbiFile || !bankFile) return res.status(400).json({error:'need both files'});

  try {
    const [rbiData, bankData] = await Promise.all([
      extractTextFromPDF(rbiFile.path),
      extractTextFromPDF(bankFile.path),
    ]);
    const rbiClauses  = splitIntoClauses(rbiData.text).slice(0,10);
    const bankClauses = splitIntoClauses(bankData.text).slice(0,10);

    // Import feature extraction inline
    const REGULATORY_VERBS = new Set(['maintain','file','report','verify','conduct','ensure','submit','obtain','disclose','classify','monitor','screen','update','review','assess','establish','implement','document','record','notify','approve','comply','provide','prepare','calculate','measure','validate','identify','certify','restrict','prohibit','require']);
    const REGULATORY_OBJECTS = new Set(['customer','account','transaction','record','document','report','risk','compliance','audit','policy','procedure','officer','committee','board','capital','liquidity','exposure','provision','loan','advance','deposit','asset','liability','reserve','threshold','limit','ratio','rate','percentage','period','frequency','deadline','requirement','obligation']);

    function extractFeatures(text) {
      const lower = text.toLowerCase().replace(/[^a-z0-9\s]/g,' ');
      const words = lower.split(/\s+/).filter(w=>w.length>2);
      const bigrams=new Set(), trigrams=new Set();
      for(let i=0;i<words.length-1;i++){bigrams.add(words[i]+' '+words[i+1]);if(i<words.length-2)trigrams.add(words[i]+' '+words[i+1]+' '+words[i+2]);}
      return {
        bigrams, trigrams,
        actions: words.filter(w=>REGULATORY_VERBS.has(w)),
        objects: words.filter(w=>REGULATORY_OBJECTS.has(w)),
        timeframes:[...text.matchAll(/\b(\d+)\s*(days?|months?|years?|hours?)/gi)].map(m=>({unit:m[2][0].toLowerCase(),value:+m[1]})),
        percentages:[...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)\b/gi)].map(m=>+m[1]),
        isObligation:/\b(shall|must|required|mandatory)\b/i.test(text),
        isPermissive:/\b(may|can|optional|should|recommended)\b/i.test(text),
      };
    }

    function computeSim(f1,f2){
      let s=0;
      const sharedBi=[...f1.bigrams].filter(g=>f2.bigrams.has(g)).length;
      const sharedTri=[...f1.trigrams].filter(g=>f2.trigrams.has(g)).length;
      s+=Math.min((sharedBi*1.5+sharedTri*3)/Math.max(f1.bigrams.size+f1.trigrams.size,1)*2.5,0.45);
      s+=Math.min(f1.actions.filter(a=>f2.actions.includes(a)).length*0.07,0.21);
      s+=Math.min(f1.objects.filter(o=>f2.objects.includes(o)).length*0.05,0.20);
      const ru=new Set(f1.timeframes.map(t=>t.unit)),bu=new Set(f2.timeframes.map(t=>t.unit));
      s+=[...ru].filter(u=>bu.has(u)).length*0.08;
      if(f1.percentages.length&&f2.percentages.length)s+=0.05;
      if(f1.isObligation&&f2.isObligation)s+=0.04;
      return Math.min(s,1.0);
    }

    const rbiFeats  = rbiClauses.map(c=>extractFeatures(c.text));
    const bankFeats = bankClauses.map(c=>extractFeatures(c.text));

    // Compute all pairwise similarities
    const matrix = rbiClauses.map((rc,ri)=>{
      const row = bankClauses.map((bc,bi)=>parseFloat(computeSim(rbiFeats[ri],bankFeats[bi]).toFixed(3)));
      const best = Math.max(...row);
      return { rbiText: rc.text.substring(0,80), bestScore: best, allScores: row };
    });

    const allBestScores = matrix.map(m=>m.bestScore);
    const avg = allBestScores.reduce((a,b)=>a+b,0)/allBestScores.length;

    res.json({
      rbiClauses:  rbiClauses.length,
      bankClauses: bankClauses.length,
      avgBestScore: parseFloat(avg.toFixed(3)),
      maxBestScore: parseFloat(Math.max(...allBestScores).toFixed(3)),
      minBestScore: parseFloat(Math.min(...allBestScores).toFixed(3)),
      currentThresholds: { match: 0.35, partial: 0.12 },
      matrix: matrix.slice(0,5), // first 5 RBI clauses
      recommendation: avg < 0.15 ? 'Very different docs — most will be Missing' :
                      avg < 0.30 ? 'Different domains — expect mostly Missing/Partial' :
                      'Similar domain — expect mixed results',
    });
  } catch(e) {
    res.status(500).json({error: e.message});
  } finally {
    if(rbiFile?.path)  fs.unlink(rbiFile.path, ()=>{});
    if(bankFile?.path) fs.unlink(bankFile.path,()=>{});
  }
});

module.exports = router;
