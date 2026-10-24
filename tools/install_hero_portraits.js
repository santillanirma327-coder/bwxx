/**
 * 把浏览器导出的武将立绘（`hero_<base_id>.png`）安装到服务端的哈希路径。
 *
 * ## 背景
 * - `icon/hero/<base_id>.png`（216 个）在本地**全部缺失** → 武将面板显示空白
 * - `model/hero/<base_id>_tex.png`（132 个像素小人）**全都在**
 * - 用 `docs/hero-portrait-snippet.js` 在浏览器里把小人渲染成**透明背景半身像**
 *   → 下载成 `hero_<base_id>.png`
 * - 本工具把它按 `1_01.92_version.json` 查到 `icon/hero/<base_id>.png` 的**哈希名**，
 *   放到 `resource/assets/<hash>.png`（**两处目录都放**：`apk_src` 和 `server/data/client_patch`）
 *
 * ## 用法
 * ```
 * node tools/install_hero_portraits.js                    # 从 ~/Downloads 找 hero_*.png
 * node tools/install_hero_portraits.js --dir <路径>        # 指定来源目录
 * node tools/install_hero_portraits.js --dry              # 只看会做什么
 * ```
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const VERSION = path.join(ROOT, 'apk_src/assets/game/resource/1_01.92_version.json');

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const di = argv.indexOf('--dir');
const srcDir = di >= 0 ? argv[di + 1] : path.join(os.homedir(), 'Downloads');

/** 目标目录（两处都放：客户端资源 + 服务端补丁） */
const TARGETS = [
  path.join(ROOT, 'apk_src/assets/game/resource/assets'),
  path.join(ROOT, 'server/data/client_patch/resource/assets'),
];

const version = JSON.parse(fs.readFileSync(VERSION, 'utf8'));

/**
 * ★★★ **两个出口都写**（2026-10-02 踩坑修正）：
 *
 * | 资源 | 谁在用 |
 * |---|---|
 * | `icon/herocard/<base_id>01.png` | ★★ **武将面板的卡牌图标**（266 个，**必须**）|
 * | `icon/hero/<base_id>.png`       | 半身立绘（216 个，客户端 JS 里**没找到引用**，仍一并写）|
 *
 * 客户端的取图代码：
 * ```js
 * t.prototype.setIcon = function (t) {
 *     var e = "herocard/" + t + ".png";          // ★ 只认 herocard/
 *     ResMgr.gInst().loadRemoteIcon(e, this.iconLoadFinish, this);
 * }
 * ```
 * 📌 **第一次只装了 `icon/hero/` → 面板毫无变化**（白装）。
 *
 * ⚠️ `herocard` 的 id 是 **`<base_id>01`**（如 `101010` → `10101001`）。
 */
function hashTargets(baseId) {
  const out = [];
  const a = version[`icon/hero/${baseId}.png`];
  if (a) out.push({ key: `icon/hero/${baseId}.png`, hash: a });
  const b = version[`icon/herocard/${baseId}01.png`];
  if (b) out.push({ key: `icon/herocard/${baseId}01.png`, hash: b });
  return out;
}

if (!fs.existsSync(srcDir)) {
  console.error(`❌ 源目录不存在: ${srcDir}`);
  process.exit(1);
}

/**
 * 收集源文件。
 * ⚠️ 浏览器下载重复文件会加 ` (1)` / ` (2)` 后缀 —— 要一并识别，
 *    并且**同名去重时取最新修改的那个**。
 */
const found = new Map();
for (const f of fs.readdirSync(srcDir)) {
  const m = /^hero_(\d+)(?: \(\d+\))?\.png$/.exec(f);
  if (!m) continue;
  const baseId = m[1];
  const full = path.join(srcDir, f);
  const st = fs.statSync(full);
  const prev = found.get(baseId);
  if (!prev || st.mtimeMs > prev.mtimeMs) found.set(baseId, { file: f, full, mtime: st.mtimeMs, size: st.size });
}

if (found.size === 0) {
  console.log(`在 ${srcDir} 里没找到 hero_<base_id>.png`);
  console.log('（在浏览器里跑 docs/hero-portrait-snippet.js 会下载这些文件）');
  process.exit(0);
}

console.log(`源目录: ${srcDir}`);
console.log(`找到 ${found.size} 个导出的立绘\n`);

let ok = 0, skipNoHash = 0, skipTiny = 0, files = 0;
for (const [baseId, info] of [...found.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
  const targets = hashTargets(baseId);
  if (targets.length === 0) {
    console.log(`  ⚠ ${baseId}  ${info.file}：清单里没有对应资源，跳过`);
    skipNoHash++;
    continue;
  }
  /** 太小的多半是空白/失败产物 */
  if (info.size < 500) {
    console.log(`  ⚠ ${baseId}  ${info.file}：只有 ${info.size} 字节，疑似空白，跳过`);
    skipTiny++;
    continue;
  }
  console.log(`  ✓ ${baseId}  ${info.file} (${Math.round(info.size / 1024)}KB)`);
  for (const t of targets) console.log(`        → ${t.key}  =  ${t.hash}.png`);
  if (!dry) {
    for (const t of targets) {
      for (const dir of TARGETS) {
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(info.full, path.join(dir, `${t.hash}.png`));
        files++;
      }
    }
  }
  ok++;
}

console.log(`\n${dry ? '[dry-run] 将会' : '已'}安装 ${ok} 个武将${dry ? '' : `（共写 ${files} 个文件）`}`);
if (skipNoHash) console.log(`  跳过（无哈希）: ${skipNoHash}`);
if (skipTiny) console.log(`  跳过（疑似空白）: ${skipTiny}`);
console.log('\n★ 服务端不用重启 —— 静态资源是实时读盘的，刷新浏览器即可。');
