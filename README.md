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

## Deploy on Render — one-click Blueprint (short URL, no Muse name)

The included [`render.yaml`](render.yaml) Blueprint creates everything for
you: a Node web service named **library-on-autopilot** (so the public URL
is `https://library-on-autopilot.onrender.com` if that name is available,
otherwise Render adds a short suffix) plus a Postgres database, with
`DATABASE_URL`, `NODE_ENV=production`, and a Render-generated
`ADMIN_SETUP_CODE` secret already wired up.

1. Make sure `render.yaml` is at the **root of your GitHub repository**
   (push this `app/` folder's contents as the repo root). If the app stays
   in an `app/` subfolder, copy `render.yaml` to the repo root and add
   `rootDir: app` to the web service in it.
2. In [Render](https://render.com): **New → Blueprint**, connect the
   GitHub repository, and click **Apply**. Render creates the web service
   and the Postgres database and deploys automatically; the app creates
   its tables on first boot. Every later push to the branch redeploys
   (`autoDeploy`).
3. Open the web service in the Render Dashboard and copy its URL
   (top of the service page) — that's the link you share.
4. **Admin setup code:** Render generated `ADMIN_SETUP_CODE` for you.
   Read it once from the web service's **Environment** tab in the Render
   Dashboard, then on your own device open the site → **Admin Login** →
   **Admin Setup**, enter that code, and create your admin password
   (see **Admin login** below). Do this before sharing the link. Never
   share the setup code with anyone.
5. Go to **Naya Account Banao** and create your library account. New owners
   are **pending** until the admin approves them in the Admin Panel — only
   then can they sign in. (Owners who registered before this feature stay
   approved automatically.) After approval, start adding students; each
   student automatically gets a Student ID (`STU-001`, `STU-002`, …) for
   the Student Portal.

### Free-tier limits (read this before relying on it)

- **The free web service sleeps** after ~15 minutes without traffic; the
  next visit takes about a minute to wake up. Upgrading the web service
  to a paid plan removes the sleep.
- **The free Postgres database expires 30 days after creation.** After
  that it becomes inaccessible, and 14 days later Render deletes it with
  all its data. For permanent data, either upgrade the database to a
  paid plan before day 30, or point `DATABASE_URL` at an external
  Postgres (e.g. Neon/Supabase free tiers) — the app only needs a
  standard Postgres connection string.
- Free workspaces get 750 free instance hours/month and only one free
  Postgres database.

### Manual deploy (without the Blueprint)

1. Push this `app/` folder to a GitHub repository (as the repo root, or set
   the Render **Root Directory** to `app`).
2. In [Render](https://render.com): **New → PostgreSQL**. Create the database
   and note its **Internal Database URL**.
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

Notes:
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
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Optional | Official WhatsApp Business Cloud API sending; without both, API returns honest 503 and UI uses wa.me one-tap links |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Optional | WhatsApp Business account reference |
| `CRON_SECRET` | For automatic reminders | Protects `/api/cron/whatsapp-reminders`; Vercel Cron sends it as `Authorization: Bearer …` automatically when set |
| `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE` | Optional | Server-wide approved Meta template fallback (per-library schedule template wins) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Optional | Razorpay order creation; without both, online payment returns honest 503 |
| `RAZORPAY_WEBHOOK_SECRET` | Optional | Reserved for Razorpay webhook verification |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional | Email password-reset delivery via Resend; without both, reset returns honest 503 |
| `APP_BASE_URL` | Optional | Public base URL used in password-reset links |
| `CUSTOM_DOMAIN` | Optional | Informational custom-domain status; DNS/hosting must still be configured with the host/registrar |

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
4. The **Admin Panel** shows **Pending Approvals** first: new library
   owners cannot sign in until you tap **Approve**; **Reject** blocks their
   login (sessions are killed, the library leaves the Student Portal list,
   and you can still approve or remove them later). Owners registered
   before this feature default to approved, so nobody existing is locked
   out.
5. For each approved owner you can set a **monthly platform fee**, see the
   current month's due/paid status, **Mark Paid/Unpaid**, and tap
   **Notify Owner** to send an in-app fee notification (the owner sees a
   banner on their dashboard; last-notified/read status is shown in the
   panel). A WhatsApp (`wa.me`) shortcut to the owner is included.
6. The panel also lists every library (library, owner, mobile, masked
   email, student count, status, joined date) with search. **Remove** (with
   confirmation) deletes that owner's account, workspace and sessions
   permanently. Admin password can be changed inside the panel.

Owner email/Gmail addresses are hidden: they never appear in the Student
Portal library list, any owner/student API response, or page metadata/share
text, and the admin list only shows a masked form like `a***@gmail.com`.

## Features

### Super Admin
- One-time setup-code-gated admin password, optional TOTP MFA (authenticator
  app) with one-time recovery codes, admin sessions on any device.
- Pending owner approvals (Approve/Reject), suspend/reactivate, permanent
  remove; existing owners from before approval existed stay approved.
- All libraries with student/seat counts, subscription plan/status and
  monthly platform fee; set fee, mark month paid/unpaid, notify owner
  in-app (WhatsApp `wa.me` shortcut included).
- Subscription plans (create/edit, assign to a library — sets its monthly
  fee), announcements to all approved owners, platform overview/revenue
  from real owner-fee payments, complaints/support aggregation, audit log
  and login-activity views, platform branding/settings, integration
  configuration status. Owner emails are masked in admin, hidden elsewhere.

### Library Owner
- Auth: Sign In (mobile *or* email), Create Account, keep-signed-in,
  change password, rate limiting, email password reset when Resend is
  configured (honest 503 until then).
- Dashboard KPIs/charts from real records: seats total/occupied/available/
  reserved/unavailable, active students, admissions this month, fees due,
  today/month revenue, month expenses, net profit, occupancy.
- Seat map editor: floors/sections/rows, add/remove/rename seats,
  reserved/unavailable, drag-drop + move controls, assign/change students,
  click for details. Default colours: **boy/male red, girl/female blue**,
  available green, reserved yellow, unavailable grey — configurable, always
  with icon + text labels.
- Students: expanded profile (DOB, address, emergency contact, deposit,
  consent, membership status), add/edit/deactivate/delete, seat/shift
  transfer, history + payment history, search/filter, CSV + Excel (.xls)
  export and print/PDF views.
- Shifts: Morning/Evening/Night/Full-Day/Exam Preparation/Custom defaults,
  CRUD with times/fees; server prevents overlapping-shift seat conflicts
  (adjacent shifts may share a seat).
- Fees: partial/advance/security-deposit/late-fee/admission payments,
  paid/partial/pending/overdue status, due dates, receipts with print,
  automatic due-reminder list (overdue first) with one-tap WhatsApp
  `wa.me` links; official WhatsApp Business API sending when configured
  (consent enforced, delivery log kept).
- Finance: income/expense categories, recognised income separated from
  advances/deposits/unpaid fees, month selector, monthly/yearly comparison,
  cash flow, charts, export/print reports.
- Pro-rata calculator with date range, holidays, rounding and breakdown.
- Broadcast hub by audience/type with history and in-app notifications;
  student chat/complaints with owner reply/resolve and unread counts;
  business insights from actual data only (vacant-seat potential, low
  shifts, retention, collection issues, occupancy scenarios);
  notifications centre; per-library branding (logo/cover, colours, rules,
  timings, receipt text); dark/light mode; JSON backup/restore.

### Student Portal
- Select Library → Student ID → Registered Mobile Number; server-verified
  session, own data only: seat/shift, fee/deposit/status, payments +
  printable receipts, attendance, broadcasts/notifications, chat/complaint
  messages with history, pro-rata calculator, Razorpay order button when
  configured (honest credentials-needed message otherwise).
  Pending/rejected/suspended libraries and inactive students are blocked.

### Languages
EN / Hindi / Hinglish toggle on the login screen (Hinglish default;
language + theme preference in localStorage only — business data is
server-side).

## Integrations — credentials required, never simulated

Integration status screens show **not-configured** or
**configured-unverified**; nothing is claimed live until a real provider
call succeeds. Without credentials the relevant API returns
`503 INTEGRATION_NOT_CONFIGURED` and sends/charges nothing.

- **WhatsApp Business Cloud API:** set `WHATSAPP_ACCESS_TOKEN` and
  `WHATSAPP_PHONE_NUMBER_ID` (Meta app + approved templates recommended;
  free-text only works inside Meta's 24-hour window). Student consent is
  enforced; results are written to the delivery log.

### Automatic WhatsApp fee reminders (real sending, cron-driven)

Each library owner can enable a reminder schedule (send time, timezone —
default `09:00 Asia/Kolkata` — days before due date, on due date, overdue
repeat interval, max reminders per due cycle, template/message text).
The server builds a per-library queue from real fee/due data
(`workspace.whatsapp.queue`): only active students with fee due > 0, a
due date, WhatsApp consent and a valid mobile are scheduled; others are
recorded once as `skipped` (`no_consent` / `invalid_phone` /
`no_due_date`) or excluded (paid-up / inactive). Missed reminders
collapse into one catch-up instead of a flood, and a `reminderKey`
dedupe means refresh/cron reruns never resend a sent reminder. An item
is marked `sent` only after Meta confirms with a provider message id;
failures keep the provider error and can be retried by the owner.

Endpoints: `GET /api/owner/whatsapp/reminders`,
`POST /api/owner/whatsapp/schedule`, `POST /api/owner/whatsapp/queue/refresh`,
`POST /api/owner/whatsapp/queue/:id/retry|cancel` (owner-only, tenant
isolated), and the scheduler endpoint `GET|POST /api/cron/whatsapp-reminders`.

**Meta setup (one time, by the site owner):**

1. Create a Meta app at developers.facebook.com (type: Business), add
   the **WhatsApp** product, and connect/create a WhatsApp Business
   Account (WABA) with a real phone number that is not already used on
   the WhatsApp consumer app. Complete business verification if Meta
   asks (needed to message beyond test numbers / higher limits).
2. In the app's WhatsApp → API Setup, copy the **Phone Number ID**
   (not the phone number) → `WHATSAPP_PHONE_NUMBER_ID`. The temporary
   token shown there expires in 24 hours — do not use it in production.
3. In Meta Business Settings → Users → System Users, create a system
   user, assign the WhatsApp app/account, and generate a **permanent
   access token** with `whatsapp_business_messaging` (and
   `whatsapp_business_management`) → `WHATSAPP_ACCESS_TOKEN`.
4. Create and get approval for a **utility message template** (e.g.
   `fee_reminder`, language `en`) whose body has four variables in this
   order: `{{1}}` student name, `{{2}}` amount due, `{{3}}` due date,
   `{{4}}` library name. Set it per library in the reminder schedule or
   server-wide via `WHATSAPP_TEMPLATE_NAME` / `WHATSAPP_TEMPLATE_LANGUAGE`.
   Without a template the server sends free-text, which Meta only
   delivers inside the 24-hour customer-service window.
5. Only message students who gave consent — the app enforces the
   per-student WhatsApp consent flag and skips everyone else.

**Vercel setup:** in the Vercel project → Settings → Environment
Variables (Production), add `WHATSAPP_ACCESS_TOKEN`,
`WHATSAPP_PHONE_NUMBER_ID`, `CRON_SECRET` (long random value, e.g.
`openssl rand -hex 32`) and optionally `WHATSAPP_TEMPLATE_NAME` /
`WHATSAPP_TEMPLATE_LANGUAGE`, then redeploy. When `CRON_SECRET` is set,
Vercel Cron automatically calls the cron path with
`Authorization: Bearer <CRON_SECRET>`; the endpoint also accepts an
`x-cron-secret` header for other schedulers. If `CRON_SECRET` is unset
the endpoint returns `503 CRON_NOT_CONFIGURED`; a wrong secret returns
`401`; if the WhatsApp credentials are missing it regenerates queues,
sends nothing, marks nothing sent, and returns
`503 INTEGRATION_NOT_CONFIGURED` with the pending count.

Add the cron job to `vercel.json` **on the GitHub `real-fullstack-website`
branch** (where `api/index.js` + `vercel.json` already live; they are not
in this folder — the existing rewrite must route `/api/cron/whatsapp-reminders`
through `api/index.js` like every other `/api/*` path, no new function
file is needed):

```json
{
  "crons": [
    { "path": "/api/cron/whatsapp-reminders", "schedule": "30 3 * * *" }
  ]
}
```

Cron schedules are in UTC: `30 3 * * *` = 09:00 IST daily, matching the
default send time. Check your Vercel plan's cron limits before choosing
a more frequent schedule — on the Hobby plan cron jobs are limited
(typically once per day), so a `*/15 * * * *` schedule needs a plan that
allows it; align the cron time with the owners' send time instead.
Each run sends at most 200 due reminders; the rest stay pending for the
next run.
- **Razorpay:** set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` to create
  real orders. Checkout completion/webhook reconciliation still needs the
  Razorpay account's checkout + webhook setup (`RAZORPAY_WEBHOOK_SECRET`).
- **Email password reset:** set `RESEND_API_KEY`, `EMAIL_FROM` and
  `APP_BASE_URL`. Owners without an email on the account cannot use it
  (no SMS provider is configured).
- **Custom domain:** buy/connect the domain with the registrar/host and
  set `CUSTOM_DOMAIN` for status display; DNS/SSL are host-side steps.

## Database migration notes (Neon/Postgres)

All migrations run automatically and idempotently on boot
(`CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`): account
plan/subscription columns, admin MFA columns, notification type/title, and
`platform_settings`, `audit_log`, `login_events`, `password_resets`
tables. Legacy accounts default to `approved`/`active` (no lockout) and
legacy workspaces migrate to schema v2 on first read (seat layout/shifts
generated, student fields defaulted). No manual SQL is needed. Back up
Neon before major deploys as usual; in-app JSON backup/restore is per
library.

> Deployment note: `api/index.js` and `vercel.json` live only on the
> GitHub `real-fullstack-website` branch (added during Vercel setup) and
> are not in this folder — do not delete them when pushing; they delegate
> to `src/app.js`, so no changes are needed there for this upgrade.

## Known limitations

- WhatsApp/Razorpay/Resend real-call paths are implemented but cannot be
  verified live without the owner's provider credentials. Automated
  tests cover the honest-503 paths plus WhatsApp provider success/failure
  with a stubbed `fetch`; a real Meta send still needs the owner's
  WhatsApp Business credentials, an approved template, and `CRON_SECRET`
  + the Vercel cron entry described above before automatic reminders
  actually go out.
- Postgres adapter parity is test-asserted against the in-memory adapter;
  smoke-test on Neon after deploy (login, workspace save, admin panel).
- One owner account per library; staff/sub-accounts are not supported yet.
- Student Portal library dropdown lists approved library names only
  (no contact details) so students can find their library.
