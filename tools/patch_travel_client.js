/** Apply the same travel UI fixes to the shipped client and isolated acceptance override. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const begin = '/* BWXX_TRAVEL_FIX_BEGIN */', end = '/* BWXX_TRAVEL_FIX_END */';
const patch = String.raw`
/* BWXX_TRAVEL_FIX_BEGIN */
(function () {
  var original = TravelCtrl.prototype.getHeroList;
  TravelCtrl.prototype.getHeroList = function (conditions) {
    var selected = original.call(this, conditions), used = {}, busy = {};
    selected = selected.filter(function (hero) { if (used[hero.id]) return false; used[hero.id] = true; return true; });
    (this.travelInfo.exe_id_list || []).forEach(function (hero) { busy[hero.id] = true; });
    // A star condition and a realm condition may share one hero. Fill the remaining required slots.
    var available = HeroCtrl.gInst().getHeroDataByRealm(0).slice().sort(function (a, b) { return a.star - b.star || a.base_id - b.base_id || a.id - b.id; });
    for (var i = 0; selected.length < conditions.length && i < available.length; i++) {
      var hero = available[i];
      if (!busy[hero.id] && !used[hero.id]) { selected.push(hero); used[hero.id] = true; }
    }
    return selected;
  };
  var changed = TravelItemUi.prototype.dataChanged, destroyed = TravelItemUi.prototype.destory;
  function speedTap(event) {
    // Stop bubbling before an enclosing execute group can issue a second request.
    event.stopImmediatePropagation();
    if (this.info && this.status === 1) TravelCtrl.gInst().send30203(this.info.id);
  }
  TravelItemUi.prototype.dataChanged = function (info) {
    if (this.speedBtn) this.speedBtn.removeEventListener(egret.TouchEvent.TOUCH_TAP, speedTap, this);
    changed.call(this, info);
    if (info && info !== 'release' && this.speedBtn) this.speedBtn.addEventListener(egret.TouchEvent.TOUCH_TAP, speedTap, this);
  };
  TravelItemUi.prototype.destory = function () {
    if (this.speedBtn) this.speedBtn.removeEventListener(egret.TouchEvent.TOUCH_TAP, speedTap, this);
    return destroyed.apply(this, arguments);
  };
})();
/* BWXX_TRAVEL_FIX_END */
`;
for (const relative of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) continue;
  let source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf(begin);
  if (start >= 0) {
    const finish = source.indexOf(end, start);
    if (finish < 0) throw new Error('Incomplete travel patch in ' + relative);
    source = source.slice(0, start).trimEnd() + source.slice(finish + end.length);
  }
  fs.writeFileSync(file, source.trimEnd() + '\n' + patch);
  console.log('Travel UI patched: ' + relative);
}
