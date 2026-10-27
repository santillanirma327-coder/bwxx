/** Keep worn animal-soul references out of the original generic hero material chooser. */
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const before = 'return i=i||1==t.lock_status||1==t.replace_status||1==t.arena_status||t.isDgn', after = before + '||t.asEId>0';
for (const rel of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
 const file = path.join(root, rel); let source = fs.readFileSync(file, 'utf8');
 if (!source.includes(after)) { if (source.split(before).length !== 2) throw Error('Unexpected original hero material lock'); source = source.replace(before, after); }
 source = source.split('\n').map(line => line.includes(after) ? line.trimEnd() : line).join('\n');
 fs.writeFileSync(file, source); console.log('Native animal soul material protection: ' + rel);
}
