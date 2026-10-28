import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameData } from '../src/data/configLoader.ts';
import { titleAttrBonus } from '../src/game/services/titleAttributes.ts';
import { weaponAttrOf } from '../src/game/services/fighting.ts';

function titleFixture(save: any) {
  let now = 100, scans = 0, clockReads = 0;
  const rows: any[] = [{ id: 3000001, attr: { 111: '200', 112: 1000, 113: 40, 114: 50, 77: 150, bad: 9 } }];
  const player: any = { read: () => save, now: () => { clockReads++; return now; } };
  const data = { records: () => { scans++; return rows; } } as unknown as GameData;
  return { rows, data, player, value: () => titleAttrBonus(player, data), scans: () => scans, clockReads: () => clockReads, setNow: (value: number) => { now = value; } };
}

test('missing or plain empty title ownership reads no configuration rows and still uses the source clock', () => {
  for (const save of [undefined, {}, { owned: {} }, { owned: Object.create(null) }]) {
    const f = titleFixture(save), first = f.value(), second = f.value();
    assert.equal(first.size, 0); assert.equal(second.size, 0); assert.notEqual(first, second);
    assert.equal(f.scans(), 0); assert.equal(f.clockReads(), 2);
  }
});

test('new title ownership, expiry and in-place configuration edits are visible on each calculation', () => {
  const save: any = { owned: {} }, f = titleFixture(save);
  assert.equal(f.value().size, 0);
  save.owned[3000001] = { expire: 101, permanent: false };
  assert.deepEqual(f.value(), new Map([[13, 200], [11, 1000], [29, 40], [30, 50], [77, 150]]));
  f.rows[0].attr[111] = 250; assert.equal(f.value().get(13), 250);
  f.setNow(101); assert.equal(f.value().size, 0);
  save.owned[3000001].permanent = true; assert.equal(f.value().get(13), 250);
  f.rows.splice(0, 1, { id: 3000001, attr: { 111: 300 } });
  assert.deepEqual(f.value(), new Map([[13, 300]]));
});

test('non-enumerable and inherited legacy title ownership keeps its original lookup behavior', () => {
  const record = { expire: 101, permanent: false };
  const inherited = Object.create({ 3000001: record }), hidden = {};
  Object.defineProperty(hidden, '3000001', { value: record, enumerable: false });
  for (const owned of [inherited, hidden]) {
    const f = titleFixture({ owned }); assert.equal(f.value().get(13), 200); assert.equal(f.scans(), 1);
  }
});

test('legacy empty and malformed title containers keep returning no attributes without rewriting them', () => {
  for (const owned of [null, false, 0, 1, '', 'legacy', [], { unknown: { permanent: true } }]) {
    const save = { owned }, before = structuredClone(save), f = titleFixture(save);
    assert.equal(f.value().size, 0); assert.deepEqual(save, before);
  }
});

function weaponFixture() {
  let scans = 0;
  const real: any[] = [{ weapon_id: 101 }];
  const items: Record<number, any> = { 101: { attr: { 11: '1000', 13: 100 } }, 201: { attr: { 13: 9 } } };
  const strengthen: Record<number, any> = { 5: { attr: { 11: 3000, 13: 200 } } };
  const data = { records: () => { scans++; return real; }, findRecord: (_name: string, id: number) => items[id],
    record: (_name: string, _sheet: string, level: number) => strengthen[level] } as unknown as GameData;
  return { data, real, items, strengthen, scans: () => scans };
}

test('empty weapon lists return fresh empty attributes without building the real-weapon table', () => {
  const f = weaponFixture(), first = weaponAttrOf(f.data, []), second = weaponAttrOf(f.data, []);
  assert.deepEqual(first, {}); assert.deepEqual(second, {}); assert.notEqual(first, second);
  for (const invalid of [null, undefined, {}, 'weapon']) assert.deepEqual(weaponAttrOf(f.data, invalid), {});
  assert.equal(f.scans(), 0);
});

test('genuine weapon base and strengthening attributes retain exact numeric sums without mutating equipment', () => {
  const f = weaponFixture(), list = [{ base_id: 101, lev: 5 }, { base_id: 201, lev: 100 }], before = structuredClone(list);
  assert.deepEqual(weaponAttrOf(f.data, list), { 11: 4000, 13: 309 }); assert.deepEqual(list, before);
  assert.deepEqual(weaponAttrOf(f.data, [{ base_id: 101, lev: 0 }]), { 11: 1000, 13: 100 });
});

test('ordinary items and invalid weapon entries cannot borrow genuine strengthening attributes', () => {
  const f = weaponFixture();
  assert.deepEqual(weaponAttrOf(f.data, [null, {}, { base_id: 0 }, { base_id: 999, lev: 5 }, { base_id: 201, lev: 5 }]), { 13: 9 });
});

test('equipping after an empty read and changing weapon configuration never reuse an old classification', () => {
  const f = weaponFixture(), list: any[] = [];
  assert.deepEqual(weaponAttrOf(f.data, list), {});
  list.push({ base_id: 101, lev: 5 }); assert.deepEqual(weaponAttrOf(f.data, list), { 11: 4000, 13: 300 });
  f.real.splice(0); assert.deepEqual(weaponAttrOf(f.data, list), { 11: 1000, 13: 100 });
  f.real.push({ weapon_id: 101 }); f.strengthen[5].attr[13] = 250;
  assert.deepEqual(weaponAttrOf(f.data, list), { 11: 4000, 13: 350 });
});
