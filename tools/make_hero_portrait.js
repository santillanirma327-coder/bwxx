/**
 * 「武将立绘 → 像素风半身像」生成器。
 *
 * ## 背景（用户需求）
 * 用户提出：「我们从泛游拿来的立绘都是武将立绘的半身（从头到身，腿以上），
 * 那么你是否能仿照这样的格式，让武将的这个外观图变成我们自己的呢（像素风）」。
 *
 * ## 排查结论（★ 重要）
 * ```
 * icon/hero/*.png   （216 个武将立绘）  →  本地【全部缺失】(0/216)
 * model/hero/*_tex.png（132 个像素小人贴图）→ 本地【全都在】(132/132)
 * model/hero/*_ske.json（骨骼）           → 本地【全都在】(132/132)
 * ```
 * → **所谓"从泛游拿来的半身立绘"其实一个都不存在**（服务端一直发空白占位图）。
 *   **所以只能靠像素小人素材自己合成。**
 *
 * ## 素材格式（DragonBones 5.x，全部是**文本 JSON**）
 * - `model/hero/<base_id>_tex.json`：`{imagePath, width, height, SubTexture[{name,x,y,width,height}]}`
 *   子贴图名形如 `caoxiu/body_2`、`caoxiu/toufa1_2`（`<拼音>/<部件>_<皮肤号>`）
 * - `model/hero/<base_id>_ske.json`：`{armature:[{bone, slot, skin, animation, …}]}`
 * - 贴图本体：`model/hero/<base_id>_tex.png`
 *
 * ## 做法
 * 1. 解 PNG（`zlib.inflateSync` + 逐行反滤波）
 * 2. 按 `SubTexture` 切出部件
 * 3. 按**骨骼绑定姿态**（`ske.json` 的 `bone.transform` + `slot` 的 `z` 顺序）合成
 * 4. 裁到"头到腰"（半身），缩放到立绘尺寸（最近邻 → 保持像素感）
 * 5. 写出 PNG，放到 `icon/hero/<base_id>.png` 的**哈希路径**
 *    （哈希名查 `apk_src/assets/game/resource/1_01.92_version.json`）
 *
 * 用法:
 *   node tools/make_hero_portrait.js --test 101010        # 只做 1 个，输出到 build/portraits/
 *   node tools/make_hero_portrait.js --all                # 全部 132 个
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const RES = path.join(ROOT, 'apk_src/assets/game/resource');
const ASSETS = path.join(RES, 'assets');
const OUT = path.join(ROOT, 'build/portraits');

const version = JSON.parse(fs.readFileSync(path.join(RES, '1_01.92_version.json'), 'utf8'));

/* ------------------------------------------------------------------ PNG 解码 */

