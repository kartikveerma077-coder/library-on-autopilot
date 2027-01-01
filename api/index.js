'use strict';
const { createApp } = require('../src/server-app');
const { createAdapterFromEnv } = require('../src/db');

let ready;
let server;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function initOnce() {
  const db = createAdapterFromEnv(process.env);
  if (db.init) await db.init();
  server = createApp({ db, env: process.env });
}

async function init() {
  if (!ready) {
    ready = (async () => {
      let lastErr;
      for (let attempt = 0; attempt < 5; attempt++) {
        try { await initOnce(); return; }
        catch (err) {
          lastErr = err;
          const race = err && (err.code === '23505' || err.code === '42P06' || err.code === '42P07');
          if (!race) throw err;
          await sleep(400 * (attempt + 1));
        }
      }
      throw lastErr;
    })();
    ready.catch(() => { ready = undefined; });
  }
  await ready;
}

module.exports = async (req, res) => {
  try {
    await init();
    server.emit('request', req, res);
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Server failed to start.' }));
  }
};
