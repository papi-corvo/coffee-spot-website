/* scripts/er-diagram.js — regenerate the ER diagram from the live database.
   Run from the project root:  node scripts/er-diagram.js
   Reads the real schema (tables, columns, primary keys, unique keys, foreign
   keys) and writes docs/coffeespot-er.mmd, docs/coffeespot-er.md and
   docs/coffeespot-er.svg. No dependencies, no network.
   Read-only against the database: no INSERT/UPDATE/DELETE, no schema changes. */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DB_FILE = process.env.COFFEESPOT_DB
  ? path.resolve(process.env.COFFEESPOT_DB)
  : path.join(ROOT, 'data', 'coffeespot.db');
const OUT_DIR = path.join(ROOT, 'docs');

function open(file) {
  try {
    const Database = require('better-sqlite3');
    const db = new Database(file);
    return { all: (sql) => db.prepare(sql).all(), close: () => db.close(), driver: 'better-sqlite3' };
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND') {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(file);
      return { all: (sql) => db.prepare(sql).all(), close: () => db.close(), driver: 'node:sqlite' };
    }
    throw err;
  }
}

const quote = (name) => '"' + String(name).replace(/"/g, '""') + '"';
const ident = (name) => String(name).replace(/[^A-Za-z0-9_]/g, '_');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function readTable(db, table) {
  const columns = db.all(`PRAGMA table_info(${quote(table)})`);
  const fks = db.all(`PRAGMA foreign_key_list(${quote(table)})`);
  const indexes = db.all(`PRAGMA index_list(${quote(table)})`);

  const unique = new Set();
  for (const index of indexes) {
    if (!index.unique || index.origin === 'pk') continue;
    const cols = db.all(`PRAGMA index_info(${quote(index.name)})`);
    if (cols.length === 1) unique.add(cols[0].name);
  }

  const fkColumns = new Set(fks.map((fk) => fk.from));

  let rows = 0;
  try { rows = db.all(`SELECT COUNT(*) AS n FROM ${quote(table)}`)[0].n; } catch { rows = 0; }

  return {
    name: table,
    rows,
    columns: columns.map((c) => {
      const marks = [];
      if (c.pk) marks.push('PK');
      if (fkColumns.has(c.name)) marks.push('FK');
      if (!c.pk && unique.has(c.name)) marks.push('UK');
      return { name: c.name, type: (c.type || '').toUpperCase().replace(/\s+/g, '') || 'ANY', marks };
    }),
    unique: new Set([...unique, ...columns.filter((c) => c.pk).map((c) => c.name)]),
    fks,
  };
}

function relationPairs(tables) {
  const pairs = [];
  for (const table of tables) {
    const groups = new Map();
    for (const fk of table.fks) {
      if (!groups.has(fk.id)) groups.set(fk.id, { parent: fk.table, cols: [] });
      groups.get(fk.id).cols.push(fk.from);
    }
    for (const { parent, cols } of groups.values()) {
      const oneToOne = cols.length === 1 && table.unique.has(cols[0]);
      pairs.push({ parent, child: table.name, cols, oneToOne });
    }
  }
  return pairs.sort((a, b) => (a.child + a.parent).localeCompare(b.child + b.parent));
}

function mermaid(tables, pairs) {
  const out = ['erDiagram'];
  for (const table of tables) {
    out.push(`  ${ident(table.name)} {`);
    for (const column of table.columns) {
      const tail = column.marks.length ? ' ' + column.marks.join(', ') : '';
      out.push(`    ${column.type} ${ident(column.name)}${tail}`);
    }
    out.push('  }');
  }
  for (const pair of pairs) {
    out.push(`  ${ident(pair.parent)} ||--${pair.oneToOne ? 'o|' : 'o{'} ${ident(pair.child)} : "${pair.cols.join(', ')}"`);
  }
  return out.join('\n') + '\n';
}

/* ---------- SVG ---------- */

const BOX_W = 300;
const HEAD_H = 36;
const LINE_H = 19;
const PAD = 40;
const GAP_X = 140;
const GAP_Y = 44;

function svg(tables, pairs, summary) {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const depth = new Map();
  const visit = (table, stack) => {
    if (depth.has(table.name)) return depth.get(table.name);
    if (stack.has(table.name)) return 0;
    stack.add(table.name);
    let d = 0;
    for (const fk of table.fks) {
      const parent = byName.get(fk.table);
      if (!parent || parent.name === table.name) continue;
      d = Math.max(d, visit(parent, stack) + 1);
    }
    stack.delete(table.name);
    depth.set(table.name, d);
    return d;
  };
  for (const table of tables) visit(table, new Set());

  const layers = [];
  for (const table of tables) {
    const d = depth.get(table.name) || 0;
    (layers[d] = layers[d] || []).push(table);
  }

  const box = new Map();
  let width = 0;
  let height = 0;
  layers.forEach((layer, index) => {
    if (!layer) return;
    layer.sort((a, b) => a.name.localeCompare(b.name));
    const x = PAD + index * (BOX_W + GAP_X);
    let y = PAD;
    for (const table of layer) {
      const h = HEAD_H + table.columns.length * LINE_H + 14;
      box.set(table.name, { x, y, h, w: BOX_W });
      y += h + GAP_Y;
    }
    width = Math.max(width, x + BOX_W);
    height = Math.max(height, y - GAP_Y);
  });
  width += PAD;
  height += PAD + 34;

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Manrope, Segoe UI, Helvetica, Arial, sans-serif">`);
  parts.push(`<rect width="${width}" height="${height}" fill="#fffdf9"/>`);
  parts.push('<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8c7568"/></marker></defs>');

  parts.push('<g stroke="#8c7568" stroke-width="1.2" fill="none" opacity="0.85">');
  for (const pair of pairs) {
    const parent = box.get(pair.parent);
    const child = box.get(pair.child);
    if (!parent || !child) continue;
    const py = parent.y + HEAD_H / 2 + 6;
    const cy = child.y + HEAD_H / 2 + 6;
    if (child.x > parent.x) {
      const x1 = parent.x + parent.w;
      const x2 = child.x;
      const mid = x1 + (x2 - x1) / 2;
      parts.push(`<path d="M ${x1} ${py} C ${mid} ${py}, ${mid} ${cy}, ${x2} ${cy}" marker-end="url(#arrow)"/>`);
    } else if (child.x < parent.x) {
      const x1 = parent.x;
      const x2 = child.x + child.w;
      const mid = x1 + (x2 - x1) / 2;
      parts.push(`<path d="M ${x1} ${py} C ${mid} ${py}, ${mid} ${cy}, ${x2} ${cy}" marker-end="url(#arrow)"/>`);
    } else {
      const y1 = parent.y + parent.h;
      const y2 = child.y;
      const mid = y1 + (y2 - y1) / 2;
      const x1 = parent.x + parent.w / 2;
      parts.push(`<path d="M ${x1} ${y1} C ${x1} ${mid}, ${x1} ${mid}, ${x1} ${y2}" marker-end="url(#arrow)"/>`);
    }
  }
  parts.push('</g>');

  for (const table of tables) {
    const b = box.get(table.name);
    parts.push(`<g><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="#ffffff" stroke="#d8c7b4" stroke-width="1.2"/>`);
    parts.push(`<path d="M ${b.x} ${b.y + HEAD_H} h ${b.w} v -${HEAD_H - 10} a 10 10 0 0 0 -10 -10 h -${b.w - 20} a 10 10 0 0 0 -10 10 z" fill="#f3e7d6"/>`);
    parts.push(`<text x="${b.x + 14}" y="${b.y + 24}" font-size="15" font-weight="600" fill="#3a1710">${esc(table.name)}</text>`);
    const count = `${table.rows} row${table.rows === 1 ? '' : 's'}`;
    parts.push(`<text x="${b.x + b.w - 14}" y="${b.y + 24}" font-size="11" fill="#a08a7b" text-anchor="end">${count}</text>`);
    table.columns.forEach((column, i) => {
      const y = b.y + HEAD_H + 16 + i * LINE_H;
      parts.push(`<text x="${b.x + 14}" y="${y}" font-size="10.5" fill="#b39d8c">${esc(column.type)}</text>`);
      parts.push(`<text x="${b.x + 96}" y="${y}" font-size="12" fill="#3a1710">${esc(column.name)}</text>`);
      if (column.marks.length) {
        parts.push(`<text x="${b.x + b.w - 12}" y="${y}" font-size="9.5" fill="#a8703a" text-anchor="end">${column.marks.join(' ')}</text>`);
      }
    });
    parts.push('</g>');
  }

  parts.push(`<text x="${PAD}" y="${height - 16}" font-size="11.5" fill="#8c7568">${esc(path.basename(DB_FILE))} — ${esc(summary)} — ${esc(new Date().toISOString())}</text>`);
  parts.push('</svg>');
  return parts.join('\n') + '\n';
}

/* ---------- main ---------- */

if (!fs.existsSync(DB_FILE)) {
  console.error('Database not found:', DB_FILE);
  console.error('Set COFFEESPOT_DB to the file the app uses, or run migrations first.');
  process.exit(1);
}

const db = open(DB_FILE);
const master = db.all("SELECT type, name FROM sqlite_master WHERE type IN ('table','view','index','trigger') AND name NOT LIKE 'sqlite_%'");
const names = master.filter((r) => r.type === 'table').map((r) => r.name).sort();
if (!names.length) {
  console.error('No tables in', DB_FILE, '— nothing to draw.');
  db.close();
  process.exit(1);
}

const tables = names.map((name) => readTable(db, name));
const counts = {
  tables: tables.length,
  views: master.filter((r) => r.type === 'view').length,
  indexes: master.filter((r) => r.type === 'index').length,
  triggers: master.filter((r) => r.type === 'trigger').length,
  fks: tables.reduce((sum, t) => sum + t.fks.length, 0),
};
db.close();

const pairs = relationPairs(tables);
const summary = `${counts.tables} tables, ${counts.views} view(s), ${counts.indexes} index(es), ${counts.triggers} trigger(s), ${counts.fks} foreign key(s).`;
const diagram = mermaid(tables, pairs);
const picture = svg(tables, pairs, summary);

const markdown = [
  '# coffeespot.db — ER diagram',
  '',
  summary,
  `Generated ${new Date().toISOString()} by scripts/er-diagram.js from ${DB_FILE}.`,
  '',
  'Preview: open this file and press Ctrl+Shift+V. Picture: [coffeespot-er.svg](coffeespot-er.svg).',
  '',
  '```mermaid',
  diagram.trimEnd(),
  '```',
  '',
  '## Tables',
  '',
  '| Table | Rows | Columns |',
  '| --- | ---: | ---: |',
  ...tables.map((t) => `| ${t.name} | ${t.rows} | ${t.columns.length} |`),
  '',
].join('\n');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'coffeespot-er.mmd'), diagram);
fs.writeFileSync(path.join(OUT_DIR, 'coffeespot-er.svg'), picture);
fs.writeFileSync(path.join(OUT_DIR, 'coffeespot-er.md'), markdown);

console.log('Database :', DB_FILE);
console.log('Schema   :', summary);
console.log('Wrote    :', path.join(OUT_DIR, 'coffeespot-er.mmd'));
console.log('Wrote    :', path.join(OUT_DIR, 'coffeespot-er.svg'));
console.log('Wrote    :', path.join(OUT_DIR, 'coffeespot-er.md'));
console.log('View it  : open docs/coffeespot-er.md and press Ctrl+Shift+V, or click docs/coffeespot-er.svg.');