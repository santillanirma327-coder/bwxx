/** 服务端配置 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogLevelName } from './log.ts';
import {configuredDuanMirrorEvent, type DuanMirrorEvent} from './duanMirrorConfig.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
/** server/ 根目录 */
export const SERVER_ROOT = path.resolve(here, '..', '..');

export interface StarterItem {
  base_id: number;
  num: number;
  bind?: number;
}

export interface StarterHero {
  base_id: number;
  lev?: number;
  star?: number;
}

export interface StarterConfig {
  /** 新手初始等级 */
  level: number;
  /** 新手初始元宝/金币（对应 role.gold） */
  gold: number;
  /** 新手初始道具 */
  items: StarterItem[];
  /** 新手初始武将 */
  heroes: StarterHero[];
}

export interface MarketPoolEntry {
  /** 道具 base_id（item_data.get_data 的键） */
  base_id: number;
  num: number;
  price: number;
  /** 货币 label，默认 gold(元宝) */
  label?: string;
  discount?: number;
}

/**
 * ★★★ 新手保护（敌人数值收敛）配置 —— MIGRATE-1.3（Python 真实数值 + TypeScript 收敛保护）。
 *
 * 融合策略（见 `services/battle.ts: generateEnemyUnits()`）：
 *   ① **默认使用配置表真实数值**（Python 的正确做法，修复「低伤害秒杀」）——
 *      敌人属性 = `heroAttrs(敌人自己的 lev/star)`，与玩家武将同一套公式。
 *   ② **新手期可选开启保护**（TypeScript 的收敛机制）——
 *      满足任一条件时，敌人 hp/atk/def 被 `min()` 封顶（保证单调不降）：
 *        - 关卡号 ≤ `maxStageId`（前 N 关）
 *        - 我方队伍平均等级 < `maxPlayerLevel`
 *        - 我方总战力 < `maxPlayerPower`
 *   ③ 收敛上限全部走 `min(真实值, 上限)` ⇒ 玩家变强后上限自动失效，
 *      高等级怪永远不弱于低等级怪（越级战斗会失败）。
 */
export interface NewbieProtectionConfig {
  /** 总开关：false = 完全使用配置表真实数值（不复刻旧「按我方收敛」行为） */
  enabled: boolean;
  /** 新手保护生效的最大关卡号（例如 100 = 前 100 关） */
  maxStageId: number;
  /** 新手保护生效的我方队伍最大平均等级（队伍均级 < 该值时启用） */
  maxPlayerLevel: number;
  /** 新手保护生效的我方最大总战力（总战力 < 该值时启用） */
  maxPlayerPower: number;
  /** 收敛系数：每敌血量 ≤ 我方总血量 × hpRatio × 人数/(人数+1) */
  hpRatio: number;
  /** 收敛系数：每敌攻击 ≤ 我方总血量 × atkRatio × 人数/(人数+1) */
  atkRatio: number;
  /** 收敛系数：每敌防御 ≤ 我方平均攻击 × defRatio */
  defRatio: number;
}

