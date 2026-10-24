/** Align the native friendship button's claim limit with the verified 8827 rule. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const begin = '/* BWXX_FRIEND_FIX_BEGIN */', end = '/* BWXX_FRIEND_FIX_END */';
const patch = `
${begin}
FriendConst.GET_VIGOR_MAX_NUM = 50;
// Original BWXX function sends 11802 (list query) rather than the signature mutation.
FriendCtrl.prototype.send11803Msg = function (signature) {
  NetMgr.gInst().sendMsg(NProtoNum.S11803, { signature: signature });
};
(function () {
  var show = FriendUi.prototype.onShow, hide = FriendUi.prototype.onHide, destroy = FriendUi.prototype.onDestroy;
  function balance() {
    var role = RoleCtrl.gInst().getRoleInfo();
    if (role && this.cp4) this.cp4.text = String(role.energy);
  }
  function detach(view) {
    var model = RoleCtrl.gInst().getCurlModel();
    model.removeEventListener(GlobalConst.update_role_attribute, balance, view);
    model.removeEventListener(GlobalConst.update_role_data, balance, view);
  }
  FriendUi.prototype.onShow = function () {
    show.apply(this, arguments);
    detach(this);
    var model = RoleCtrl.gInst().getCurlModel();
    model.addEventListener(GlobalConst.update_role_attribute, balance, this);
    model.addEventListener(GlobalConst.update_role_data, balance, this);
    balance.call(this);
  };
  FriendUi.prototype.onHide = function () { detach(this); return hide.apply(this, arguments); };
  FriendUi.prototype.onDestroy = function () { detach(this); return destroy.apply(this, arguments); };
})();
${end}
`;
for (const relative of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) continue;
  let source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf(begin);
  if (start >= 0) {
    const finish = source.indexOf(end, start);
    if (finish < 0) throw new Error('Incomplete friendship patch in ' + relative);
    source = source.slice(0, start).trimEnd() + source.slice(finish + end.length);
  }
  fs.writeFileSync(file, source.trimEnd() + '\n' + patch);
  console.log('Friend UI patched: ' + relative);
}
