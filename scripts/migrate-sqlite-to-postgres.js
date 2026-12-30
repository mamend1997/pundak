const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { initializeDatabase, pool } = require('../server');

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function sqliteAll(database, sql) {
  return new Promise((resolve, reject) => {
    database.all(sql, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

function openSqliteDatabase(filePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, sqlite3.OPEN_READONLY, error => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function closeSqliteDatabase(database) {
  return new Promise((resolve, reject) => {
    database.close(error => error ? reject(error) : resolve());
  });
}

async function getSourceTables(database) {
  const rows = await sqliteAll(database, `SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`);
  return rows.map(row => row.name);
}

async function getForeignKeys(database, tableName) {
  const rows = await sqliteAll(database, `PRAGMA foreign_key_list(${quoteIdentifier(tableName)})`);
  return rows.map(row => row.table);
}

async function orderTablesByDependencies(database, tableNames) {
  const dependencies = new Map();
  for (const tableName of tableNames) {
    dependencies.set(
      tableName,
      new Set((await getForeignKeys(database, tableName)).filter(name => tableNames.includes(name)))
    );
  }

  const ordered = [];
  const remaining = new Set(tableNames);
  while (remaining.size) {
    const ready = [...remaining].filter(tableName =>
      [...dependencies.get(tableName)].every(dependency => !remaining.has(dependency)));
    if (!ready.length) throw new Error('Relasi foreign key antar tabel melingkar; migrasi dihentikan tanpa menulis data.');
    ready.forEach(tableName => {
      remaining.delete(tableName);
      ordered.push(tableName);
    });
  }
  return ordered;
}

async function getTargetTables(client) {
  const result = await client.query(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`);
  return result.rows.map(row => row.table_name);
}

async function getTargetColumns(client, tableName) {
  const result = await client.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`, [tableName]);
  return new Set(result.rows.map(row => row.column_name));
}

async function getSourceColumns(database, tableName) {
  const rows = await sqliteAll(database, `PRAGMA table_info(${quoteIdentifier(tableName)})`);
  return rows;
}

async function copyTable(client, database, tableName, sourceColumns, primaryKeyColumns) {
  const columns = sourceColumns.map(column => quoteIdentifier(column.name));
  const placeholders = sourceColumns.map((column, index) => `$${index + 1}`);
  const insertColumns = columns.join(', ');
  const primaryKey = primaryKeyColumns.map(quoteIdentifier);
  const updateColumns = sourceColumns
    .map(column => column.name)
    .filter(columnName => !primaryKeyColumns.includes(columnName));
  const conflict = primaryKey.length
    ? updateColumns.length
      ? ` ON CONFLICT (${primaryKey.join(', ')}) DO UPDATE SET ${updateColumns.map(columnName =>
        `${quoteIdentifier(columnName)} = EXCLUDED.${quoteIdentifier(columnName)}`).join(', ')}`
      : ` ON CONFLICT (${primaryKey.join(', ')}) DO NOTHING`
    : '';
  const statement = `INSERT INTO ${quoteIdentifier(tableName)} (${insertColumns}) VALUES (${placeholders.join(', ')})${conflict}`;
  const rows = await sqliteAll(database, `SELECT * FROM ${quoteIdentifier(tableName)}`);
  for (const row of rows) {
    await client.query(statement, sourceColumns.map(column => row[column.name]));
  }
  return rows.length;
}

async function synchronizeIdSequence(client, tableName, columnNames) {
  if (!columnNames.has('id')) return;
  const sequenceResult = await client.query(
    'SELECT pg_get_serial_sequence($1, $2) AS sequence_name',
    [tableName, 'id']
  );
  const sequenceName = sequenceResult.rows[0]?.sequence_name;
  if (!sequenceName) return;
  const maximum = await client.query(`SELECT MAX(id) AS maximum FROM ${quoteIdentifier(tableName)}`);
  const currentMaximum = maximum.rows[0].maximum;
  await client.query('SELECT setval($1, $2, $3)', [
    sequenceName,
    currentMaximum == null ? 1 : currentMaximum,
    currentMaximum != null
  ]);
}

async function migrate() {
  const backupPath = String(process.env.SQLITE_BACKUP_PATH || '').trim();
  if (!backupPath) throw new Error('Atur SQLITE_BACKUP_PATH ke backup SQLite yang sudah Anda unduh.');
  const resolvedBackupPath = path.resolve(backupPath);
  if (!fs.existsSync(resolvedBackupPath) || !fs.statSync(resolvedBackupPath).isFile()) {
    throw new Error(`Backup SQLite tidak ditemukan: ${resolvedBackupPath}`);
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL wajib diatur untuk database PostgreSQL tujuan.');

  const database = await openSqliteDatabase(resolvedBackupPath);
  let migrationClient;
  try {
    const sourceTables = await getSourceTables(database);
    if (!sourceTables.length) throw new Error('Backup SQLite tidak berisi tabel aplikasi.');

    const existingTables = await pool.query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`);
    if (existingTables.rowCount) {
      throw new Error('Database PostgreSQL target tidak kosong; migrasi dibatalkan agar data yang ada tidak tertimpa.');
    }

    migrationClient = await pool.connect();
    await migrationClient.query('BEGIN');
    await initializeDatabase(migrationClient);
    const targetTables = await getTargetTables(migrationClient);
    const missingTables = sourceTables.filter(tableName => !targetTables.includes(tableName));
    if (missingTables.length) {
      throw new Error(`Skema target belum memiliki tabel sumber berikut: ${missingTables.join(', ')}`);
    }

    const sourceDetails = new Map();
    for (const tableName of sourceTables) {
      const sourceColumns = await getSourceColumns(database, tableName);
      const targetColumns = await getTargetColumns(migrationClient, tableName);
      const missingColumns = sourceColumns.map(column => column.name).filter(name => !targetColumns.has(name));
      if (missingColumns.length) {
        throw new Error(`Tabel ${tableName} memiliki kolom yang tidak ada di target: ${missingColumns.join(', ')}`);
      }
      sourceDetails.set(tableName, {
        columns: sourceColumns,
        primaryKey: sourceColumns.filter(column => column.pk).sort((left, right) => left.pk - right.pk).map(column => column.name)
      });
    }

    const orderedTables = await orderTablesByDependencies(database, sourceTables);
    const targetIdentifiers = targetTables.map(quoteIdentifier).join(', ');
    if (targetIdentifiers) await migrationClient.query(`TRUNCATE TABLE ${targetIdentifiers} RESTART IDENTITY CASCADE`);

    const counts = [];
    for (const tableName of orderedTables) {
      const details = sourceDetails.get(tableName);
      const copiedRows = await copyTable(migrationClient, database, tableName, details.columns, details.primaryKey);
      await synchronizeIdSequence(
        migrationClient,
        tableName,
        new Set(details.columns.map(column => column.name))
      );
      counts.push(`${tableName}: ${copiedRows}`);
    }

    await migrationClient.query(`INSERT INTO app_state (key, value, updated_at)
      VALUES ('bootstrap-initialized', 'true', CURRENT_TIMESTAMP)
      ON CONFLICT (key) DO NOTHING`);
    await migrationClient.query('COMMIT');
    console.log(`Migrasi berhasil dari ${resolvedBackupPath}`);
    console.log(counts.join('\n'));
  } catch (error) {
    if (migrationClient) {
      try {
        await migrationClient.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Rollback migrasi gagal:', rollbackError.message);
      }
    }
    throw error;
  } finally {
    if (migrationClient) migrationClient.release();
    await closeSqliteDatabase(database);
    await pool.end();
  }
}

migrate().catch(error => {
  console.error('Migrasi SQLite ke PostgreSQL gagal:', error.message);
  process.exitCode = 1;
});
