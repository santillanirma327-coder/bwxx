/**
 * 把浏览器导出的**完整模型图**裁成 **`130×145`** 的武将卡牌立绘。
 *
 * ## 为什么拆成两步
 * 浏览器那段（`docs/hero-portrait-snippet.js`）只负责**把模型渲染成透明 PNG**
 * （`egret.RenderTexture`，已验证稳定）；**裁切放到离线**做，好处：
 * 1. 我能**自己反复调参数**，不用让用户一次次跑浏览器
 * 2. 用户只需要跑一次浏览器导全部
 *
 * ## ★★★ 尺寸必须是 `130×145`
 * 原版 `icon/herocard/*.png` 实测就是 **`130×145`**（个别 `143×128`）。
 * **客户端不缩放，按原图尺寸显示** —— 我第一版输出 `258×306`，
 * 结果**溢出并压住了旁边的卡**（用户反馈："你这是啥"）。
 *
 * ## 裁切算法（离线验证过，见 `build/try/face2_405100.png`）
 * 1. 客户端渲染出的**完整模型本身就是"头+肩+上胸"**（实测 `405100` = `198×102`），
 *    所以**竖向不用裁**，只要横向裁窄
 * 2. **肤色检测找脸**：`R>150 && R>G>=B && 25<(R-B)<130 && G>110`
 *    ⚠️ **只在【上 60%】里找** —— 否则下方的手/胸口皮肤会把重心拉偏
 *    （实测：全图重心 x=121 → 限制后 x=110，后者正好对准脸）
 * 3. 横向裁：宽 = 高 × `ASPECT`（默认 `130/145 ≈ 0.897`），以脸为中心
 * 4. 缩放到 **`130×145`**（最近邻）
 *
 * 用法:
 * ```
 * node tools/crop_portrait.js --dir <完整图目录> --out build/cards
 * node tools/crop_portrait.js --one <图.png> --out build/cards
 * ```
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './make_hero_portrait.js';
import { pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

/** ★ 原版卡牌尺寸（实测） */
const OUT_W = 130;
const OUT_H = 145;
/** 宽高比跟着输出尺寸走 */
const ASPECT = OUT_W / OUT_H;
/** 脸区检测的上限比例（排除下方的手/胸口） */
const FACE_Y_LIMIT = 0.60;
/**
 * ★★★ **竖向保留比例**（内容包围盒高度 × 这个值）。
 * `0.55` = 头 + 肩 + 上胸（实测最接近用户给的参考图 `245×290`）。
 * 想更紧调到 `0.45`，更松调到 `0.65`。
 */
const CROP_TOP_RATIO = 0.55;

