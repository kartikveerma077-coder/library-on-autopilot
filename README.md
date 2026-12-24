# Library On Autopilot — Enterprise SaaS

A standalone, zero-build, responsive web application recreated from your Google Sites embed as a clean multi-file project ready for **GitHub Pages**, **Netlify**, or **Vercel**.

## Features

- **Multi-Tenant Auth Gate**: Sign In, Create Account, "Keep me signed in", and instant **Demo Library** preview (`Udaan Study Hub` with 15 seeded students).
- **Multilingual UI (`EN` | `हिं` | `Hinglish`)**: Instant live translation across navigation, forms, tables, and actions.
- **8 Dashboard Views**:
  1. **Overview & Profit** — 4 KPI cards, HiDPI HTML5 `<canvas>` Revenue vs Expenses vs Profit bar chart, and auto-saving editable expenses (Rent, WiFi, Electricity, + custom items).
  2. **Live Seat Map** — Adjustable capacity (`1–500`), shift filter chips (`All`, `Full-Day`, `Morning`, `Evening`, `Night`), color-coded status tiles (Free / Paid / Due), hover tooltips, and live global search.
  3. **Pro-Rata Calculator** — Partial-month fee calculation with one-click seat assignment and WhatsApp share link.
  4. **Fee Due & WhatsApp** — 1st & 4th Tarikh automation toggles, bulk "Mark All Occupied Due", Mark Paid, and personalized WhatsApp reminder links.
  5. **Broadcast Hub** — Quick notice templates (`1st Due`, `Holiday`, `WiFi`), WhatsApp launcher, and broadcast history log.
  6. **Student Registry** — Searchable directory with Seat/Shift, ID Proof status, payment badges, Edit, and Digital Receipt triggers.
  7. **Branding & Security** — Local DP photo upload, library/owner name editing, salted SHA-256 password rotation, and optional webhook JSON snapshot sync.
  8. **Audit & Backup** — Export CSV, Backup JSON, Restore JSON, and timestamped audit trail (up to 120 events).
- **Printable Digital Receipts** — `#REC-XXXX` receipts with print/PDF styling (`@media print`) and WhatsApp sharing.
- **Subscription Lock & Super Admin Console** — Triple-click the brand header (or press `Ctrl/Cmd + Shift + A`) to open the tenant subscription console (default 6-digit control key: `849206`, rotatable inside the console).

## Running Locally

Open `index.html` directly in a browser or serve with any static server:

```bash
python3 -m http.server 8080
```

## Deploying to GitHub Pages

1. Push this directory to a GitHub repository.
2. Open **Settings → Pages**.
3. Set **Source** to **Deploy from a branch**, pick `main` and `/ (root)`, then save.

## Note on Storage & Security

All tenant accounts and seat records are stored in the browser's `localStorage` (matching the original Google Sites embed) using salted SHA-256 hashing. For true multi-device production deployments with real authentication and billing enforcement, connect a backend API / database.