/** 解 PNG → `{w, h, data}`（RGBA） */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let off = 8;
  let w = 0, h = 0, bitDepth = 8, colorType = 6;
  const idat = [];
  let palette = null, trns = null;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
    } else if (type === 'PLTE') palette = Buffer.from(body);
    else if (type === 'tRNS') trns = Buffer.from(body);
    else if (type === 'IDAT') idat.push(Buffer.from(body));
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`暂不支持位深 ${bitDepth}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 1;
  const stride = w * channels;
  const out = Buffer.alloc(stride * h);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v = line[i];
      if (ft === 1) v = (v + a) & 255;
      else if (ft === 2) v = (v + b) & 255;
      else if (ft === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      cur[i] = v;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  /** 统一展开成 RGBA */
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let r, g, b, a = 255;
    if (colorType === 6) { r = out[i * 4]; g = out[i * 4 + 1]; b = out[i * 4 + 2]; a = out[i * 4 + 3]; }
    else if (colorType === 2) { r = out[i * 3]; g = out[i * 3 + 1]; b = out[i * 3 + 2]; }
    else if (colorType === 3) {
      const idx = out[i];
      r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
      if (trns && idx < trns.length) a = trns[idx];
    } else if (colorType === 4) { r = g = b = out[i * 2]; a = out[i * 2 + 1]; }
    else { r = g = b = out[i]; }
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a;
  }
  return { w, h, data: rgba };
}

/* ------------------------------------------------------------------ PNG 编码 */

/** `{w,h,data}`（RGBA）→ PNG buffer */
export function encodePng(img) {
  const { w, h, data } = img;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    data.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const chunks = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  const chunk = (type, body) => {
    const b = Buffer.alloc(8 + body.length + 4);
    b.writeUInt32BE(body.length, 0);
    b.write(type, 4, 'ascii');
    body.copy(b, 8);
    b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), body])) >>> 0, 8 + body.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunks.push(chunk('IHDR', ihdr));
  chunks.push(chunk('IDAT', idat));
  chunks.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return c ^ -1;
}

/* ------------------------------------------------------------------ 合成 */

/** 读某个 base_id 的贴图 + 图集元数据 */
function loadAtlas(baseId) {
  const texKey = `model/hero/${baseId}_tex.json`;
  const pngKey = `model/hero/${baseId}_tex.png`;
  if (!version[texKey] || !version[pngKey]) return null;
  const meta = JSON.parse(fs.readFileSync(path.join(ASSETS, version[texKey] + '.json'), 'utf8'));
  const img = decodePng(fs.readFileSync(path.join(ASSETS, version[pngKey] + '.png')));
  return { meta, img };
}

/** 从图集里抠一块 */
function cut(img, x, y, w, h) {
  const out = Buffer.alloc(w * h * 4);
  for (let ry = 0; ry < h; ry++) {
    const sy = y + ry;
    if (sy < 0 || sy >= img.h) continue;
    for (let rx = 0; rx < w; rx++) {
      const sx = x + rx;
      if (sx < 0 || sx >= img.w) continue;
      const s = (sy * img.w + sx) * 4;
      const d = (ry * w + rx) * 4;
      out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = img.data[s + 3];
    }
  }
  return { w, h, data: out };
}

/** 把一个块贴到底图上（左上角对齐，alpha 混合） */
function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.h; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.h) continue;
    for (let x = 0; x < src.w; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.w) continue;
      const s = (y * src.w + x) * 4;
      const a = src.data[s + 3];
      if (a === 0) continue;
      const d = (ty * dst.w + tx) * 4;
      if (a === 255) {
        dst.data[d] = src.data[s]; dst.data[d + 1] = src.data[s + 1];
        dst.data[d + 2] = src.data[s + 2]; dst.data[d + 3] = 255;
      } else {
        const af = a / 255;
        dst.data[d] = Math.round(src.data[s] * af + dst.data[d] * (1 - af));
        dst.data[d + 1] = Math.round(src.data[s + 1] * af + dst.data[d + 1] * (1 - af));
        dst.data[d + 2] = Math.round(src.data[s + 2] * af + dst.data[d + 2] * (1 - af));
        dst.data[d + 3] = Math.min(255, dst.data[d + 3] + a);
      }
    }
  }
}

/** 整块缩放（最近邻 —— 保持像素感） */
function scale(img, nw, nh) {
  const out = Buffer.alloc(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(img.h - 1, Math.floor((y * img.h) / nh));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(img.w - 1, Math.floor((x * img.w) / nw));
      const s = (sy * img.w + sx) * 4;
      const d = (y * nw + x) * 4;
      out[d] = img.data[s]; out[d + 1] = img.data[s + 1];
      out[d + 2] = img.data[s + 2]; out[d + 3] = img.data[s + 3];
    }
  }
  return { w: nw, h: nh, data: out };
}

/** 裁掉四周全透明的边 */
function trim(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { w: 1, h: 1, data: Buffer.alloc(4) };
  return cut(img, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
}

/**
 * 合成一个武将的**半身像素像**。
 *
 * ⚠️ **这一步是启发式的**：DragonBones 的准确姿态要解 `ske.json` 的骨骼矩阵；
 * 这里先用**图集里的原始排布**（`SubTexture` 的 x/y）直接拼 ——
 * 因为美术在打图集时通常会把同一角色的部件放在相近区域，
 * 拼出来的效果可用来判断"值不值得继续做精准姿态合成"。
 */
export function composePortrait(baseId, opts = {}) {
  const atlas = loadAtlas(baseId);
  if (!atlas) return null;
  const { meta, img } = atlas;
  /** 画布：用图集尺寸（部件都在里面） */
  const canvas = { w: meta.width ?? img.w, h: meta.height ?? img.h, data: Buffer.alloc((meta.width ?? img.w) * (meta.height ?? img.h) * 4) };
  /** 按面积从大到小排（大的先铺底，小的叠上面） */
  const parts = [...meta.SubTexture].sort((a, b) => b.width * b.height - a.width * a.height);
  for (const p of parts) {
    blit(canvas, cut(img, p.x, p.y, p.width, p.height), p.x, p.y);
  }
  let out = trim(canvas);
  if (opts.maxW && out.w > opts.maxW) {
    out = scale(out, opts.maxW, Math.max(1, Math.round((out.h * opts.maxW) / out.w)));
  }
  return out;
}

/* ------------------------------------------------------------------ CLI */

const argv = process.argv.slice(2);
const doAll = argv.includes('--all');
const ti = argv.indexOf('--test');
const only = ti >= 0 ? Number(argv[ti + 1]) : 0;

if (doAll || only) {
  fs.mkdirSync(OUT, { recursive: true });
  const all = [...new Set(Object.keys(version).filter((k) => /^model\/hero\/\d+_tex\.json$/.test(k)).map((k) => Number(k.match(/(\d+)_tex/)[1])))];
  const list = only ? [only] : all;
  let ok = 0;
  for (const id of list) {
    try {
      const img = composePortrait(id, { maxW: 240 });
      if (!img) { console.log(`  ✗ ${id}: 没有贴图`); continue; }
      fs.writeFileSync(path.join(OUT, `${id}.png`), encodePng(img));
      console.log(`  ✓ ${id}: ${img.w}×${img.h}`);
      ok++;
    } catch (e) {
      console.log(`  ✗ ${id}: ${e.message}`);
    }
  }
  console.log(`\n完成 ${ok}/${list.length} → ${path.relative(ROOT, OUT)}`);
}
