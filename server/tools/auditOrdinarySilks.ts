// Configuration wiring audit only; this does not prove battle timing or original-server parity.
import assert from 'node:assert/strict';
import { GameData } from '../src/data/configLoader.ts';
import { silkEffectsOf } from '../src/game/services/jinnangSkills.ts';

const data = new GameData('data/config');
const empty = silkEffectsOf(data, []);
const rows: { id: number; contexts: number; fields: string[] }[] = [];
let contexts = 0;
for (const [key, row] of Object.entries(data.sheet<any>('hero_jinnang_data', 'infoBase'))) {
  if (Number(row.type) !== 1) continue;
  const id = Number(key), limits = Object.values(row.limit ?? {}).map(Number);
  const heroes = limits.length ? limits : [undefined];
  let fields: string[] = [];
  for (const hero of heroes) {
    const effect = silkEffectsOf(data, [{ base_id: id }], hero, 100);
    fields = (Object.keys(effect) as (keyof typeof effect)[])
      .filter(field => JSON.stringify(effect[field]) !== JSON.stringify(empty[field]));
    assert.ok(fields.length, `Ordinary silk ${id} has no effect for allowed hero ${hero ?? 'any'}`);
    assert.deepEqual(silkEffectsOf(data, [{ base_id: id }, { base_id: id }], hero, 100), effect, `Duplicate ${id} stacks`);
    contexts++;
  }
  if (limits.length) {
    const rejected = [105010, 205010, 305010, 405010].find(hero => !limits.includes(hero));
    if (rejected !== undefined) assert.deepEqual(silkEffectsOf(data, [{ base_id: id }], rejected, 100), empty, `Hero ${rejected} may not wear ${id}`);
  }
  rows.push({ id, contexts: heroes.length, fields });
}
assert.ok(rows.length, 'Ordinary silk configuration is missing');
console.log(JSON.stringify({ kind: 'configuration-wiring-only', items: rows.length, allowedContexts: contexts,
  ...(process.argv.includes('--json') ? { rows } : {}), passed: true }));
