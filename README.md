# Library On Autopilot

Real multi-tenant study-library management SaaS. Owners create an account
(mobile number + optional email + password), manage seats/students/fees/
attendance/expenses, and students log in to the Student Portal with their
library + Student ID (e.g. `STU-001`) + registered mobile number.

This is **not a demo**: accounts, sessions, and all tenant data are stored
server-side in Postgres. Passwords are hashed with scrypt; session cookies
are httpOnly and only token hashes are stored in the database. There is no
demo account and no seeded data — every library starts empty.

## Stack

- Node.js ≥ 20, no web framework (built-in `http` server)
- Postgres via the `pg` driver (`DATABASE_URL`) — accounts, owner sessions,
  student sessions, and per-tenant workspace JSONB
- Vanilla HTML/CSS/JS frontend served by the same app
- Tests: built-in `node:test` against an in-memory adapter

## Run locally

```bash
cd app
npm install
npm start          # http://localhost:3000
```

Without `DATABASE_URL`, local dev mode stores data in `data/local.json`
(git-ignored). This is for development only — production refuses to start
without `DATABASE_URL`.

To run locally against a real Postgres instead:

```bash
DATABASE_URL=postgres://user:password@localhost:5432/library_on_autopilot npm start
```

Run the tests (no external services needed):

```bash
npm test
```

## Deploy on Render (web service + Postgres)

1. Push this `app/` folder to a GitHub repository (as the repo root, or set
   the Render **Root Directory** to `app`).
2. In [Render](https://render.com): **New → PostgreSQL**. Create the database
   (free tier is fine to start) and note its **Internal Database URL**.
3. **New → Web Service**, connect the GitHub repo, and set:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
4. In the web service's **Environment** tab, add:
   - `DATABASE_URL` = the Postgres **Internal Database URL** from step 2
     (or use **Add from Database** to link it automatically)
   - `NODE_ENV` = `production`
   - `ADMIN_SETUP_CODE` = a strong random code of 16+ characters
     (e.g. output of `openssl rand -hex 24`). Required before the admin
     account can be set up; see **Admin login** below.
   - Do **not** set `PORT` — Render provides it.
5. Click **Create Web Service**. Render builds, starts the app, and the app
   creates its tables automatically on first boot.
6. Open the service URL, go to **Naya Account Banao**, create your library
   account, and start adding students. Each student automatically gets a
   Student ID (`STU-001`, `STU-002`, …) they can use in the Student Portal.

Notes:
- Render's free web services sleep when idle; the first request after a
  sleep takes ~30–60 seconds. Upgrade the instance to avoid this.
- Use the **Internal** database URL (same region) so traffic stays private
  and fast. The app enables SSL automatically for non-localhost databases.

## Environment variables

See `.env.example`. Summary:

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Production: yes | Postgres connection string |
| `PORT` | No (Render sets it) | HTTP port, default 3000 |
| `NODE_ENV` | Set `production` on Render | Secure cookies, HSTS, requires `DATABASE_URL` |
| `LOCAL_DATA_FILE` | No | Local-dev JSON storage path override |
| `ADMIN_SETUP_CODE` | Production: yes, before admin setup | One-time code to create the admin password; must be 16+ characters in production |

No secrets are committed to the repo.

## Admin login

The site owner (admin) can see and remove any library owner who signed up,
from their own device:

1. Set `ADMIN_SETUP_CODE` in the server environment (Render → Environment)
   to a strong random value of **16+ characters**. In production, admin
   setup is refused until this is set. Locally (non-production) the
   dev-only default setup code is `dev-admin-setup` if the variable is unset.
2. Open the website and tap the discreet **Admin Login** link at the bottom
   of the login card. First time it shows **Admin Setup**: enter the
   one-time setup code and create an admin password (min 8 characters).
   Setup is then permanently disabled — nobody can set it up again.
3. After that, **Admin Login** asks only for the admin password. The admin
   session is a separate httpOnly cookie; signing in as admin on your
   device reopens the panel automatically.
4. The **Admin Panel** lists every library (library, owner, mobile, masked
   email, student count, joined date) with search. **Remove** (with
   confirmation) deletes that owner's account, workspace and sessions —
   they cannot sign in again and their library disappears from the Student
   Portal list. Admin password can be changed inside the panel.

Owner email/Gmail addresses are hidden: they never appear in the Student
Portal library list, any owner/student API response, or page metadata/share
text, and the admin list only shows a masked form like `a***@gmail.com`.

## Features

- **Owner auth:** Sign In (mobile *or* email), Create Account (Library Name,
  Owner Name, Mobile Number, Email optional, Create/Confirm Password),
  keep-signed-in, sign out, change password, auth rate limiting.
- **Student Portal:** Select Library → Student ID / Roll No → Registered
  Mobile Number. Server-verified session; students see only their own seat,
  shift, fee status, payments, and attendance.
- **Dashboard:** overview KPIs (paid / due / expenses / profit / occupancy),
  live seat map (Full-Day/Morning/Evening/Night shifts, free/paid/due,
  assign/edit/remove), student registry with search, daily attendance
  marking, fees-due list with mark-paid + WhatsApp (`wa.me`) reminders,
  pro-rata calculator, expenses, broadcast log with WhatsApp links,
  digital receipts with print view, CSV export, JSON backup/restore,
  library branding + seat-capacity settings (default 60 seats).
- **Admin:** one-time setup-code-gated admin password, admin panel listing
  all libraries with search and one-tap owner removal, masked emails.
- **Languages:** EN / Hindi / Hinglish toggle on the login screen
  (Hinglish default; preference stored in localStorage only).

## Known limitations

- **Password reset** needs an email/SMS provider (e.g. Resend, Twilio,
  MSG91) — not wired up yet. Until then, owners must remember their
  password; an admin with database access can reset the hash manually.
- **WhatsApp** uses `wa.me` click-to-chat links (the owner taps to send).
  Automatic bulk sending requires the WhatsApp Business API.
- The Student Portal library dropdown lists registered library names
  (names only — no contact details) so students can find their library.
- One owner account per library; staff/sub-accounts are not supported yet.
