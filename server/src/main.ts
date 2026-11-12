/**
 * 服务端启动入口。
 *
 *   node src/main.ts            使用 server/config.json
 *   WS_PORT=9001 node src/main.ts
 */
import path from 'node:path';
import { loadConfig } from './core/config.ts';
import { initLog, createLogger } from './core/log.ts';
import { Db } from './db/db.ts';
import { Repo } from './db/repo.ts';
import { GameData } from './data/configLoader.ts';
import { loadProtocol } from './net/protocol.ts';
import { Gateway, createRegistry } from './net/gateway.ts';
import { World } from './game/world.ts';
import { Session } from './game/session.ts';
import { refreshDungeonDayIfNeeded } from './game/services/dungeonState.ts';
import { HttpApi } from './http/httpServer.ts';
import { createModules } from './game/modules/index.ts';
import {configureMirrorOccurrence} from './game/services/duanMirrorState.ts';
/** ★ 2026-10-29 武将上限（按 VIP）需要 `GameData` —— 见下面 `initHeroCap(data)` 的注释 */
import { initHeroCap } from './game/modules/hero.ts';
/** ★ 系统状态自动同步（改了数据自动推给客户端，避免"要刷新才看得见"） */
import { bootstrapSystemSync } from './game/services/systemSync.ts';
import type { ModuleRegistrar } from './game/types.ts';
import type { WebSocketConnection } from './net/wsServer.ts';

const cfg = loadConfig();
initLog(cfg.logLevel, path.join(cfg.logDir, 'server.log'));
const log = createLogger('boot');

const db = new Db(cfg.dbFile);
const repo = new Repo(db);
const data = new GameData(cfg.configDir);
/**
 * ★ 2026-10-29 合流 DSH 分支：**武将上限要按 VIP 算**
 * （`vip_data#2.type = 'hero_bag_num'`）⇒ 先把 `data` 注入 `hero.ts`。
 *
 * 不注入的话 `heroCapacity()` 只能退回基础值 100，
 * 会让老存档（如牧冬 `903/770`）**永远超上限、抽到武将也拿不到** ✗
 */
initHeroCap(data);
const protocol = loadProtocol(cfg);

const world = new World({ config: cfg, protocol, repo, data });
if (cfg.duanMirrorEvent) configureMirrorOccurrence(world, cfg.duanMirrorEvent);
const modules = createModules();
world.modules = modules;

/**
 * ★★ 系统状态自动同步：先把 `world` 注入，再让各模块 `register()` 里声明推送方式。
 *   顺序不能反 —— 模块注册时只登记「怎么推」，注入 world 后才能真推。
 */
bootstrapSystemSync(world);

/* ------------------------- 协议注册 ------------------------- */
const registry = createRegistry();
const registrar: ModuleRegistrar = {
  on(cmd, handler) {
    registry.set(cmd, (gctx) => {
      if (!(gctx.session as Session).acceptsCommands) return;
      const player = (gctx.session as Session).player;
      if (player) {
        try { refreshDungeonDayIfNeeded(player, world.now()); }
        catch (error) { world.log.error(`副本日界未更新，保留原档: ${String(error)}`); }
      }
      return handler({
        session: gctx.session as Session,
        cmd: gctx.cmd,
        data: gctx.data,
        world,
        deferReadQueries: true,
        reply: (rcmd, rdata) => gctx.reply(rcmd, rdata),
      });
    });
  },
};
for (const m of modules) m.register(registrar);

/* ------------------------- 网关 ------------------------- */
let gw!: Gateway;
gw = new Gateway({
  config: cfg,
  protocol,
  registry,
  onConnection: (conn: WebSocketConnection) => {
    const session = new Session(conn, gw, world);
    world.addSession(session);
    gw.bindSession(conn, session);
  },
  onClose: (conn: WebSocketConnection) => {
    const session = gw.getSession(conn) as Session | undefined;
    if (session) {
      session.cleanup();
      world.removeSession(session);
    }
  },
  onSessionTick: (session, now) => (session as Session | undefined)?.expireIfIdle(now),
});

gw.listen(cfg.wsPort, '0.0.0.0', () => {
  const stats = protocol.stats();
  const ci = data.sizeInfo();
  log.info('==========================================================');
  log.info(`  霸王雄心 服务端已启动   区服[${cfg.zoneId}] ${cfg.zoneName}`);
  log.info(`  WebSocket  ws://${cfg.publicHost}:${cfg.wsPort}   <- 客户端连这个`);
  log.info(`  HTTP API   http://${cfg.publicHost}:${cfg.httpPort}/index.php/server/lists`);
  log.info(`  协议表     发 ${stats.send} 条 / 收 ${stats.recv} 条, 已注册处理器 ${registry.size} 个`);
  log.info(`  配置表     ${ci.tables} 张`);
  log.info(`  已装载模块 ${modules.map((m) => m.name).join(', ')}`);
  log.info('==========================================================');
});

const httpApi = new HttpApi({ config: cfg, world, repo, data });
httpApi.listen(cfg.httpPort, '0.0.0.0', () => {
  log.info(`HTTP 接口监听 ${cfg.httpPort}`);
});

world.start();

/* ------------------------- 优雅退出 ------------------------- */
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`收到 ${signal}，正在保存并退出...`);
  let saved = false;
  try {
    saved = world.stop();
  } catch (e) {
    log.error(`世界停止异常: ${(e as Error).message}`);
  }
  gw.close(() => {
    httpApi.close(() => {
      db.close();
      log.info(saved ? '已保存并退出' : '退出时存在保存失败，请检查日志');
      process.exit(saved ? 0 : 1);
    });
  });
  // 兜底: 3 秒后强制退出
  setTimeout(() => process.exit(saved ? 0 : 1), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (e) => log.error(`未捕获异常: ${e.stack ?? e}`));
process.on('unhandledRejection', (e) => log.error(`未处理的 Promise 拒绝: ${String(e)}`));

export { world, repo, data, protocol, registry };
