/** Request the real rank data after the cold view has installed its event listeners. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const begin = '/* BWXX_MINGZHAO_RANK_READY_BEGIN */', end = '/* BWXX_MINGZHAO_RANK_READY_END */';
const patch = `
${begin}
(function () {
  if (typeof SymbolRankUI === 'undefined' || typeof SymbolCtrl === 'undefined') return;
  var created = SymbolRankUI.prototype.childrenCreated;
  SymbolRankUI.prototype.childrenCreated = function () {
    var result = created.apply(this, arguments);
    SymbolCtrl.gInst().cs11154();
    return result;
  };
})();
${end}
`;
for (const relative of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const file = path.join(root, relative); if (!fs.existsSync(file)) continue;
  let source = fs.readFileSync(file, 'utf8'), start = source.indexOf(begin);
  if (start >= 0) {
    const finish = source.indexOf(end, start); if (finish < 0) throw Error('Incomplete Mingzhao rank readiness patch');
    source = source.slice(0, start).trimEnd() + source.slice(finish + end.length);
  }
  fs.writeFileSync(file, source.trimEnd() + '\n' + patch);
  console.log('Mingzhao rank readiness patched: ' + relative);
}
