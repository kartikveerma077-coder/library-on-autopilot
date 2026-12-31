'use strict';
const crypto = require('node:crypto');

// 19 supported languages. `speech` is the BCP-47 tag used for browser
// speech recognition / speech synthesis.
const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', speech: 'en-US' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', speech: 'hi-IN' },
  { code: 'es', name: 'Spanish', native: 'Español', speech: 'es-ES' },
  { code: 'fr', name: 'French', native: 'Français', speech: 'fr-FR' },
  { code: 'de', name: 'German', native: 'Deutsch', speech: 'de-DE' },
  { code: 'zh', name: 'Chinese', native: '中文', speech: 'zh-CN' },
  { code: 'ja', name: 'Japanese', native: '日本語', speech: 'ja-JP' },
  { code: 'ko', name: 'Korean', native: '한국어', speech: 'ko-KR' },
  { code: 'ar', name: 'Arabic', native: 'العربية', speech: 'ar-SA' },
  { code: 'ru', name: 'Russian', native: 'Русский', speech: 'ru-RU' },
  { code: 'pt', name: 'Portuguese', native: 'Português', speech: 'pt-PT' },
  { code: 'it', name: 'Italian', native: 'Italiano', speech: 'it-IT' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা', speech: 'bn-IN' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', speech: 'pa-IN' },
  { code: 'ur', name: 'Urdu', native: 'اردو', speech: 'ur-PK' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்', speech: 'ta-IN' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు', speech: 'te-IN' },
  { code: 'mr', name: 'Marathi', native: 'मराठी', speech: 'mr-IN' },
  { code: 'gu', name: 'Gujarati', native: 'ગુજરાતી', speech: 'gu-IN' },
];
const LANG_CODES = new Set(LANGUAGES.map((l) => l.code));

// Script-based language detection for non-Latin scripts. Latin-script
// languages fall back to the translation provider's detected source,
// then to simple word heuristics.
function detectByScript(text) {
  const t = String(text || '');
  if (/[\u3040-\u30FF]/.test(t)) return 'ja'; // Hiragana/Katakana
  if (/[\uAC00-\uD7AF]/.test(t)) return 'ko'; // Hangul
  if (/[\u4E00-\u9FFF]/.test(t)) return 'zh'; // Han
  if (/[\u0400-\u04FF]/.test(t)) return 'ru'; // Cyrillic
  if (/[\u0980-\u09FF]/.test(t)) return 'bn'; // Bengali
  if (/[\u0A00-\u0A7F]/.test(t)) return 'pa'; // Gurmukhi
  if (/[\u0B80-\u0BFF]/.test(t)) return 'ta'; // Tamil
  if (/[\u0C00-\u0C7F]/.test(t)) return 'te'; // Telugu
  if (/[\u0A80-\u0AFF]/.test(t)) return 'gu'; // Gujarati
  if (/[\u0600-\u06FF]/.test(t)) {
    // Arabic script: Urdu-specific letters (ٹ ڈ ڑ ے ھ) suggest Urdu.
    return /[\u0679\u0688\u0691\u06D2\u06BE]/.test(t) ? 'ur' : 'ar';
  }
  if (/[\u0900-\u097F]/.test(t)) return 'hi'; // Devanagari (Hindi/Marathi)
  return null;
}

