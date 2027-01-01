'use strict';
const { createApp } = require('./src/server-app');
const { createAdapterFromEnv } = require('./src/db');
async function main() {
  const db = createAdapterFromEnv(process.env);
  await db.init();
  const port = Number(process.env.PORT || 3000);
  createApp({ db, env: process.env }).listen(port, () => {
    console.log(`NOVA AI listening on port ${port} [storage: ${process.env.DATABASE_URL ? 'Postgres' : 'local file'}]`);
  });
}
main().catch((err) => { console.error('Failed to start:', err.message); process.exit(1); });