/** 把图片按指定区域 + 目标尺寸重采样（最近邻） */
function resample(img, sx, sy, sw, sh, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const srcY = sy + Math.min(sh - 1, Math.floor((y * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const srcX = sx + Math.min(sw - 1, Math.floor((x * sw) / dw));
      if (srcX < 0 || srcX >= img.w || srcY < 0 || srcY >= img.h) continue;
      const s = (srcY * img.w + srcX) * 4;
      const d = (y * dw + x) * 4;
      out[d] = img.data[s]; out[d + 1] = img.data[s + 1];
      out[d + 2] = img.data[s + 2]; out[d + 3] = img.data[s + 3];
    }
  }
  return { w: dw, h: dh, data: out };
}

/**
 * ★★★ **肤色检测的坑（2026-10-03 实测修正）**
 *
 * 目标：找**脸**的水平中心。踩了两轮才定下来：
 *
 * ## 坑 1：头发和肤色太像
 * 实测采样 `405100`：
 * | 部位 | 颜色 | `R-G` |
 * |---|---|---|
 * | 脸       | `255,181,152` | **74** |
 * | 脸/手    | `220,149,84`  | **71** |
 * | **头发** | `165,141,101` | **24** ← 原滤镜也算成肤色，重心被拉到左边 |
 * | **头发** | `118,102,77`  | **16** ← 同上 |
 * → **必须加 `(R-G) > 50`**（皮肤的红黄差远大于褐发）。
 *
 * ## 坑 2：「上 60%」把脸排除了
 * `405100` 的完整模型是 `198×102`，**脸在 `y≈60~100`**（下半部分！），
 * 上方 `y<60` 基本是头盔+头发。
 * → 原来限制"上 60%"**只留下了头发**，脸反而被排除 → 越裁越偏。
 * → **改成全图扫描**（配合 `R-G>50` 已经足够把头发排除）。
 */
export function faceCenterX(img) {
  let sumX = 0, n = 0, minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const o = (y * img.w + x) * 4;
      const r = img.data[o], g = img.data[o + 1], b = img.data[o + 2], a = img.data[o + 3];
      if (a < 40) continue;
      /** ★ `R-G>50` 是关键：把褐色的头发排除掉 */
      if (r > 150 && r - g > 50 && r > b && (r - b) > 25 && (r - b) < 140) {
        sumX += x; n++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return n > 0
    ? { cx: Math.round(sumX / n), n, minX, maxX, minY, maxY }
    : null;
}

/**
 * 核心：完整模型图 → `130×145` 卡牌。
 *
 * ★★★ **裁切规则（2026-10-03 定稿，第 3 版）**
 *
 * | 版本 | 做法 | 结果 |
 * |---|---|---|
 * | v1 | 横向裁 `宽=高×ASPECT` | 源图矮时是头肩 ✅；**源图高时=全身** ❌ |
 * | v2 | 脸高 × 2.3 定窗口 | **脸高误差大 → 忽大忽小、有的只剩半张脸** ❌ |
 * | **v3** | **内容包围盒顶部 + 固定 55% 高**，横向以脸为中心 | ✅ **稳定，接近用户参考图** |
 *
 * v3 的关键：
 * - **竖向**用「内容包围盒（扫 alpha）顶部」往下 `55%` —— 可预测，不受姿势/框法影响
 * - **横向**以**肤色检测出的脸心**为中心（`R-G>50` 排除头发，见 `faceCenterX`）
 */
export function makeCard(img, shift = 0) {
  /** ① 内容包围盒（扫 alpha，去掉四周空白） */
  let x0 = img.w, x1 = -1, y0 = img.h, y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) throw new Error('整张全透明');
  const bh = y1 - y0 + 1;

  /** ② 脸心（横向锚点） */
  const face = faceCenterX(img);
  const cx = (face ? face.cx : Math.round((x0 + x1) / 2)) + shift;

  /** ③ 窗口：高 = 内容高 × 0.55，宽按卡片比例 */
  const ch = Math.max(8, Math.round(bh * CROP_TOP_RATIO));
  const cw = Math.max(8, Math.round(ch * ASPECT));
  let sx = cx - Math.round(cw / 2);
  if (sx < 0) sx = 0;
  if (sx + cw > img.w) sx = img.w - cw;
  const sy = y0;
  return { img: resample(img, sx, sy, cw, ch, OUT_W, OUT_H), face, sx, cw, sy, ch };
}

/* ---------------------------------- CLI ---------------------------------- */
/**
 * ⚠️ **Windows 上不能用 `file://${process.argv[1]}` 判断主模块** ——
 * `import.meta.url` 是 `file:///C:/…`（三个斜杠），手拼会变成 `file://C:/…`（两个）→ 永远不相等
 * → **CLI 代码块整个不执行，且没有任何报错**（踩过一次）。
 * 用 `pathToFileURL` 生成才是同一格式。
 */
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const argv = process.argv.slice(2);
  const di = argv.indexOf('--dir');
  const oi = argv.indexOf('--out');
  const one = argv.indexOf('--one');
  const outDir = oi >= 0 ? path.resolve(argv[oi + 1]) : path.join(ROOT, 'build/cards');
  const srcDir = di >= 0 ? path.resolve(argv[di + 1]) : null;

  const list = [];
  if (one >= 0) list.push(path.resolve(argv[one + 1]));
  else if (srcDir) {
    /**
     * ★★★ 选源规则（2026-10-03 第 2 次修正）
     *
     * **先按 mtime 选最新**，不按像素数 —— 因为反复跑了好几轮，
     * 早先几轮的渲染**框法不同**（有的是紧头肩 `198×102`，有的是大图 `228×268`），
     * 按"像素最多"会选中旧的大图 → **脸又偏了**（实测 `405100`/`404010`）。
     * **最新一轮的导出才是标准框法**。
     *
     * 仍然要**丢掉**两类：
     * 1. 方形大图 `≥1000×1000` = 带 UI 的整屏截图
     * 2. 肤色像素 `<60` = 渲染失败/全透明
     */
    const byId = new Map();
    for (const f of fs.readdirSync(srcDir)) {
      if (!/^hero_\d+(?: \(\d+\))?\.png$/.test(f)) continue;
      const m = /^hero_(\d+)/.exec(f);
      const full = path.join(srcDir, f);
      try {
        const st = fs.statSync(full);
        const img = decodePng(fs.readFileSync(full));
        if (img.w >= 1000 && img.h >= 1000 && Math.abs(img.w - img.h) < 8) continue;
        const face = faceCenterX(img);
        if (!face || face.n < 60) continue;
        const prev = byId.get(m[1]);
        if (!prev || st.mtimeMs > prev.mtimeMs) {
          byId.set(m[1], { file: full, mtime: st.mtimeMs, w: img.w, h: img.h });
        }
      } catch { /* 坏文件跳过 */ }
    }
    for (const [id, v] of byId) {
      console.log(`  选用 ${id}: ${path.basename(v.file)}  ${v.w}×${v.h}`);
      list.push(v.file);
    }
    console.log(`  （共 ${byId.size} 个武将）\n`);
  } else {
    console.log('用法: node tools/crop_portrait.js --dir <完整图目录>  [--out <输出目录>]');
    console.log('      node tools/crop_portrait.js --one <图.png>   [--out <输出目录>]');
    process.exit(0);
  }
  if (list.length === 0) { console.log('没找到 hero_<id>.png'); process.exit(0); }

  fs.mkdirSync(outDir, { recursive: true });
  let ok = 0;
  for (const f of list) {
    const m = /hero_(\d+)(?: \(\d+\))?\.png$/.exec(path.basename(f));
    if (!m) continue;
    try {
      const img = decodePng(fs.readFileSync(f));
      const { img: card, face, sx, cw } = makeCard(img);
      fs.writeFileSync(path.join(outDir, `hero_${m[1]}.png`), encodePng(card));
      console.log(`  ✓ ${m[1]}  ${img.w}×${img.h} → ${OUT_W}×${OUT_H}` +
        `  脸心x=${face ? face.cx : '-'}(肤色${face ? face.n : 0})  裁[${sx},${sx + cw})`);
      ok++;
    } catch (e) {
      console.log(`  ✗ ${m[1]}  ${e.message}`);
    }
  }
  console.log(`\n完成 ${ok}/${list.length} → ${path.relative(ROOT, outDir)}`);
  console.log('下一步: node tools/install_hero_portraits.js --dir ' + path.relative(ROOT, outDir));
}