export interface ServerConfig {
  /** 进程内唯一分区/区服 id */
  zoneId: number;
  zoneName: string;
  platform: string;
  /** 客户端要求的版本号（10000 回包 version 字段；空串表示不检查） */
  clientVersion: string;
  /** 对外声明的主机名（服务器列表里下发给客户端的 ip/host） */
  publicHost: string;
  /** WebSocket 网关端口（客户端连的就是这个） */
  wsPort: number;
  /** HTTP 登录/列表/公告端口 */
  httpPort: number;
  /** 允许客户端使用的 cli_ver 白名单，空数组表示不校验 */
  allowClientVers: string[];
  /** 开服时间（秒），10012 回包的 open_time */
  openTime: number;
  /** 世界等级（10006 回包 world_lev） */
  worldLevel: number;
  /** 可选的一次性镜像段位赛排期；未配置时不复刻历史活动。 */
  duanMirrorEvent?: DuanMirrorEvent;
  protocolDir: string;
  configDir: string;
  dbFile: string;
  logDir: string;
  logLevel: LogLevelName;
  /** 心跳超时（毫秒）：超过则断线 */
  heartbeatTimeoutMs: number;
  /** 无用户操作自动下线（毫秒）；0禁用，心跳/自动轮询不续期。 */
  idleTimeoutMs: number;
  /** 单连接每秒完整游戏协议帧上限（合包分别计数、拆包只计一次），0 表示不限 */
  maxFramesPerSecond: number;
  /** 未实现协议是否返回安全默认包 */
  defaultReply: boolean;
  /** 占位素材目录（缺失资源兜底用） */
  placeholderDir: string;
  /** GM 后台口令 */
  gmKey: string;
  authMode: 'local' | 'ticket';
  authSecret: string;
  gmAccessMode: 'local' | 'admin' | 'disabled';
  gmAccounts: string[];
  simulatedChargeMode: 'local' | 'disabled';
  /** 新手初始存档（可在 config.json 里改） */
  starter: StarterConfig;
  /** ★ 新手保护（敌人数值收敛）配置，可在 config.json 的 `newbieProtection` 里覆盖 */
  newbieProtection: NewbieProtectionConfig;
  /**
   * 客户端游戏文件目录 —— 原生启动器会把整个游戏从 HTTP 热加载，
   * 服务端在 /sgh5/formal/mling/mini/ 下静态托管这个目录。
   * 默认指向解包出来的 apk_src/assets/game。
   */
  gameWebRoot: string;
  /**
   * 游戏文件补丁覆盖目录（相对 gameWebRoot 的路径优先从这里取）。
   * tools/build_client.js 会把改造过的文件（platformEx / 服务器列表 / JS）写到这里，
   * 保证「HTTP 托管的游戏」与「APK 内的游戏」是同一份改造版。
   */
  gameOverrideRoot: string;
  /**
   * ★ APK 自带资源兜底目录（`霸王雄心.apk` 解出的 `assets/game/resource`）。
   * 我们的 CDN 资源包比 APK 新，但 APK 里有 375 个 CDN 没有的文件
   * （181 json / 170 png / 24 jpg）。缺失时优先用这里的真文件，最后才走占位内容。
   * 见 `tools/compare_apk_resources.js`。
   */
  apkFallbackRoot: string;
  /**
   * 集市（12110）商品池。原池子在丢失的服务端数据里，客户端只有图集，
   * 因此这里按作者提供的游戏截图整理了一份默认货架（道具 id 均来自真实 item_data），
   * 键是集市类型: 1武将 2魂石 3神兵 4锦囊 5混玉 6其它。
   * 留空的类型会退化成「按 item_data 分组自动生成（排除神器）」，保证货架不空。
   */
  marketPool: Record<string, MarketPoolEntry[]>;
}

function env(name: string, def: string): string {
  const v = process.env[name];
  return v === undefined || v === '' ? def : v;
}

function envInt(name: string, def: number): number {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : def;
}

const cfgFile = path.join(SERVER_ROOT, 'config.json');

function loadFileConfig(): Partial<ServerConfig> {
  if (!fs.existsSync(cfgFile)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as Partial<ServerConfig>;
  } catch (e) {
    throw new Error(`config.json 解析失败: ${(e as Error).message}`);
  }
}

