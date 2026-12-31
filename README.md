# VoiceBridge AI

**Speak your language. Understand every language.**

Real-time AI voice translator calling app. Two (or more) people open the
same call room on their phones, each speaks their own language, and the
other side hears it spoken aloud in theirs with live original +
translated subtitles. 19 languages: English, Hindi, Spanish, French,
German, Chinese, Japanese, Korean, Arabic, Russian, Portuguese,
Italian, Bengali, Punjabi, Urdu, Tamil, Telugu, Marathi, Gujarati.

## How it works

- **Accounts**: sign up / sign in with mobile-or-email + password
  (server-side, scrypt-hashed, httpOnly session cookie). Profile has
  name, mobile, country, preferred language, avatar colour.
- **Call rooms**: start a call → 6-letter code + share link
  (`/?room=ABC123`). Anyone can join as a guest with just name +
  language — no account needed on the second phone. Group rooms work;
  every participant hears their own language.
- **Speech in**: browser `SpeechRecognition` (Chrome/Edge best), or
  type. **Speech out**: browser `speechSynthesis` in the receiver's
  language, male/female voice where the phone provides one, speed
  control. Mute, speaker and translation ON/OFF toggles, call timer,
  presence, text chat with translation.
- **Translation**: server-side provider chain — Google Translate
  keyless endpoint → MyMemory free API → optional self-hosted
  LibreTranslate (`LIBRETRANSLATE_URL`). Results are cached in the DB.
  If the server providers are busy/quota-limited, the sender's phone
  retries MyMemory directly (per-IP quota), so translation keeps
  working for any visitor. Auto language detection by script +
  heuristics + provider, with manual override.
- **Face-to-face mode** (one phone, two panels), **quick voice
  translate**, **contacts with favourites**, **history with consent
  toggle + delete**, translation feedback 👍/👎, online indicator,
  Free/Premium/Business plans screen.
- **PWA**: installable (Android install prompt, iPhone Share → Add to
  Home Screen). Service worker caches only the app shell, never `/api`.

## Honest limits

- OTP login and Google login are **not live** — they need SMS/OAuth
  provider credentials. The app says so; there are no fake buttons.
- Premium/Business payments are **not live** — no fake checkout,
  nothing is charged. Free features work now.
- Normal SIM/cellular calls cannot be translated by any app (OS
  restriction). VoiceBridge uses in-app internet call rooms; sync is
  1.4s polling, so translated speech arrives a moment after each
  sentence, not word-by-word streaming.
- Free translation providers have per-IP daily quotas. Set
  `MYMEMORY_EMAIL` to raise the MyMemory quota, or point
  `LIBRETRANSLATE_URL` at your own LibreTranslate for no quota.
- Microphone speech recognition depends on the browser (Chrome/Edge
  best; iOS Safari support is limited). Typing always works and is
  still spoken to the other side.
- Calls are never recorded. Transcripts save only with the user's
  consent toggle on, and can be deleted anytime.

## Run locally

```bash
npm install
npm start          # http://localhost:3000 (JSON file storage)
npm test           # in-memory DB, mocked translation provider
```

## Deploy free (Vercel + Neon, no card)

1. Create a free Neon Postgres project, copy the connection string.
2. Push this folder to a GitHub repo/branch (app files at repo root).
3. Import the repo in Vercel (Hobby). Set environment variables:
   `DATABASE_URL` (Neon string), `NODE_ENV=production`, optionally
   `MYMEMORY_EMAIL`.
4. Deploy. `api/index.js` + `vercel.json` route everything to the Node
   app; `/health` should return `{"ok":true,"service":"voicebridge-ai"}`.
5. Share the Vercel link — anyone can open it, join calls as guest,
   and install it to their home screen.

`render.yaml` is included as an alternative host blueprint.
