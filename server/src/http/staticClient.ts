import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { ServerConfig } from '../core/config.ts';
import { createLogger } from '../core/log.ts';
import { writeJson } from './response.ts';
import { CompressedAssets } from './compressedAssets.ts';

/**
 * 游戏公告（`config/global/notice.json`）。
 *
 * ★ 格式必须是 `{ error: "success", data: [{ type, content }] }` ——
 *   客户端 `PlatformMgr.recvNoticeContent` 先判 `e.error === "success"`，
 *   再遍历 `e.data` 调 `LoginCtrl.setGg(r.type, r.content)`。
 *
 * 之前返回 `[]`，`[].error` 是 undefined → 公告面板永远空白。
 * 想改公告内容直接改这里即可（`content` 支持 `<font color="#rrggbb">` 富文本）。
 */
function noticePayload(): { error: string; data: { type: number; content: string }[] } {
  return {
    error: 'success',
    data: [
      {
        type: 1,
        content:
          '<font color="#ffba00">欢迎来到霸王雄心（自建服务端）</font>\n' +
          '本服由爱好者自行搭建，用于研究游戏机制，请勿用于商业用途。',
      },
      {
        type: 2,
        content:
          '当前进度：战斗 / 招募 / 神器 / 战法 / 军团（副本·BOSS·捐献）/ ' +
          '充值 VIP / 古迹冒险（大汉皇陵・九州）/ 日常任务 已实现。',
      },
    ],
  };
}

export function serveNotice(res: http.ServerResponse): void {
  const body = Buffer.from(JSON.stringify(noticePayload()));
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-cache',
  });
  res.end(body);
}

export class StaticClient {
  private log = createLogger('http');
  private json = writeJson;
  private compressedAssets = new CompressedAssets();
  private config: ServerConfig;
  private serverListPayload: () => Record<string, unknown>;
  constructor(config: ServerConfig, serverListPayload: () => Record<string, unknown>) {
    this.config = config;
    this.serverListPayload = serverListPayload;
  }

  /* --------------------------- 客户端静态托管 --------------------------- */

