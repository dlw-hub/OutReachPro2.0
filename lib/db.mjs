import Database from 'better-sqlite3'
import { randomBytes, createHash } from 'node:crypto'

export const live = process.env.LIVE_SEND === 'true' ? 1 : 0
export const db = new Database(process.env.OUTREACH_DB || 'outreach.sqlite')
db.pragma('journal_mode = WAL')
db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts(
      email TEXT PRIMARY KEY, status TEXT NOT NULL, source TEXT NOT NULL, token TEXT UNIQUE,
      expires INTEGER, confirmed INTEGER, unsubscribe TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS templates(id INTEGER PRIMARY KEY, subject TEXT, body TEXT);
    CREATE TABLE IF NOT EXISTS campaigns(id INTEGER PRIMARY KEY, subject TEXT, body TEXT, due INTEGER, status TEXT);
    CREATE TABLE IF NOT EXISTS jobs(
      id INTEGER PRIMARY KEY, campaign INTEGER, email TEXT, status TEXT, provider TEXT,
      detail TEXT, updated INTEGER, UNIQUE(campaign,email)
    );
    CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS worker_state(live INTEGER PRIMARY KEY, updated INTEGER, error TEXT);
    CREATE TABLE IF NOT EXISTS merge_schedule(live INTEGER PRIMARY KEY, next_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, campaign);
    CREATE INDEX IF NOT EXISTS jobs_provider ON jobs(provider);
  `)
  // Treat all pre-upgrade approvals as simulation only.
  function addColumn(table, name, type) {
    if (!db.pragma('table_info(' + table + ')').some(c => c.name === name)) {
      db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' + type)
    }
  }
  addColumn('contacts', 'live', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('campaigns', 'live', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('campaigns', 'request_id', 'TEXT')
  addColumn('campaigns', 'source', 'TEXT')
  addColumn('jobs', 'name', 'TEXT')
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS unique_request ON campaigns(request_id);
    UPDATE campaigns SET status='empty' WHERE status='scheduled'
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE campaign=campaigns.id);
  `)
}).immediate()

export const token = () => randomBytes(32).toString('hex')
export const hash = t => createHash('sha256').update(t).digest('hex')

export function mergeAvailableAt() {
  return db.prepare('SELECT next_at FROM merge_schedule WHERE live=?').get(live)?.next_at ?? 0
}

export function nextMerge() {
  const batch = db.prepare(`SELECT c.id,c.due FROM campaigns c
    WHERE c.live=? AND c.status='ready' AND c.request_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM jobs j WHERE j.campaign=c.id AND j.status='queued')
    ORDER BY c.due,c.id LIMIT 1`).get(live)
  return batch ? { id: batch.id, at: Math.max(batch.due, mergeAvailableAt()) } : null
}

export function finishCampaigns() {
  db.prepare(`UPDATE campaigns SET status='processed'
    WHERE status IN ('scheduled','ready') AND NOT EXISTS (
      SELECT 1 FROM jobs WHERE campaign=campaigns.id AND status IN ('queued','processing')
    )`).run()
}

export const suppress = db.transaction((email, reason) => {
  db.prepare(`INSERT INTO contacts(email,status,source,unsubscribe,live) VALUES(?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET status=excluded.status,token=NULL`)
    .run(email, reason, reason, token(), live)
  db.prepare("UPDATE jobs SET status='skipped',detail=?,updated=? WHERE email=? AND status='queued'")
    .run(reason, Date.now(), email)
  finishCampaigns()
})
