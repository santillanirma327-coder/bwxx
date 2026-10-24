#!/usr/bin/env node
/**
 * 检查技能特效资源是否齐备（决定战斗动画能不能真的播出来）。
 * 技能特效是按 effect_data 的 id 命名的，客户端用 atk_eft_group / hit_eft_group 去查。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));

const effect = read('effect_data');
console.log('effect_data sheets:', Object.keys(effect).join(', '));
for (const k of Object.keys(effect)) {
  const sh = effect[k];
  const ks = Object.keys(sh);
  console.log(` sheet ${k}: ${ks.length} 行, 字段=${Object.keys(sh[ks[0]]).join(',')}`);
  console.log('   样例:', JSON.stringify(sh[ks[0]]).slice(0, 300));
}

const skill = read('skill_data').skillData;
const heroBase = read('hero_data').heroBase;

// 取几个初始武将的技能
const heroIds = [101010, 201010, 301010, 401010, 105010];
console.log('\n=== 初始武将技能特效资源检查 ===');
const version = JSON.parse(fs.readFileSync(path.join(root, 'apk_src/assets/game/resource/1_01.92_version.json'), 'utf8'));
const patchDir = path.join(root, 'server/data/client_patch');
const apkDir = path.join(root, 'apk_src/assets/game');

function findLocal(logical) {
  // version.json: 逻辑名 -> 哈希文件名；可能在 config/ 或 assets/ 或其它目录
  const hash = version[logical];
  if (!hash) return { found: false, why: 'version.json 无此逻辑名' };
  for (const sub of ['resource/config', 'resource/assets', 'resource/effect', '']) {
    for (const base of [patchDir, apkDir]) {
      for (const ext of ['.json', '.png']) {
        const p = path.join(base, sub, hash + ext);
        if (fs.existsSync(p)) return { found: true, path: p.replace(root + '\\', ''), size: fs.statSync(p).size };
      }
    }
  }
  return { found: false, why: `version.json 有(${hash}) 但本地没有文件` };
}

for (const hid of heroIds) {
  const h = heroBase[String(hid)];
  if (!h) continue;
  for (const [label, sid] of [['普攻', h.normal_skill], ['怒气', h.anger_skill]]) {
    const s = skill[String(sid)];
    if (!s) continue;
    console.log(`\n${h.name}(${hid}) ${label} 技能 ${sid} "${s.name}" act=${s.skill_act} eft: atk=${s.atk_eft_group} hit=${s.hit_eft_group}`);
    for (const [tag, group] of [['atk', s.atk_eft_group], ['hit', s.hit_eft_group]]) {
      if (!group) continue;
      // effect_data 的键就是特效 id
      const rows = Object.keys(effect).map((k) => effect[k]).filter((sh) => sh[String(group)]);
      if (rows.length === 0) console.log(`   ${tag} 特效 ${group}: effect_data 里没有这一行`);
      else console.log(`   ${tag} 特效 ${group}: effect_data = ${JSON.stringify(rows[0][String(group)]).slice(0, 200)}`);
    }
  }
}
