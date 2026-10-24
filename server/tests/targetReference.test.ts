import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickTargets, parseSkillForTest } from '../src/game/services/battle.ts';

// Recorded via the authorized role: reference/dungeon-100-replay.json, rounds 1, 2, 4, 5, 8.
function targets(casterPos: number, desc: string, hpByPos: Record<number, number>) {
  const units = Object.entries(hpByPos).map(([pos, hp]) => ({ id: Number(pos), pos: Number(pos), hp, hp_max: 300000 }));
  return pickTargets({ pos: casterPos } as any, units as any, parseSkillForTest(desc),
    new Map(units.map(u => [u.id, u.hp]))).map(u => u.pos);
}

test('reference front row blocks default single and column attacks', () => {
  assert.deepEqual(targets(4, '攻击敌方单体，对其造成90%法术伤害',
    { 1: 186507, 2: 186507, 3: 186507, 4: 186507, 5: 186507, 6: 186507 }), [1]);
  assert.deepEqual(targets(3, '攻击敌方单体，对其造成95%物理伤害',
    { 1: 226119, 2: 48817, 3: 0, 4: 71363, 5: 158960, 6: 112973 }), [2]);
  assert.deepEqual(targets(1, '攻击敌方纵排，对其造成60%物理伤害',
    { 1: 0, 2: 125858, 3: 164481, 4: 9389, 5: 86207, 6: 186507 }), [2, 5]);
  assert.deepEqual(targets(1, '攻击敌方纵排，对其造成60%物理伤害', { 3: 47695, 6: 22961 }), [3, 6]);
});

test('explicit back row targets and empty front row fallback remain available', () => {
  assert.deepEqual(targets(5, '攻击敌方后排单体，对其造成90%法术伤害',
    { 2: 15103, 3: 142992, 4: 9389, 6: 186507 }), [4]);
  assert.deepEqual(targets(2, '攻击敌方单体，对其造成100%物理伤害', { 4: 100, 5: 200, 6: 50 }), [5]);
  assert.deepEqual(targets(2, '攻击敌方后排单体，对其造成100%物理伤害', { 1: 100, 2: 200, 3: 50 }), [2]);
});
