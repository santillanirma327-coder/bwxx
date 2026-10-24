#!/usr/bin/env node
/** 老包 vs 我们：全面盘点有没有独家内容（协议/配置表/资源/文案） */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const scanDir = path.join(ROOT, 'build/_scan');

function load(tag) {
  const d = fs.readdirSync(scanDir).find((x) => x.startsWith(tag));
  if (!d) return null;
  const dir = path.join(scanDir, d);
  const f = fs.readdirSync(dir).find((x) => x.endsWith('.js'));
  return { dir, file: path.join(dir, f), text: fs.readFileSync(path.join(dir, f), 'utf8') };
}

const ours = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const old = load('8f44a59c');
console.log(`我们 ${(ours.length / 1024 / 1024).toFixed(2)}MB  /  1.00.87 ${(old.text.length / 1024 / 1024).toFixed(2)}MB`);

/** ① 配置表名：形如 xxx_data_json */
const confRe = /([a-z0-9_]+)_json/g;
const confOurs = new Set();
const confOld = new Set();
for (const m of ours.matchAll(confRe)) confOurs.add(m[1]);
for (const m of old.text.matchAll(confRe)) confOld.add(m[1]);
const confOnlyOld = [...confOld].filter((x) => !confOurs.has(x)).sort();
console.log(`\n① 配置表引用: 我们 ${confOurs.size} 个 / 1.00.87 ${confOld.size} 个`);
console.log(`   1.00.87 独有: ${confOnlyOld.length} 个`);
if (confOnlyOld.length) console.log(`   ${confOnlyOld.join(' ')}`);

/** ② UI 皮肤（vSkName = "xxx/yyy.exml"） */
const skinRe = /vSkName\s*[:=]\s*"([^"]+\.exml)"/g;
const skinOurs = new Set();
const skinOld = new Set();
for (const m of ours.matchAll(skinRe)) skinOurs.add(m[1]);
for (const m of old.text.matchAll(skinRe)) skinOld.add(m[1]);
const skinOnlyOld = [...skinOld].filter((x) => !skinOurs.has(x)).sort();
console.log(`\n② UI 皮肤: 我们 ${skinOurs.size} 个 / 1.00.87 ${skinOld.size} 个`);
console.log(`   1.00.87 独有: ${skinOnlyOld.length} 个`);
if (skinOnlyOld.length) console.log(`   ${skinOnlyOld.slice(0, 30).join('\n   ')}`);

/** ③ 协议号 */
const codeRe = /\b(\d{4,5}):\[\{name:"/g;
const codeOurs = new Set();
const codeOld = new Set();
for (const m of ours.matchAll(codeRe)) codeOurs.add(m[1]);
for (const m of old.text.matchAll(codeRe)) codeOld.add(m[1]);
const codeOnlyOld = [...codeOld].filter((x) => !codeOurs.has(x)).sort();
console.log(`\n③ 协议: 我们 ${codeOurs.size} / 1.00.87 ${codeOld.size}`);
console.log(`   1.00.87 独有: ${codeOnlyOld.length} 个  ${codeOnlyOld.join(' ')}`);

/** ④ 文案（中文串）—— 老包有而我们没有的 */
const zhRe = /[\u4e00-\u9fff]{2,}/g;
const zhOurs = new Set();
const zhOld = new Set();
for (const m of ours.matchAll(zhRe)) zhOurs.add(m[0]);
for (const m of old.text.matchAll(zhRe)) zhOld.add(m[0]);
const zhOnlyOld = [...zhOld].filter((x) => !zhOurs.has(x));
console.log(`\n④ 中文文案: 我们 ${zhOurs.size} / 1.00.87 ${zhOld.size}`);
console.log(`   1.00.87 独有: ${zhOnlyOld.length} 条`);
fs.writeFileSync(path.join(scanDir, '_zh_only_old.json'), JSON.stringify(zhOnlyOld, null, 1));
console.log(`   已存 build/_scan/_zh_only_old.json`);
/** 挑出像玩法名的（长度 2~8，含关键词） */
const kw = /军团|副本|秘境|皇陵|九州|天赋|神兵|锦囊|战法|玉石|夜市|集市|宴会|护卫|守卫|争霸|竞技|联赛|远征|演武|试炼|爬塔|夺宝|寻宝/;
const interesting = zhOnlyOld.filter((x) => x.length <= 10 && kw.test(x));
console.log(`   含玩法关键词的 ${interesting.length} 条: ${interesting.slice(0, 40).join(' / ')}`);
