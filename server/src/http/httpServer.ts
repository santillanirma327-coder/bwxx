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
import { URL } from 'node:url';
import { StaticClient } from './staticClient.ts';
import { writeJson } from './response.ts';
export { serveNotice } from './staticClient.ts';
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

export class HttpApi {
  private log = createLogger('http');
  private server: http.Server;

  private deps: HttpDeps;
  private staticClient: StaticClient;

  constructor(deps: HttpDeps) {
    this.deps = deps;
    this.staticClient = new StaticClient(deps.config, () => this.serverListPayload());
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((e) => {
        if (res.headersSent) {
          if (!res.destroyed) res.destroy(e as Error);
          return;
        }
        if (res.destroyed) return;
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
    this.log.debug(`${req.method} ${url.pathname}${url.search}`);

    if (p === '/' || p === '/index.html' || p === '/sgh5/formal/mling/mini') {
      res.writeHead(302, { location: '/sgh5/formal/mling/mini/index.html' + url.search });
      res.end();
      return;
    }

    // 原生启动器会把整个游戏从 CDN 热加载，这里把游戏文件托管在同一路径下
    if (p.startsWith('/sgh5/formal/mling/')) return this.staticClient.serve(req, res, p);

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
      case '/api.php/pf/login': {
        const body = await readBody(req);
        return this.json(res, 200, this.pfLoginPayload(body, url));
      }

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
        if (p.startsWith('/gm/')) {
          const body = await readBody(req);
          return this.handleGm(p, url, res, body);
        }
        return this.json(res, 404, { success: false, error: 'not found', path: p });
    }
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

  private json = writeJson;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}
