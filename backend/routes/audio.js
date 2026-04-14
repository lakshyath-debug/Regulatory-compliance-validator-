const express = require('express');
const router  = express.Router();

router.post('/generate', async (req, res) => {
  const { text, voice = 'alloy' } = req.body;
  if (!text) return res.status(400).json({ error: 'Text is required' });

  // Try OpenAI TTS if key is configured
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey && apiKey.startsWith('sk-')) {
    try {
      const OpenAI = require('openai');
      const openai = new OpenAI({ apiKey });
      const mp3 = await openai.audio.speech.create({
        model: 'tts-1', voice,
        input: text.substring(0, 1000)
      });
      const buf = Buffer.from(await mp3.arrayBuffer());
      res.setHeader('Content-Type', 'audio/mpeg');
      return res.send(buf);
    } catch (e) {
      console.error('TTS failed:', e.message);
      // Fall through to text response
    }
  }

  // Fallback: return the text so browser SpeechSynthesis can read it
  res.json({ fallback: true, text: text.substring(0, 800) });
});

module.exports = router;
