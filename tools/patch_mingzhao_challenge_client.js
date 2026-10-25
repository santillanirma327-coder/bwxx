/** Credential-open notifications share EVT6 with challenge details in the original client. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const begin = '/* BWXX_MINGZHAO_CHALLENGE_EVENT_BEGIN */', end = '/* BWXX_MINGZHAO_CHALLENGE_EVENT_END */';
const patch = `
${begin}
(function () {
  if (typeof SymbolChallUi === 'undefined') return;
  var init = SymbolChallUi.prototype.initView;
  SymbolChallUi.prototype.initView = function (event) {
    var raw = event && event.getDataArray && event.getDataArray()[0];
    var detail = raw && raw.cond_list ? raw.dt : raw;
    if (!detail || !Array.isArray(detail.award) || !Array.isArray(detail.enemy_index_list) || detail.enemy_index_list.length < 2) return;
    return init.apply(this, arguments);
  };
})();
${end}
`;
for (const relative of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const file = path.join(root, relative); if (!fs.existsSync(file)) continue;
  let source = fs.readFileSync(file, 'utf8'), start = source.indexOf(begin);
  if (start >= 0) {
    const finish = source.indexOf(end, start); if (finish < 0) throw Error('Incomplete Mingzhao challenge event patch');
    source = source.slice(0, start).trimEnd() + source.slice(finish + end.length);
  }
  fs.writeFileSync(file, source.trimEnd() + '\n' + patch);
  console.log('Mingzhao challenge event patched: ' + relative);
}
