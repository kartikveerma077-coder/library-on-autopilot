# NOVA AI — Personal AI Agent

Premium futuristic (deep black / charcoal, electric blue + metallic gold,
glassmorphism, animated AI orb) personal agent PWA. Voice + text commands in
Hindi / English / Hinglish that actually do things inside the app.

## What works for any visitor on the public link

- Signup/signin (mobile-or-email + password, scrypt, httpOnly session cookie),
  per-user data, profile, language, agent mode, voice settings.
- **Agent commands** (chat or push-to-talk voice): add/list/complete tasks,
  reminders with Hinglish date parsing ("kal 5 baje"), expense/income +
  report, memory save/recall, automations, "kal ka plan", extractive
  summarise, email/message drafts (approval before sending), YouTube/Google/
  Maps/Gmail/Calendar quick-launch links, contact call buttons.
- **General questions**: free no-key Pollinations text AI server-side, with a
  phone-side retry (each visitor's network has its own free quota) and an
  honest built-in fallback. Source is labelled on every reply; if the AI
  service is busy the app says so instead of faking an answer. Optional
  `POLLINATIONS_API_KEY` env raises limits.
- Dashboard cards from real data, 12 sections (Home, AI Chat, Voice, Tasks,
  Automations, Phone Assistant, App Control, File Manager, Business, Memory,
  Connected Apps, Settings), animated orb states
  (listening/thinking/executing/speaking/waiting/completed/error).
- Phone Assistant: contacts, `tel:` call links, WhatsApp ready-message links,
  callback reminders, manual call log.
- File Manager: TXT/CSV/MD upload or paste → summary, word count, CSV
  totals/table; business report download (txt/csv); saved docs.
- Business: income/expense CRUD, monthly + total profit, invoice generator
  (download/print), customers CRUD.
- Memory: view/edit/delete/pause/export JSON. Passwords/OTPs are refused.
- Manual / Assisted / Autopilot modes; autopilot is low-risk in-app only.
  Message/call/delete/share always need the user's tap/confirmation.
- Installable PWA (manifest + service worker caching shell only, never /api).

## Honest limits

- Web app cannot answer/record/screen SIM calls or control Android settings /
  other apps' screens — that needs a native Android app with telephony +
  accessibility permissions. Phone/App-Control sections say this plainly and
  offer supported link-based actions instead.
- Gmail/Calendar real OAuth is not connected; Connected Apps shows honest
  link-mode status, no fake "connected".
- PDF/Excel files are not parsed directly; paste their text, or upload
  TXT/CSV/MD.
- Free AI chat has daily quotas (Pollinations anonymous tier). Commands that
  act inside the app do not depend on it and always work.
- Voice recognition depends on the browser (Chrome/Edge best); typing always
  works. Replies are spoken with the device's speech synthesis voices.
- Reminders alert in-app (and via browser Notification if allowed, while the
  app is open); no background push without a push service.

## Run locally

```bash
npm install
npm start          # http://localhost:3000, JSON file storage in data/
npm test           # in-memory tests
```

## Deploy free (Vercel + Neon, like VoiceBridge)

1. Push this folder to a GitHub branch (files at repo root on that branch).
2. Neon: create a free Postgres project (Singapore), copy the direct
   (non-pooled) connection string.
3. Vercel: import the repo, set Production Branch to that branch.
4. Env vars (Production): `DATABASE_URL`, `NODE_ENV=production`,
   `APP_BASE_URL=https://<project>.vercel.app`,
   optional `POLLINATIONS_API_KEY`.
5. Deploy, then check `/health`, homepage, manifest, signup, and one agent
   command ("kal 5 baje reminder lagao") on the live link + a real phone.

Production refuses to start without `DATABASE_URL`. No secrets in code.
