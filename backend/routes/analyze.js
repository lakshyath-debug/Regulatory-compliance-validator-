const express = require('express');
const multer  = require('multer');
const path    = require('path');
const { v4: uuidv4 } = require('uuid');
const fs      = require('fs');

const { extractTextFromPDF, splitIntoClauses } = require('../utils/pdfUtils');
const { runComplianceAnalysis }                = require('../services/aiService');
const { saveAnalysis, getAnalysis }            = require('../utils/db');

const router = express.Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename:    (_req, file, cb)  => cb(null, `${Date.now()}-${uuidv4()}.pdf`),
});

// FIX: validate by extension AND allow common PDF MIME variants
const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedMimes = ['application/pdf','application/octet-stream','application/x-pdf','binary/octet-stream'];
    const mimeOk = allowedMimes.includes(file.mimetype) || file.mimetype.includes('pdf');
    if (ext !== '.pdf' || !mimeOk && file.mimetype !== '') {
      // Allow if extension is .pdf even if mime is unknown (Windows quirk)
      if (ext !== '.pdf') return cb(new Error('Only PDF files are allowed (.pdf extension required)'), false);
    }
    cb(null, true);
  },
  limits: { fileSize: 20 * 1024 * 1024 },
});

const jobs = {};

// FIX 2: clean up stale jobs older than 30 min to prevent memory leak
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  Object.keys(jobs).forEach(id => {
    if (jobs[id].createdAt < cutoff) delete jobs[id];
  });
}, 5 * 60 * 1000);

router.post('/', upload.fields([{ name:'rbiDoc', maxCount:1 }, { name:'bankDoc', maxCount:1 }]), (req, res) => {
  const rbiFile  = req.files?.rbiDoc?.[0];
  const bankFile = req.files?.bankDoc?.[0];
  if (!rbiFile || !bankFile)
    return res.status(400).json({ error: 'Both RBI and Bank documents are required' });

  const jobId = uuidv4();
  jobs[jobId] = { status:'running', events:[], listeners:[], result:null, error:null, createdAt: Date.now() };
  res.json({ jobId });

  runJob(jobId, rbiFile, bankFile).catch(err => {
    pushEvent(jobId, 'error', { msg: err.message });
    if (jobs[jobId]) { jobs[jobId].status = 'error'; jobs[jobId].error = err.message; }
  });
});

router.get('/progress/:jobId', (req, res) => {
  const job = jobs[req.params.jobId];
  res.setHeader('Content-Type',      'text/event-stream');
  res.setHeader('Cache-Control',     'no-cache');
  res.setHeader('Connection',        'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  if (!job) {
    res.write(`data: ${JSON.stringify({ step:'error', msg:'Job not found or expired' })}\n\n`);
    return res.end();
  }

  job.events.forEach(e => res.write(`data: ${JSON.stringify(e)}\n\n`));

  if (job.status === 'done') {
    res.write(`data: ${JSON.stringify({ step:'result', result:job.result })}\n\n`);
    return res.end();
  }
  if (job.status === 'error') {
    res.write(`data: ${JSON.stringify({ step:'error', msg:job.error })}\n\n`);
    return res.end();
  }

  const listener = evt => {
    try {
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
      if (evt.step === 'result' || evt.step === 'error') res.end();
    } catch (_) {}
  };
  job.listeners.push(listener);

  const hb = setInterval(() => { try { res.write(': heartbeat\n\n'); } catch(_) { clearInterval(hb); } }, 15000);
  req.on('close', () => {
    clearInterval(hb);
    if (job.listeners) job.listeners = job.listeners.filter(l => l !== listener);
  });
});

router.get('/:id', (req, res) => {
  const r = getAnalysis(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  res.json(r);
});

function pushEvent(jobId, step, data) {
  const evt = { step, ...data };
  const job = jobs[jobId];
  if (!job) return;
  job.events.push(evt);
  job.listeners.forEach(l => { try { l(evt); } catch(_) {} });
}

async function runJob(jobId, rbiFile, bankFile) {
  const emit = (step, data) => pushEvent(jobId, step, data);
  const cleanup = () => {
    fs.unlink(rbiFile.path,  () => {});
    fs.unlink(bankFile.path, () => {});
  };

  try {
    emit('extract', { msg: 'Extracting text from PDFs...' });
    const [rbiData, bankData] = await Promise.all([
      extractTextFromPDF(rbiFile.path),
      extractTextFromPDF(bankFile.path),
    ]);

    if (!rbiData.text  || rbiData.text.trim().length  < 100) throw new Error('Could not extract text from RBI document. Use a text-based PDF (not scanned).');
    if (!bankData.text || bankData.text.trim().length < 100) throw new Error('Could not extract text from Bank document. Use a text-based PDF (not scanned).');

    emit('extract_done', { msg: `Extracted: ${rbiData.pages} RBI pages + ${bankData.pages} bank pages` });

    emit('chunk', { msg: 'Splitting into regulatory clauses...' });
    const rbiClauses  = splitIntoClauses(rbiData.text);
    const bankClauses = splitIntoClauses(bankData.text);

    if (!rbiClauses.length || !bankClauses.length)
      throw new Error('Could not split document into clauses. Check document content.');

    emit('chunk_done', { msg: `${rbiClauses.length} RBI clauses + ${bankClauses.length} bank clauses` });

    const result = await runComplianceAnalysis(
      rbiClauses.slice(0, 30),
      bankClauses.slice(0, 50),
      emit,
    );

    const final = {
      id: jobId,
      rbiFilename:  rbiFile.originalname,
      bankFilename: bankFile.originalname,
      rbiPages:     rbiData.pages,
      bankPages:    bankData.pages,
      analyzedAt:   new Date().toISOString(),
      ...result,
    };

    saveAnalysis(jobId, final);
    jobs[jobId].status = 'done';
    jobs[jobId].result = final;
    emit('result', { result: final });
    cleanup();
    setTimeout(() => { delete jobs[jobId]; }, 10 * 60 * 1000);

  } catch (err) {
    if (jobs[jobId]) { jobs[jobId].status = 'error'; jobs[jobId].error = err.message; }
    emit('error', { msg: err.message });
    cleanup();
  }
}

module.exports = router;
