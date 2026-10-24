/**
 * 把客户端补丁里的**音乐**扩展名从 `.m4a` 改成 `.mp3`。
 *
 * ## 为什么
 *
 * 客户端 `SoundMgr.fixMusicUrl` 写死了扩展名：
 * ```js
 * MUSIC_PRE_PATH = "assets/audio/music/"
 * fixMusicUrl = function(e){ return "" + t.MUSIC_PRE_PATH + e + ".m4a" }
 * ```
 * 但用户提供的音频素材**真身是 MP3**（文件头 `ID3`，无 `ftyp` box），
 * 存成 `.m4a` 后浏览器按 `audio/mp4` 解码失败 → **对象建好了但没声音**。
 *
 * 所以把音乐用的那个 `.m4a` 换成 `.mp3`，让浏览器按 `audio/mpeg` 解码。
 * 音效（`SOUND_PRE_PATH`，哈希名）**不动**。
 *
 * ⚠️ minify 后 `fixMusicUrl` 出现在 `MUSIC_PRE_PATH` 定义**之前**，
 *    所以要**从定义处往前找**引用它的函数。
 *
 * 用法: node tools/patch_music_ext.js [--apply]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const FILE = path.join(ROOT, 'server/data/client_patch/js/main.min_e2686cb9.js');
const apply = process.argv.includes('--apply');

const src = fs.readFileSync(FILE, 'utf8');

/** 定位 `MUSIC_PRE_PATH` 的定义（这是唯一一处，且只在 fixMusicUrl 里被用） */
const defNeedle = 'MUSIC_PRE_PATH=';
const defIdx = src.indexOf(defNeedle);
if (defIdx < 0) {
  console.log('❌ 找不到 MUSIC_PRE_PATH');
  process.exit(1);
}
console.log(`MUSIC_PRE_PATH @${defIdx}`);
console.log(`  附近: ${JSON.stringify(src.slice(defIdx, defIdx + 70))}`);

/**
 * 在定义**之前**的一段里找引用 `MUSIC_PRE_PATH+e+".m4a"` 的表达式。
 * 往前 4000 字符足够覆盖 `fixMusicUrl` 整个函数体。
 */
const from = Math.max(0, defIdx - 4000);
const win = src.slice(from, defIdx);
const useRe = /MUSIC_PRE_PATH\+[A-Za-z_$][\w$]*\+"\.m4a"/;
const m = useRe.exec(win);
if (!m) {
  console.log('❌ 在 MUSIC_PRE_PATH 定义前 4000 字符内找不到 `MUSIC_PRE_PATH+x+".m4a"`');
  console.log(`  窗口片段尾部: ${JSON.stringify(win.slice(-260))}`);
  process.exit(1);
}
const abs = from + m.index;
console.log(`引用处 @${abs}: ${JSON.stringify(m[0])}`);

const replacement = m[0].replace('".m4a"', '".mp3"');
const out = src.slice(0, abs) + replacement + src.slice(abs + m[0].length);
console.log(`替换为:     ${JSON.stringify(replacement)}`);
console.log(`长度 ${src.length} → ${out.length}（应差 1 字符: m4a→mp3 均 3 字符）`);

if (out.length !== src.length) {
  console.log('⚠️ 长度变化异常，中止');
  process.exit(1);
}

if (!apply) {
  console.log('\n（dry-run）加 --apply 才真正写入');
  process.exit(0);
}
const bak = FILE + '.before-mp3-patch';
if (!fs.existsSync(bak)) {
  fs.copyFileSync(FILE, bak);
  console.log(`已备份 → ${path.basename(bak)}`);
}
fs.writeFileSync(FILE, out);
console.log('✅ 已写入（刷新页面生效）');
