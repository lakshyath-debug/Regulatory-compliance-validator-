const pdfParse = require('pdf-parse');
const fs       = require('fs');

async function extractTextFromPDF(filePath) {
  try {
    const buf  = fs.readFileSync(filePath);
    const data = await pdfParse(buf);
    return { text: data.text, pages: data.numpages };
  } catch (err) {
    throw new Error(`PDF extraction failed: ${err.message}`);
  }
}

function splitIntoClauses(text) {
  const cleaned = text
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .replace(/\t/g, ' ').replace(/[ ]{3,}/g, '  ')
    .replace(/\n{4,}/g, '\n\n\n').trim();

  // Primary: RBI-style numbered headings
  const RBI_BOUNDARY = new RegExp(
    '(?=\\n\\s*(?:' +
      '\\d{1,2}\\.(?:\\d{1,2}\\.?)*\\s+[A-Z]' +
      '|Para(?:graph)?\\s+\\d' +
      '|Section\\s+(?:\\d|[IVX])' +
      '|Clause\\s+\\d|Article\\s+\\d' +
      '|[IVXLCDM]{1,5}\\.\\s+[A-Z]' +
    '))', 'g'
  );

  let chunks = cleaned.split(RBI_BOUNDARY).map(s => s.trim()).filter(Boolean);
  if (chunks.length < 4) chunks = cleaned.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);

  const SUB = /\n(?=\s*\([a-z]{1,3}\)\s)/g;
  const all  = [];

  for (const chunk of chunks) {
    if (chunk.length > 700) {
      const subs = chunk.split(SUB).map(s => s.trim()).filter(Boolean);
      if (subs.length > 1) { all.push(...subs); continue; }
    }
    all.push(chunk);
  }

  const final = [];
  for (const chunk of all) {
    if (chunk.length > 550) {
      const sentences = splitSentences(chunk);
      let grp = [];
      for (const s of sentences) {
        grp.push(s);
        if (grp.join(' ').length >= 240 || grp.length >= 5) {
          const t = grp.join(' ').trim();
          if (t.length > 50) final.push(t);
          grp = [];
        }
      }
      const t = grp.join(' ').trim();
      if (t.length > 50) final.push(t);
    } else {
      final.push(chunk);
    }
  }

  const totalChars = cleaned.length;
  let cursor = 0;
  return final
    .filter(t => t.length > 40)
    .map((text, idx) => {
      const pos = cleaned.indexOf(text.substring(0, 50), cursor);
      if (pos !== -1) cursor = pos;
      return {
        id:           `clause_${idx + 1}`,
        text,
        index:        idx,
        estimatedPage: Math.max(1, Math.ceil((cursor / totalChars) * 20)),
        isNumbered:   /^\d[\d.]*\s|^Para|^Section|^Clause/i.test(text),
      };
    });
}

function splitSentences(text) {
  return text
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|vs|etc|para|dept|govt|rbi|sec|no)\./gi, '$1__DOT__')
    .replace(/([.!?])\s+(?=[A-Z])/g, '$1|||')
    .split('|||')
    .map(s => s.replace(/__DOT__/g, '.').trim())
    .filter(s => s.length > 20);
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na  += a[i] * a[i];
    nb  += b[i] * b[i];
  }
  return (na && nb) ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

module.exports = { extractTextFromPDF, splitIntoClauses, cosineSimilarity };