const LATIN_HINTS = [
  ['es', /\b(hola|gracias|buenos|por favor|como estas|donde|quiero)\b/i],
  ['fr', /\b(bonjour|merci|comment|vous|je suis|s'il)\b/i],
  ['de', /\b(hallo|danke|wie geht|ich bin|und|nicht)\b/i],
  ['pt', /\b(olá|obrigado|bom dia|como você|por favor)\b/i],
  ['it', /\b(ciao|grazie|come stai|buongiorno|per favore)\b/i],
  // Roman Hindi (Hinglish) is very common for this app's users.
  ['hi', /\b(mujhe|mera|meri|kya|hai|nahi|kaise|aap|tum|kal|subah|jana|chahiye|bahut|theek|accha|bhai|kuch|aur|bhi|ho gaya|karna)\b/i],
];

function detectLanguage(text) {
  const byScript = detectByScript(text);
  if (byScript) return byScript;
  const t = String(text || '');
  for (const [code, re] of LATIN_HINTS) {
    if (re.test(t)) return code;
  }
  return 'en';
}

class TranslateError extends Error {
  constructor(message) {
    super(message);
    this.code = 'TRANSLATE_FAILED';
  }
}

async function fetchJson(url, options = {}, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON response */ }
    return { status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

// Provider 1: Google Translate keyless endpoint (unofficial; can be
// throttled per IP, so it is only the first link in the chain).
async function googleTranslate(text, source, target) {
  const url = 'https://translate.googleapis.com/translate_a/single'
    + `?client=gtx&sl=${encodeURIComponent(source)}&tl=${encodeURIComponent(target)}`
    + `&dt=t&q=${encodeURIComponent(text)}`;
  const { status, json } = await fetchJson(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VoiceBridgeAI/1.0)' },
  });
  if (status !== 200 || !Array.isArray(json) || !Array.isArray(json[0])) {
    throw new TranslateError(`google provider HTTP ${status}`);
  }
  const translated = json[0].map((seg) => (seg && seg[0]) || '').join('').trim();
  if (!translated) throw new TranslateError('google provider empty result');
  return { text: translated, detected: typeof json[2] === 'string' ? json[2] : null };
}

// Provider 2: MyMemory (documented free API, no key). Anonymous quota
// is per-IP per day; passing a contact email (MYMEMORY_EMAIL env)
// raises it. Roman Hindi needs source 'hi' — MyMemory handles it as
// Hindi transliteration reasonably for common phrases.
async function myMemoryTranslate(text, source, target, env) {
  const src = source === 'auto' ? detectLanguage(text) : source;
  let url = 'https://api.mymemory.translated.net/get'
    + `?q=${encodeURIComponent(text.slice(0, 480))}`
    + `&langpair=${encodeURIComponent(`${src}|${target}`)}`;
  if (env.MYMEMORY_EMAIL) url += `&de=${encodeURIComponent(env.MYMEMORY_EMAIL)}`;
  const { status, json } = await fetchJson(url);
  const translated = json && json.responseData && json.responseData.translatedText;
  if (status !== 200 || !translated || /MYMEMORY WARNING|INVALID|QUERY LENGTH/i.test(translated)) {
    throw new TranslateError(`mymemory provider HTTP ${status}`);
  }
  return { text: String(translated).trim(), detected: src };
}

// Provider 3: Apertium public API (free, no key; mainly European
// language pairs — unsupported pairs error and fall through).
async function apertiumTranslate(text, source, target) {
  const src = source === 'auto' ? detectLanguage(text) : source;
  const url = 'https://apertium.org/apy/translate'
    + `?langpair=${encodeURIComponent(`${src}|${target}`)}`
    + `&q=${encodeURIComponent(text.slice(0, 800))}`;
  const { status, json } = await fetchJson(url);
  const translated = json && json.responseData && json.responseData.translatedText;
  if (status !== 200 || !translated || /^\*/.test(translated)) {
    throw new TranslateError(`apertium provider HTTP ${status}`);
  }
  return { text: String(translated).trim(), detected: src };
}

// Provider 4 (optional): self-hosted LibreTranslate if configured.
async function libreTranslate(text, source, target, env) {
  if (!env.LIBRETRANSLATE_URL) throw new TranslateError('libretranslate not configured');
  const { status, json } = await fetchJson(
    `${env.LIBRETRANSLATE_URL.replace(/\/$/, '')}/translate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: text, source, target, format: 'text',
        ...(env.LIBRETRANSLATE_API_KEY ? { api_key: env.LIBRETRANSLATE_API_KEY } : {}),
      }),
    }
  );
  if (status !== 200 || !json || !json.translatedText) {
    throw new TranslateError(`libretranslate provider HTTP ${status}`);
  }
  const detected = json.detectedLanguage && json.detectedLanguage.language;
  return { text: String(json.translatedText).trim(), detected: detected || null };
}

const PROVIDERS = [
  ['google', googleTranslate],
  ['mymemory', myMemoryTranslate],
  ['apertium', apertiumTranslate],
  ['libretranslate', libreTranslate],
];

function cacheKey(text, source, target) {
  return crypto.createHash('sha256').update(`${source}|${target}|${text}`).digest('hex');
}

// createTranslator({ db, env, provider }) — provider is injectable for
// tests: async (text, source, target) => { text, detected }.
function createTranslator({ db = null, env = process.env, provider = null } = {}) {
  const memoryCache = new Map();

  async function translateOne(text, source, target) {
    if (source !== 'auto' && source === target) {
      return { text, detected: source, provider: 'same-language' };
    }
    const key = cacheKey(text, source, target);
    if (memoryCache.has(key)) return memoryCache.get(key);
    if (db) {
      try {
        const cached = await db.get('tcache', key);
        if (cached && cached.text) {
          memoryCache.set(key, cached);
          return cached;
        }
      } catch { /* cache is best-effort */ }
    }

    let result = null;
    let lastError = null;
    if (provider) {
      result = await provider(text, source, target);
      result = { text: result.text, detected: result.detected || null, provider: 'custom' };
    } else {
      for (const [name, fn] of PROVIDERS) {
        try {
          const r = await fn(text, source, target, env);
          result = { text: r.text, detected: r.detected || null, provider: name };
          break;
        } catch (err) {
          lastError = err;
        }
      }
    }
    if (!result || !result.text) {
      throw new TranslateError(
        'Translation service is busy right now. Please try again in a moment.'
        + (lastError ? '' : '')
      );
    }
    if (memoryCache.size > 2000) memoryCache.clear();
    memoryCache.set(key, result);
    if (db) {
      db.put('tcache', key, result).catch(() => {});
    }
    return result;
  }

  // translate(text, source, targets[]) ->
  //   { detected, translations: {code: text}, providers: {code: name} }
  async function translate(text, source, targets) {
    const clean = String(text || '').trim().slice(0, 1000);
    if (!clean) throw new TranslateError('Nothing to translate.');
    const src = source && source !== 'auto' && LANG_CODES.has(source) ? source : 'auto';
    const uniqueTargets = [...new Set((targets || []).filter((t) => LANG_CODES.has(t)))];
    if (!uniqueTargets.length) throw new TranslateError('No target language selected.');

    let detected = src === 'auto' ? detectLanguage(clean) : src;
    const translations = {};
    const providers = {};
    const failures = [];
    await Promise.all(uniqueTargets.map(async (target) => {
      try {
        const r = await translateOne(clean, src, target);
        translations[target] = r.text;
        providers[target] = r.provider;
        if (src === 'auto' && r.detected && LANG_CODES.has(r.detected)) {
          detected = r.detected;
        }
      } catch (err) {
        failures.push(target);
      }
    }));
    if (!Object.keys(translations).length) {
      throw new TranslateError('Translation service is busy right now. Please try again in a moment.');
    }
    return { detected, translations, providers, failures };
  }

  return { translate, detectLanguage };
}

module.exports = { LANGUAGES, LANG_CODES, detectLanguage, createTranslator, TranslateError };
