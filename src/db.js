'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Generic record store shared by all adapters:
//   init()
//   get(collection, id)        -> data|null
//   put(collection, id, data)  -> data   (upsert)
//   del(collection, id)        -> boolean
//   list(collection)           -> [data, ...]
// Collections: users, sessions, tasks, reminders, expenses,
//              memories, automations, contacts, customers, docs, activity, chats
//
// Production: Postgres (DATABASE_URL, e.g. Neon) — one table
// nova_records(collection, id, data jsonb).
// Local dev without DATABASE_URL: JSON file.
// Tests: in-memory adapter.

class MemoryAdapter {
  constructor() {
    this.store = new Map(); // collection -> Map(id -> data)
  }
  async init() {}
  _coll(name) {
    if (!this.store.has(name)) this.store.set(name, new Map());
    return this.store.get(name);
  }
  async get(collection, id) {
    const v = this._coll(collection).get(id);
    return v ? structuredClone(v) : null;
  }
  async put(collection, id, data) {
    this._coll(collection).set(id, structuredClone(data));
    return structuredClone(data);
  }
  async del(collection, id) {
    return this._coll(collection).delete(id);
  }
  async list(collection) {
    return [...this._coll(collection).values()].map((v) => structuredClone(v));
  }
}

class FileAdapter extends MemoryAdapter {
  constructor(file) {
    super();
    this.file = file;
  }
  async init() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      for (const [collection, records] of Object.entries(parsed)) {
        this.store.set(collection, new Map(Object.entries(records)));
      }
    } catch {
      // Fresh start when the file does not exist yet.
    }
  }
  async _save() {
    const out = {};
    for (const [collection, records] of this.store.entries()) {
      out[collection] = Object.fromEntries(records);
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, this.file);
  }
  async put(collection, id, data) {
    const result = await super.put(collection, id, data);
    await this._save();
    return result;
  }
  async del(collection, id) {
    const result = await super.del(collection, id);
    if (result) await this._save();
    return result;
  }
}

class PostgresAdapter {
  constructor(connectionString) {
    // Required lazily so tests/local file mode never need pg installed.
    const { Pool } = require('pg');
    const isLocal = /@(localhost|127\.0\.0\.1)/.test(connectionString);
    this.pool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 5,
    });
  }
  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS nova_records (
        collection text NOT NULL,
        id text NOT NULL,
        data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (collection, id)
      )`);
    await this.pool.query(
      'CREATE INDEX IF NOT EXISTS nova_records_collection_idx ON nova_records (collection)'
    );
  }
  async get(collection, id) {
    const { rows } = await this.pool.query(
      'SELECT data FROM nova_records WHERE collection = $1 AND id = $2',
      [collection, id]
    );
    return rows.length ? rows[0].data : null;
  }
  async put(collection, id, data) {
    await this.pool.query(
      `INSERT INTO nova_records (collection, id, data, updated_at)
       VALUES ($1, $2, $3::jsonb, now())
       ON CONFLICT (collection, id)
       DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [collection, id, JSON.stringify(data)]
    );
    return data;
  }
  async del(collection, id) {
    const { rowCount } = await this.pool.query(
      'DELETE FROM nova_records WHERE collection = $1 AND id = $2',
      [collection, id]
    );
    return rowCount > 0;
  }
  async list(collection) {
    const { rows } = await this.pool.query(
      'SELECT data FROM nova_records WHERE collection = $1',
      [collection]
    );
    return rows.map((r) => r.data);
  }
}

function createAdapterFromEnv(env = process.env) {
  if (env.DATABASE_URL) return new PostgresAdapter(env.DATABASE_URL);
  if (env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required in production.');
  }
  const file = env.LOCAL_DATA_FILE || path.join(__dirname, '..', 'data', 'local.json');
  return new FileAdapter(file);
}

module.exports = { MemoryAdapter, FileAdapter, PostgresAdapter, createAdapterFromEnv };
