/* scripts/db-check.js — read-only look at the SQLite file the app uses.
   Run from the project root:  node scripts/db-check.js
   It opens the database, lists its tables and row counts, and also lists
   every other .db file in the project so a stray/empty copy is easy to spot.
   No INSERT/UPDATE/DELETE, no schema changes. */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const candidates = [];
if (process.env.COFFEESPOT_DB) candidates.push(path.resolve(process.env.COFFEESPOT_DB));
candidates.push(path.join(ROOT, 'data', 'coffeespot.db'));

function driver() {
  try {
    const Database = require('better-sqlite3');
    return (file) => {
      const db = new Database(file);
      return { all: (sql) => db.prepare(sql).all(), close: () => db.close() };
    };
  } catch {
    const { DatabaseSync } = require('node:sqlite');
    return (file) => {
      const db = new DatabaseSync(file);
      return { all: (sql) => db.prepare(sql).all(), close: () => db.close() };
    };
  }
}

function inspect(open, file) {
  const size = (fs.statSync(file).size / 1024).toFixed(0);
  console.log('\nFILE    :', file, `(${size} KB)`);
  const db = open(file);
  const tables = db.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
  if (!tables.length) {
    console.log('TABLES  : (none) — this file is empty / never migrated.');
  } else {
    console.log('TABLES  :', tables.length);
    for (const name of tables) {
      let count;
      try { count = db.all(`SELECT COUNT(*) AS n FROM "${name}"`)[0].n; } catch (err) { count = 'err'; }
      console.log('   ', name.padEnd(22), count, 'row(s)');
    }
  }
  db.close();
  return tables.length;
}

function findDbFiles(dir, depth) {
  if (depth > 3) return [];
  const skip = new Set(['node_modules', '.git', '.vscode', 'uploads']);
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || skip.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...findDbFiles(full, depth + 1));
    else if (/\.(db|sqlite|sqlite3)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

const open = driver();
console.log('Project :', ROOT);
console.log('Env var :', process.env.COFFEESPOT_DB || '(COFFEESPOT_DB not set — using data/coffeespot.db)');

let found = 0;
for (const file of [...new Set(candidates)]) {
  if (!fs.existsSync(file)) { console.log('\nFILE    :', file, '(does not exist)'); continue; }
  found += inspect(open, file);
}

const others = findDbFiles(ROOT, 0).filter((f) => !candidates.includes(f));
if (others.length) {
  console.log('\nOther .db files in the project (not the one the app opens):');
  for (const f of others) console.log('   ', f, `(${(fs.statSync(f).size / 1024).toFixed(0)} KB)`);
}

console.log('\nRESULT  :', found ? 'the app database has tables — your editor is on the wrong file or a stale tab.' : 'the app database is empty — migrations have not run against it.');