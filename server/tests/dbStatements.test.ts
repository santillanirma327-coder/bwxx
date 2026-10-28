import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';

test('compiled statements rebind parameters and observe updates, rollback and schema changes', t => {
  const db = new Db(':memory:'); t.after(() => db.close());
  db.raw.exec('CREATE TABLE statement_probe (id INTEGER PRIMARY KEY, v TEXT)');
  const insert = 'INSERT INTO statement_probe VALUES (?, ?)';
  db.run(insert, 1, 'first'); db.run(insert, 2, 'second');
  const read = 'SELECT * FROM statement_probe WHERE id = ?';
  assert.equal(db.get<any>(read, 1)?.v, 'first');
  assert.equal(db.get<any>(read, 2)?.v, 'second');
  assert.equal(db.get(read, 3), undefined);
  assert.throws(() => db.tx(() => {
    db.run('UPDATE statement_probe SET v = ? WHERE id = ?', 'temporary', 1);
    assert.equal(db.get<any>(read, 1)?.v, 'temporary');
    throw Error('rollback probe');
  }), /rollback probe/);
  assert.equal(db.get<any>(read, 1)?.v, 'first');
  db.raw.exec('ALTER TABLE statement_probe ADD COLUMN extra INTEGER DEFAULT 7');
  assert.equal(db.get<any>(read, 1)?.extra, 7);
  assert.throws(() => db.run(insert, 1, 'duplicate'));
  assert.equal(db.get<any>(read, 1)?.v, 'first');
  assert.equal(db.all(read, 2).length, 1);
});

test('statement reuse is bounded and isolated to each database connection', t => {
  const a = new Db(':memory:'), b = new Db(':memory:');
  t.after(() => { a.close(); b.close(); });
  let prepares = 0;
  const prepare = a.raw.prepare.bind(a.raw);
  a.raw.prepare = sql => { prepares++; return prepare(sql); };
  for (let i = 0; i < 20; i++) assert.equal(a.get<any>('SELECT ? AS v', i)?.v, i);
  assert.equal(prepares, 1);
  for (let i = 0; i < 300; i++) a.get(`SELECT ${i} AS v`);
  a.get('SELECT ? AS v', 21);
  assert.equal(prepares, 302, 'evicted query is prepared again');
  a.raw.exec('CREATE TABLE local_only (v INTEGER)');
  a.run('INSERT INTO local_only VALUES (?)', 8);
  assert.throws(() => b.get('SELECT * FROM local_only'), /no such table/);
  assert.equal(a.get<any>('SELECT * FROM local_only')?.v, 8);
});