  /**
   * 原生启动器（org.egret.launcher.sysgml.MainActivity）的原启动页是
   *   https://sgh5-cdn.shiyuegame.com/sgh5/formal/mling/mini/index.html
   * 改造后的客户端会改来这里取。映射规则:
   *   /sgh5/formal/mling/mini/<rest>  ->  <gameWebRoot>/<rest>
   *   /sgh5/formal/mling/flash.jpg    ->  内置小图（启动闪屏）
   * 其余 /sgh5/formal/mling/*（补丁检查等）一律 404，客户端会走本地资源。
   */
  async serve(req: http.IncomingMessage, res: http.ServerResponse, p: string): Promise<void> {
    const root = this.config.gameWebRoot;

    if (p === '/sgh5/formal/mling/flash.jpg' || p.endsWith('/flash.jpg')) {
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' });
      res.end(TINY_JPEG);
      return;
    }

    const PREFIX = '/sgh5/formal/mling/mini/';
    if (!p.startsWith(PREFIX)) {
      this.json(res, 404, { success: false, error: 'not found', path: p });
      return;
    }

    let rel: string;
    try {
      rel = decodeURIComponent(p.slice(PREFIX.length));
    } catch {
      this.json(res, 400, { success: false, error: 'bad path' });
      return;
    }
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';

    // Egret's resource manifest maps InsideListConfig to this hashed filename.
    // Serve the running server's configuration instead of the packaged port 9001.
    if (rel === 'resource/config/d1d02e59.json' || rel === 'resource/config/global/InsideListConfig.json') {
      return this.json(res, 200, this.serverListPayload());
    }

    const rootAbs = path.resolve(root);
    const overrideAbs = path.resolve(this.config.gameOverrideRoot);
    const mainFile = path.resolve(rootAbs, rel);
    const overrideFile = path.resolve(overrideAbs, rel);

    // Reject paths outside configured roots before looking in the flat APK fallback.
    if (!isWithin(rootAbs, mainFile) || !isWithin(overrideAbs, overrideFile)) {
      this.json(res, 403, { success: false, error: 'forbidden' });
      return;
    }

    // 优先取补丁覆盖目录（build_client.js 写入的改造版），保证下发的是改造后的游戏
    let file = overrideFile;
    let fileStat = await statFile(overrideFile);
    if (!fileStat && overrideFile !== mainFile) {
      file = mainFile;
      fileStat = await statFile(mainFile);
    }

    /**
     * ★★ 第二兜底：**APK 自带资源**（`build/_apk_game_assets/`）。
     *   我们的 CDN 资源包（v1.01.92）比 APK（v1.00.54）新，但 APK 里有 **375 个
     *   CDN 包里没有的文件**（181 json + 170 png + 24 jpg，`tools/compare_apk_resources.js` 统计）。
     *   以前这些走占位内容（空 json / 空白图），现在优先用 APK 里的真文件补上。
     *
     *   解压时去掉了 `assets/game/resource/` 前缀，文件是**扁平**放在
     *   `_apk_game_assets/{assets,config,channelres}/` 下，所以按**文件名**找。
     */
    if (!fileStat) {
      const apkAbs = path.resolve(this.config.apkFallbackRoot);
      const base = path.basename(rel);
      // 清单哈希省略前导零，实际存在6/7位名称，不能只接受8位。
      if (/^[0-9a-f]{1,8}\.[a-z0-9]+$/i.test(base)) {
        for (const sub of ['assets', 'config', 'channelres']) {
          const cand = path.join(apkAbs, sub, base);
          const candidateStat = await statFile(cand);
          if (candidateStat?.isFile()) {
            file = cand;
            fileStat = candidateStat;
            break;
          }
        }
      }
    }

    // 防目录穿越（两个来源目录：主资源 / 补丁覆盖；APK 兜底按文件名取，另行校验）
    if (!isWithin(rootAbs, file) && !isWithin(overrideAbs, file)) {
      const apkAbsCheck = path.resolve(this.config.apkFallbackRoot);
      if (!isWithin(apkAbsCheck, file)) {
        this.json(res, 403, { success: false, error: 'forbidden' });
        return;
      }
    }
    if (!fileStat?.isFile()) {
      /**
       * ★ 资源兜底：这个客户端是「小游戏版」，9340 个素材原本从 CDN 热更，现在 CDN 已死。
       * 直接回 404 会让客户端的加载链断掉（战场进不去、资源反复重试），
       * 所以这里按扩展名回一个占位文件 —— 图片给空白图、音频给空体、jmap 给合成地图、
       * json/exml 给空对象。这样加载「成功」，流程能继续走。
       */
      return this.servePlaceholder(res, rel);
    }
    // Stat and stream the same open file, even when a patch is atomically replaced mid-request.
    const handle = await fs.promises.open(file, 'r');
    try {
      const stats = await handle.stat();
      const compress = stats.size >= 1024 && /\.(?:js|json|html|css|xml|exml|atlas|fnt)$/i.test(file)
        && acceptsGzip(req.headers['accept-encoding']);
      const compressed = compress && req.method !== 'HEAD' ? await this.compressedAssets.get(file, handle, stats) : undefined;
      res.writeHead(200, {
        'content-type': contentTypeOf(file),
        ...(compress ? { 'content-encoding': 'gzip', ...(compressed ? { 'content-length': compressed.length } : {}) } : { 'content-length': stats.size }),
        'vary': 'Accept-Encoding',
        // Preserve immediate visibility of patched assets after refresh.
        'cache-control': 'no-cache, no-store, must-revalidate',
        'access-control-allow-origin': '*',
      });
      if (req.method === 'HEAD') { res.end(); return; }
      if (compressed) { res.end(compressed); return; }
      const stream = handle.createReadStream();
      if (compress) await pipeline(stream, createGzip({ level: 1 }), res);
      else await pipeline(stream, res);
    } finally {
      await handle.close();
    }
  }

  /* --------------------------- 资源兜底 --------------------------- */

  /** 已兜底过的路径（避免刷日志） */
  private placeheld = new Set<string>();

  /**
   * 缺失资源返回占位内容。
   * 目的：让客户端的资源加载「成功」，避免 404 打断场景/战斗的加载链。
   *
   * ⚠️ 注意日志位置：**不能在函数入口就记**「用占位内容代替」——
   *   有些分支其实是**正常返回**（例如 `notice.json` 是服务端主动下发的公告），
   *   记在入口会让人误以为公告没生效（排查过这个坑）。
   *   所以只在**真的用了兜底内容**的分支里记。
   */
  private async servePlaceholder(res: http.ServerResponse, rel: string): Promise<void> {
    const ext = path.extname(rel).toLowerCase();

    /** 记录「确实兜底了」（同路径只记一次，避免刷日志） */
    const notePlaceholder = (): void => {
      if (this.placeheld.has(rel)) return;
      this.placeheld.add(rel);
      this.log.info(`缺失资源用占位内容代替(${this.placeheld.size} 个): ${rel}`);
    };

    // 地图：任何缺失的 .jmap 都给合成地图
    if (ext === '.jmap') {
      const jmap = await this.syntheticJmap();
      if (jmap) {
        notePlaceholder();
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': jmap.length, 'cache-control': 'no-cache' });
        res.end(jmap);
        return;
      }
    }

    /**
     * 音频：**回 404 而不是空体**（2026-10 改）。
     *
     * ★★ 原来是 `200 + content-length: 0`（一个"成功但 0 字节"的假响应）。
     * 后果：浏览器/egret 认为音频**加载成功**，拿到一个空音频 → **静音**，
     * 而且因为"成功"了不会重试，**永远也不会去请求真文件**。
     * 用户报「加的音乐还是不会响」时排查到这里 —— 就是这个静默占位造成的。
     *
     * 改成 404 后：
     * - 缺失的音频**明确失败**（客户端回调 `e` 为真 → `removeSound`，日志里能看到）
     * - 便于用 `server.log` 定位到底是"客户端没请求"还是"路径不对"
     * ⚠️ 已验证**不是**主城音乐不响的全部原因：客户端请求的是
     *   `resource/assets/<哈希>.m4a`（清单里的哈希名），而 `city.m4a` 是
     *   **远程资源**（`assets/audio/music/city.m4a`），两者是不同加载路径。
     */
    if (ext === '.m4a' || ext === '.mp3' || ext === '.ogg' || ext === '.wav') {
      this.log.warn(`缺失音频（回 404 让客户端明确失败）: ${rel}`);
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' });
      res.end('audio not found');
      return;
    }

    // 图片：空白图（UI 图标缺失时至少不报错，尺寸对不上但流程不断）
    if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif') {
      const ph = this.config.placeholderDir;
      const isPng = ext === '.png' || ext === '.gif';
      const img = path.join(ph, isPng ? 'blank.png' : 'blank.jpg');
      const body = await readOptionalFile(img);
      if (body) {
        notePlaceholder();
        res.writeHead(200, {
          'content-type': isPng ? 'image/png' : 'image/jpeg',
          'content-length': body.length,
          'cache-control': 'no-cache',
        });
        res.end(body);
        return;
      }
    }

