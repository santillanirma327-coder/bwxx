const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const directory = path.resolve(__dirname, '../data/runtime-verification/reference');
const number = value => value && typeof value === 'object'
  ? value.m_highInt * 4294967296 + value.m_lowInt : Number(value);
const read = file => {
  const raw = fs.readFileSync(path.join(directory, file));
  const evidence = JSON.parse(raw);
  assert.equal(evidence.identity.zoneId, 40);
  assert.equal(evidence.identity.roleName, '八月的风');
  const battle = evidence.result.packets
    ? evidence.result.packets.find(p => String(p.cmd) === '14002').data : evidence.result;
  return { file, sha256: crypto.createHash('sha256').update(raw).digest('hex'), battle };
};
const arena = read('arena-replay.json');
const dungeon = read('dungeon-100-replay.json');
function plays(battle) {
  return battle.round_list.flatMap(round => round.skill_action_list.flatMap(action => action.skill_play_list));
}
assert.ok(arena.battle.role_list[0].hero_list.some(hero => hero.anger === 8));
const actor = arena.battle.role_list[0].hero_list.find(hero => hero.anger === 8);
const firstCost = plays(arena.battle).filter(p => p.self_group === 1 && p.self_id === actor.id)
  .flatMap(p => p.self_change_effs).find(e => e.key === 9 && number(e.val) < 0);
assert.equal(number(firstCost.val), -4);
assert.equal(actor.anger + number(firstCost.val), 4);
const baseEffects = plays(dungeon.battle).flatMap(p => p.self_change_effs).filter(e => e.key === 9);
assert.ok(baseEffects.some(e => number(e.val) === 2));
assert.ok(baseEffects.some(e => number(e.val) === -4));
assert.ok(baseEffects.every(e => [2, -4].includes(number(e.val))));
const maChao = dungeon.battle.role_list[0].hero_list.find(hero => hero.base_id === 205040);
const stat = dungeon.battle.hero_stat.find(hero => hero.group === 1 && hero.id === maChao.id);
assert.equal(stat.add_anger, 0);
assert.equal(stat.dec_anger, 0);
assert.ok(plays(dungeon.battle).some(p => p.self_group === 1 && p.self_id === maChao.id && p.self_change_effs.some(e => e.key === 9)));
const report = {
  checkedAt: new Date().toISOString(), authorizedReader: '八月的风',
  sources: [arena, dungeon].map(({ file, sha256, battle }) => ({ file, sha256, author: battle.role_list[0].name, rounds: battle.round_list.length })),
  verified: { overflow: true, skillCost: 4, normalGain: 2, baseEffectKey: 9, extraEffectKey: 4, baseChangesExcludedFromExtraStats: true },
};
fs.writeFileSync(path.join(directory, 'verified-rules.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
