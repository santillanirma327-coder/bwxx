/**
 * HTTP 接口层（登录/服务器列表/公告/埋点/补丁/GM）。
 *
 * 客户端实际会请求的地址（依据 PlatformMgr 源码）:
 *   {loginUrl}/index.php/server/lists?...      -> 服务器列表
 *   https://{host}/api.php/local/local/notice/ -> 游戏内公告
 *   {uploadUrl}/index.php                      -> 新手引导/埋点上报
 *   {loginUrl}/api.php/pf/manling/login        -> 第三方渠道 token 校验
 *
 * 注意: 客户端在「内网模式(INSIDE_PF)」下服务器列表是读本地
 * assets/game/resource/config/global/InsideListConfig.json，因此自建服最省事的接法是
 * 直接把那个文件换成 GET /client/InsideListConfig.json 的内容（本服务已提供）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';
import type { ServerConfig } from '../core/config.ts';
import type { World } from '../game/world.ts';
import type { Repo } from '../db/repo.ts';
import type { GameData } from '../data/configLoader.ts';
import { createLogger } from '../core/log.ts';

export interface HttpDeps {
  config: ServerConfig;
  world: World;
  repo: Repo;
  data: GameData;
}

interface ServerEntry {
  platform: string;
  zone_id: number;
  zone_name: string;
  ip: string;
  port2: string;
  isnew: number;
  recomed: number;
  is_maintain: string;
  roles?: unknown;
}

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

export class HttpApi {
  private log = createLogger('http');
  private server: http.Server;

  private deps: HttpDeps;

  constructor(deps: HttpDeps) {
    this.deps = deps;
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((e) => {
        this.log.error(`请求处理异常 ${req.method} ${req.url}: ${(e as Error).stack ?? e}`);
        this.json(res, 500, { success: false, error: 'internal error' });
      });
    });
  }

  listen(port: number, host = '0.0.0.0', cb?: () => void): void {
    this.server.listen(port, host, cb);
  }

  close(cb?: () => void): void {
    this.server.close(cb);
  }

  address(): ReturnType<http.Server['address']> {
    return this.server.address();
  }

  /* --------------------------- 路由 --------------------------- */

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const cfg = this.deps.config;
    // 客户端是 http，部分渠道会带跨域
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const p = url.pathname.replace(/\/+$/, '') || '/';
    const body = await readBody(req);

    this.log.debug(`${req.method} ${url.pathname}${url.search}`);

    if (p === '/' || p === '/index.html' || p === '/sgh5/formal/mling/mini') {
      res.writeHead(302, { location: '/sgh5/formal/mling/mini/index.html' + url.search });
      res.end();
      return;
    }

    // 原生启动器会把整个游戏从 CDN 热加载，这里把游戏文件托管在同一路径下
    if (p.startsWith('/sgh5/formal/mling/')) return this.serveGameClient(res, p);

    switch (p) {
      case '/health':
        return this.json(res, 200, {
          ok: true,
          zone: cfg.zoneId,
          zone_name: cfg.zoneName,
          online: this.deps.world.onlineCount,
          sessions: this.deps.world.sessions.size,
          uptime: Math.floor((Date.now() - this.deps.world.startedAt) / 1000),
          configs: this.deps.data.sizeInfo(),
        });

      case '/index.php/server/lists':
        return this.json(res, 200, this.serverListPayload());

      case '/index.php':
        // OSS / 埋点上报，一律回成功
        return this.json(res, 200, { success: true, message: 'ok' });

      case '/api.php/pf/manling/login':
      case '/api.php/pf/login':
        return this.json(res, 200, this.pfLoginPayload(body, url));

      case '/api.php/local/local/notice':
        return this.json(res, 200, { error: 'success', data: [] });

      case '/client/InsideListConfig.json':
        return this.json(res, 200, this.serverListPayload());

      case '/client/patch.json':
        return this.json(res, 200, {
          version: cfg.clientVersion,
          note: '把本文件内容替换到客户端 assets/game/resource/config/global/InsideListConfig.json 即可指向自建服',
        });

      default:
        if (p.startsWith('/gm/')) return this.handleGm(p, url, res, body);
        return this.json(res, 404, { success: false, error: 'not found', path: p });
    }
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
  private serveGameClient(res: http.ServerResponse, p: string): void {
    const root = this.deps.config.gameWebRoot;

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
    const overrideAbs = path.resolve(this.deps.config.gameOverrideRoot);

    // 优先取补丁覆盖目录（build_client.js 写入的改造版），保证下发的是改造后的游戏
    let file = path.resolve(rootAbs, rel);
    const overrideFile = path.resolve(overrideAbs, rel);
    if (overrideFile.startsWith(overrideAbs + path.sep) && fs.existsSync(overrideFile) && fs.statSync(overrideFile).isFile()) {
      file = overrideFile;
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
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      const apkAbs = path.resolve(this.deps.config.apkFallbackRoot);
      const base = path.basename(rel);
      // 清单哈希省略前导零，实际存在6/7位名称，不能只接受8位。
      if (/^[0-9a-f]{1,8}\.[a-z0-9]+$/i.test(base)) {
        for (const sub of ['assets', 'config', 'channelres']) {
          const cand = path.join(apkAbs, sub, base);
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
            file = cand;
            break;
          }
        }
      }
    }

    // 防目录穿越（两个来源目录：主资源 / 补丁覆盖；APK 兜底按文件名取，另行校验）
    if (!file.startsWith(rootAbs + path.sep) && !file.startsWith(overrideAbs + path.sep)) {
      const apkAbsCheck = path.resolve(this.deps.config.apkFallbackRoot);
      if (!file.startsWith(apkAbsCheck + path.sep)) {
        this.json(res, 403, { success: false, error: 'forbidden' });
        return;
      }
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      /**
       * ★ 资源兜底：这个客户端是「小游戏版」，9340 个素材原本从 CDN 热更，现在 CDN 已死。
       * 直接回 404 会让客户端的加载链断掉（战场进不去、资源反复重试），
       * 所以这里按扩展名回一个占位文件 —— 图片给空白图、音频给空体、jmap 给合成地图、
       * json/exml 给空对象。这样加载「成功」，流程能继续走。
       */
      return this.servePlaceholder(res, rel);
    }
    const body = fs.readFileSync(file);
    res.writeHead(200, {
      'content-type': contentTypeOf(file),
      'content-length': body.length,
      // 开发期不缓存: 改了游戏文件/JS 补丁后刷新页面立即生效，不用清缓存
      'cache-control': 'no-cache, no-store, must-revalidate',
      'access-control-allow-origin': '*',
    });
    res.end(body);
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
  private servePlaceholder(res: http.ServerResponse, rel: string): void {
    const ext = path.extname(rel).toLowerCase();

    /** 记录「确实兜底了」（同路径只记一次，避免刷日志） */
    const notePlaceholder = (): void => {
      if (this.placeheld.has(rel)) return;
      this.placeheld.add(rel);
      this.log.info(`缺失资源用占位内容代替(${this.placeheld.size} 个): ${rel}`);
    };

    // 地图：任何缺失的 .jmap 都给合成地图
    if (ext === '.jmap') {
      const jmap = this.syntheticJmap();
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
      const ph = this.deps.config.placeholderDir;
      const isPng = ext === '.png' || ext === '.gif';
      const img = path.join(ph, isPng ? 'blank.png' : 'blank.jpg');
      if (fs.existsSync(img)) {
        notePlaceholder();
        const body = fs.readFileSync(img);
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
  private syntheticJmap(): Buffer | null {
    if (this.jmapCache) return this.jmapCache;
    const p = path.join(this.deps.config.placeholderDir, 'synthetic.jmap');
    if (!fs.existsSync(p)) return null;
    this.jmapCache = fs.readFileSync(p);
    return this.jmapCache;
  }

  /* --------------------------- 业务 --------------------------- */

  private serverListPayload(): Record<string, unknown> {
    const cfg = this.deps.config;
    const entry: ServerEntry = {
      platform: cfg.platform,
      zone_id: cfg.zoneId,
      zone_name: cfg.zoneName,
      ip: cfg.publicHost,
      port2: String(cfg.wsPort),
      isnew: 0,
      recomed: 1,
      is_maintain: '0',
    };
    return { success: true, message: { is_white: 0, default_zone: entry, server_list: [entry] } };
  }

  private pfLoginPayload(body: string, url: URL): Record<string, unknown> {
    let token = url.searchParams.get('userToken') ?? '';
    if (!token && body) {
      try {
        const j = JSON.parse(body) as { userToken?: string };
        token = j.userToken ?? '';
      } catch {
        /* ignore */
      }
    }
    // error=666 是客户端约定「校验通过」的返回码
    return {
      error: 666,
      msg: {
        userId: token || `local_${Date.now()}`,
        sdkUserId: token || 'local',
        sign: 'bwxx_local_sign',
        timestamp: Math.floor(Date.now() / 1000),
      },
    };
  }

  /** 简易 GM 接口: /gm/command?key=xxx&action=... */
  private async handleGm(path: string, url: URL, res: http.ServerResponse, body: string): Promise<void> {
    const cfg = this.deps.config;
    if (url.searchParams.get('key') !== cfg.gmKey) {
      return this.json(res, 403, { success: false, error: 'gm key 错误' });
    }
    const action = url.searchParams.get('action') ?? path.replace('/gm/', '');
    const repo = this.deps.repo;
    const world = this.deps.world;
    const arg = (n: string): string => url.searchParams.get(n) ?? '';
    let payload: unknown = null;
    try {
      payload = body ? JSON.parse(body) : null;
    } catch {
      /* ignore */
    }

    switch (action) {
      case 'online':
        return this.json(res, 200, {
          success: true,
          count: world.onlineCount,
          players: [...world.onlineByRid.values()].map((s) => ({
            rid: s.rid,
            name: s.player?.name,
            lev: s.player?.lev,
            remote: s.remote,
            onlineSec: Math.floor((Date.now() - (s.player?.onlineAt ?? Date.now())) / 1000),
          })),
        });

      case 'mail': {
        const rid = Number(arg('rid'));
        if (!rid) return this.json(res, 400, { success: false, error: '缺少 rid' });
        const title = arg('title') || '系统补偿';
        const content = arg('content') || 'GM 发放';
        const items = (payload as { items?: unknown[] } | null)?.items ?? [];
        const id = world.sendSystemMail(rid, title, content, items);
        return this.json(res, 200, { success: true, mailId: id });
      }

      case 'ban': {
        const accountId = Number(arg('account_id'));
        const on = arg('on') !== '0';
        repo.setAccountBanned(accountId, on, arg('reason') || 'GM 封停');
        if (on) {
          for (const s of world.sessions.values()) {
            if (s.account?.id === accountId) s.kick('账号已被封停', 0);
          }
        }
        return this.json(res, 200, { success: true });
      }

      case 'broadcast': {
        const msg = arg('msg');
        if (!msg) return this.json(res, 400, { success: false, error: '缺少 msg' });
        const n = world.broadcast(Number(arg('cmd')) || 10400, { msg, channel: 1, name: '系统' });
        return this.json(res, 200, { success: true, sent: n });
      }

      case 'save':
        for (const s of world.sessions.values()) {
          if (s.player && !s.player.saveAll()) return this.json(res, 503, { success: false, error: 'save failed; retry pending' });
        }
        return this.json(res, 200, { success: true });

      case 'stats': {
        const rows = repo['db'] as unknown;
        return this.json(res, 200, {
          success: true,
          online: world.onlineCount,
          sessions: world.sessions.size,
          db: Boolean(rows),
          modules: world.modules.map((m) => m.name),
        });
      }

      default:
        return this.json(res, 404, { success: false, error: `未知 GM 指令: ${action}` });
    }
  }

  private json(res: http.ServerResponse, code: number, data: unknown): void {
    const text = JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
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