export function loadConfig(): ServerConfig {
  const file = loadFileConfig();
  const authMode = env('AUTH_MODE', file.authMode ?? 'local') as ServerConfig['authMode'];
  const authSecret = env('AUTH_SECRET', file.authSecret ?? '');
  const gmAccessMode = env('GM_ACCESS_MODE', file.gmAccessMode ?? (authMode === 'ticket' ? 'admin' : 'local')) as ServerConfig['gmAccessMode'];
  const simulatedChargeMode = env('SIMULATED_CHARGE_MODE', file.simulatedChargeMode ?? (authMode === 'ticket' ? 'disabled' : 'local')) as ServerConfig['simulatedChargeMode'];
  if (!['local', 'ticket'].includes(authMode) || !['local', 'admin', 'disabled'].includes(gmAccessMode) || !['local', 'disabled'].includes(simulatedChargeMode)) throw Error('认证/GM/模拟充值模式无效');
  if (authMode === 'ticket' && Buffer.byteLength(authSecret, 'utf8') < 32) throw Error('票据模式需要至少32字节AUTH_SECRET');
  if (gmAccessMode === 'admin' && authMode !== 'ticket') throw Error('管理员GM模式需要启用票据认证');
  const cfg: ServerConfig = {
    authMode, authSecret, gmAccessMode, simulatedChargeMode,
    gmAccounts: env('GM_ACCOUNTS', (file.gmAccounts ?? []).join(',')).split(',').map(s => s.trim()).filter(Boolean),
    zoneId: envInt('ZONE_ID', file.zoneId ?? 1),
    zoneName: env('ZONE_NAME', file.zoneName ?? '霸王雄心一区'),
    platform: env('PLATFORM', file.platform ?? 'inside'),
    clientVersion: env('CLIENT_VERSION', file.clientVersion ?? ''),
    publicHost: env('PUBLIC_HOST', file.publicHost ?? '127.0.0.1'),
    wsPort: envInt('WS_PORT', file.wsPort ?? 9001),
    httpPort: envInt('HTTP_PORT', file.httpPort ?? 9000),
    allowClientVers: file.allowClientVers ?? [],
    openTime: envInt('OPEN_TIME', file.openTime ?? Math.floor(Date.now() / 1000)),
    worldLevel: envInt('WORLD_LEVEL', file.worldLevel ?? 1),
    duanMirrorEvent: configuredDuanMirrorEvent(file.duanMirrorEvent, process.env.DUAN_MIRROR_EVENT),
    protocolDir: path.resolve(SERVER_ROOT, file.protocolDir ?? 'data/protocol'),
    configDir: path.resolve(SERVER_ROOT, file.configDir ?? 'data/config'),
    dbFile: path.resolve(SERVER_ROOT, env('DB_FILE', file.dbFile ?? 'data/save/game.db')),
    logDir: path.resolve(SERVER_ROOT, env('LOG_DIR', file.logDir ?? 'logs')),
    logLevel: (env('LOG_LEVEL', file.logLevel ?? 'info') as LogLevelName) ?? 'info',
    heartbeatTimeoutMs: envInt('HEARTBEAT_TIMEOUT_MS', file.heartbeatTimeoutMs ?? 90000),
    idleTimeoutMs: Math.max(0, envInt('IDLE_TIMEOUT_MS', file.idleTimeoutMs ?? 300000)),
    maxFramesPerSecond: envInt('MAX_FPS', file.maxFramesPerSecond ?? 60),
    defaultReply: (process.env.DEFAULT_REPLY ?? String(file.defaultReply ?? false)) !== 'false',
    placeholderDir: path.resolve(SERVER_ROOT, 'data/placeholders'),
    gmKey: env('GM_KEY', file.gmKey ?? 'bwxx-gm'),
    starter: {
      level: file.starter?.level ?? 1,
      gold: file.starter?.gold ?? 0,
      items: file.starter?.items ?? [],
      heroes: file.starter?.heroes ?? [],
    },
    /** ★ 新手保护默认值（与 TypeScript 原收敛公式同一组系数；范围按 MIGRATE-1.3 任务书） */
    newbieProtection: {
      enabled: file.newbieProtection?.enabled ?? true,
      maxStageId: file.newbieProtection?.maxStageId ?? 100,
      maxPlayerLevel: file.newbieProtection?.maxPlayerLevel ?? 10,
      maxPlayerPower: file.newbieProtection?.maxPlayerPower ?? 50000,
      hpRatio: file.newbieProtection?.hpRatio ?? 0.35,
      atkRatio: file.newbieProtection?.atkRatio ?? 0.08,
      defRatio: file.newbieProtection?.defRatio ?? 0.6,
    },
    gameWebRoot: path.resolve(SERVER_ROOT, env('GAME_WEB_ROOT', file.gameWebRoot ?? '../apk_src/assets/game')),
    gameOverrideRoot: path.resolve(SERVER_ROOT, env('GAME_OVERRIDE_ROOT', file.gameOverrideRoot ?? 'data/client_patch')),
    apkFallbackRoot: path.resolve(
      SERVER_ROOT,
      env('APK_FALLBACK_ROOT', file.apkFallbackRoot ?? '../build/_apk_game_assets')
    ),
    marketPool: file.marketPool ?? DEFAULT_MARKET_POOL,
  };
  return cfg;
}

/**
 * 集市默认货架 —— ★ **留空，改由 `shop.ts` 的 `poolFromItemData()` 按道具组自动生成**。
 *
 * 原来这里按作者截图硬编码了 3 个池子，但**类型映射是错的**：
 *   - `'3'` 注释写「神兵集市」，实际 `refreshShopType` 里 **3 = 魂石(Spirit)**，配的却是装备
 *   - `'4'` 配的是进阶丹/杜康，实际 **4 = 神兵(Weapon)**，应该是 11/13 组的武器
 *   - `'5'`（锦囊）`'6'`（混玉）**完全没配**
 * 客户端 `updateMoney` 明确要求：3 用元宝 / 4 用神器之魂 / 5 用兵法 / 6 用碎玉，
 * 也说明这 4 个集市各自卖不同的东西。
 *
 * `config.json` 里如果写了 `marketPool`，仍然优先生效（留给作者覆盖用）。
 * 改完记得把 `shop.ts` 的 `MARKET_POOL_VERSION` +1。
 */
const DEFAULT_MARKET_POOL: Record<string, MarketPoolEntry[]> = {};
