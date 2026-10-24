// Preserve packaged art and animations; correct only transformed armature identifiers.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'client/resource/1_01.92_version.json'), 'utf8'));
const repaired = [];
for (const base of [13040010,13040020,13040030,13040040,13040050,13040060,13040070]) {
  const changed = base + 1;
  const hash = manifest[`model/godweapon/${changed}_ske.json`];
  assert.match(hash, /^[a-f0-9]+$/);
  const source = path.join(root, 'resources-merged/assets', hash + '.json');
  const bones = JSON.parse(fs.readFileSync(source, 'utf8'));
  assert.equal(bones.armature.length, 1);
  assert.ok([String(base), String(changed)].includes(bones.armature[0].name));
  bones.name = String(changed);
  bones.armature[0].name = String(changed);
  const destination = path.join(root, 'client/resource/assets', hash + '.json');
  fs.writeFileSync(destination, JSON.stringify(bones) + '\n');
  repaired.push({ changed, hash, source, destination });
}
console.log(JSON.stringify(repaired, null, 2));
