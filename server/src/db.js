import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const dataDir = process.env.DB_DIR || path.resolve("data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "strangerly.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '[]',
  language TEXT NOT NULL DEFAULT 'English',
  suspended_until TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL,
  blocked_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL,
  reported_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  evidence_file TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TEXT
);
`);
// Safe additive migrations for existing installations.
const reportColumns = db.prepare('PRAGMA table_info(reports)').all().map(c => c.name);
if (!reportColumns.includes('evidence_file')) db.exec('ALTER TABLE reports ADD COLUMN evidence_file TEXT');
if (!reportColumns.includes('status')) db.exec("ALTER TABLE reports ADD COLUMN status TEXT NOT NULL DEFAULT 'open'");
if (!reportColumns.includes('reviewed_at')) db.exec('ALTER TABLE reports ADD COLUMN reviewed_at TEXT');
const userColumns = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
if (!userColumns.includes('language')) db.exec("ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'English'");
if (!userColumns.includes('suspended_until')) db.exec('ALTER TABLE users ADD COLUMN suspended_until TEXT');
if (!userColumns.includes('suspended_until')) db.exec('ALTER TABLE users ADD COLUMN suspended_until TEXT');

if (!reportColumns.includes('reported_ip')) db.exec('ALTER TABLE reports ADD COLUMN reported_ip TEXT');
if (!reportColumns.includes('reported_name')) db.exec('ALTER TABLE reports ADD COLUMN reported_name TEXT');
db.exec('CREATE TABLE IF NOT EXISTS ip_bans (ip_hash TEXT PRIMARY KEY, until TEXT NOT NULL)');

export default db;
