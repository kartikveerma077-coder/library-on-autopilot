'use strict';
const { createApp } = require('./src/app');
const { createAdapterFromEnv } = require('./src/db');

async function main() {
  const db = createAdapterFromEnv(process.env);
  await db.init();
  const port = Number(process.env.PORT || 3000);
  const server = createApp({ db });
  server.listen(port, () => {
    const mode = process.env.DATABASE_URL ? 'Postgres' : 'local file (dev only)';
    console.log(`Library On Autopilot listening on port ${port} [storage: ${mode}]`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err.message);
  process.exit(1);
});
