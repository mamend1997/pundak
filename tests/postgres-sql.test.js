const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL ||= 'postgresql://localhost/pundak_test';
const { toPostgresSql } = require('../server');

test('converts SQLite placeholders to PostgreSQL parameters', () => {
  assert.equal(
    toPostgresSql('SELECT * FROM accounts WHERE username = ? AND id = ?'),
    'SELECT * FROM accounts WHERE username = $1 AND id = $2'
  );
});

test('converts SQLite autoincrement columns and ignored inserts', () => {
  assert.equal(
    toPostgresSql('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT)'),
    'CREATE TABLE items (id SERIAL PRIMARY KEY)'
  );
  assert.equal(
    toPostgresSql('INSERT OR IGNORE INTO items (id) VALUES (?)'),
    'INSERT INTO items (id) VALUES ($1) ON CONFLICT DO NOTHING'
  );
});
