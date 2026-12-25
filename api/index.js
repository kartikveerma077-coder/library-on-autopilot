'use strict';
const { createApp } = require('../src/app');
const { createAdapterFromEnv } = require('../src/db');

let ready;
let server;

async function init() {
  if (!ready) {
    ready = (async () => {
      const db = createAdapterFromEnv(process.env);
      if (db.init) await db.init();
      server = createApp({ db, env: process.env });
    })();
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