    /**
     * 运行时从服务器拉取的「无害 JSON」白名单 —— 这些不是打包资源，
     * 原版由服务端接口提供。返回空对象即可，客户端反复重试它们会拖慢/干扰启动。
     */
    if (/global\/notice\.json$|global\/.*notice.*\.json$/i.test(rel)) {
      /**
       * ★★ **公告必须是 `{ error: "success", data: [{type, content}] }`！**
       *
       *   客户端 `PlatformMgr.recvNoticeContent`：
       *   ```js
       *   var e = JSON.parse(t);
       *   if (e && "success" == e.error) { var i = e.data; for (…) LoginCtrl.setGg(r.type, r.content) }
       *   ```
       *   原来这里返回 `[]` → `[].error` 是 undefined ≠ "success"
       *   → **公告内容永远不显示**（而且不报错，很难发现）。
       */
      const body = Buffer.from(JSON.stringify(noticePayload()));
      this.log.info(`[notice] 下发公告（${body.length} 字节，error=success）`);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-cache' });
      res.end(body);
      return;
    }

    /**
     * 其余（.json / .exml / .atlas / .fnt ...）**必须回 404**。
     * 实测：给 {} 反而让客户端把空对象当成有效配置送进解析器，抛出
     * "Cannot read properties of undefined (reading 'action')"（DragonBones 动画），
     * 而 404 走的是加载失败分支，客户端能安全跳过。
     */
    notePlaceholder();
    this.log.debug(`缺失资源(404，交给客户端跳过): ${rel}`);
    this.json(res, 404, { success: false, error: 'not found', path: rel });
  }

  /** 合成地图（缓存），用于任何缺失的 .jmap */
  private jmapCache: Buffer | null = null;
  private jmapLoad: Promise<Buffer | null> | null = null;
  private async syntheticJmap(): Promise<Buffer | null> {
    if (this.jmapCache) return this.jmapCache;
    if (this.jmapLoad) return this.jmapLoad;
    const p = path.join(this.config.placeholderDir, 'synthetic.jmap');
    this.jmapLoad = readOptionalFile(p).then((body) => {
      if (body) this.jmapCache = body;
      return body;
    }).finally(() => {
      this.jmapLoad = null;
    });
    return this.jmapLoad;
  }

}

function isWithin(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function acceptsGzip(header: string | undefined): boolean {
  if (!header) return false;
  let wildcard = false;
  for (const item of header.split(',')) {
    const [name, ...parameters] = item.trim().toLowerCase().split(';');
    const quality = parameters.find(value => value.trim().startsWith('q='));
    const q = quality === undefined ? 1 : Number(quality.trim().slice(2));
    if (name === 'gzip') return Number.isFinite(q) && q > 0 && q <= 1;
    if (name === '*') wildcard = Number.isFinite(q) && q > 0 && q <= 1;
  }
  return wildcard;
}

async function statFile(file: string): Promise<fs.Stats | undefined> {
  try {
    const stats = await fs.promises.stat(file);
    return stats.isFile() ? stats : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') {
      return undefined;
    }
    throw error;
  }
}

async function readOptionalFile(file: string): Promise<Buffer | null> {
  try {
    return await fs.promises.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
}

/** 1x1 白色 JPEG —— 客户端启动时拉取的闪屏图 */
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==',
  'base64'
);

/** 按扩展名给 content-type（游戏资源种类不多，查表足够） */
function contentTypeOf(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.xml': 'text/xml; charset=utf-8',
    '.exml': 'text/xml; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.fnt': 'text/plain; charset=utf-8',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.bin': 'application/octet-stream',
    '.dat': 'application/octet-stream',
    '.skel': 'application/octet-stream',
    '.atlas': 'text/plain; charset=utf-8',
  };
  return map[ext] ?? 'application/octet-stream';
}
