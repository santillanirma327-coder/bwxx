/**
 * 聊天系统（10400 世界/跨服频道, 10402 私聊）。
 *
 *   10400 S{channel, msg}                        -> R{channel, rid, platform, zone_id, name, sex, classes, lev, msg, guild_name, vip_lev, looks[], city}
 *   10402 S{id, platform, zone_id, msg}          -> R{t_id, t_platform, t_zone_id, rid, platform, zone_id, name, face, sex, lev, classes, guild, msg, looks[]}
 *
 * channel 语义（按客户端 UI 推断，可在 config.json 中调整）:
 *   1 = 世界  2 = 国家  3 = 跨服
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Session } from '../session.ts';
import { getRes, ResType } from '../services/wallet.ts';

const CHAT_CD_MS = 1000;
const lastChatAt = new Map<number, number>();

/**
 * ★ 系统频道号 = **101**（`MsgEumn.ChatChannel.System = 101`）。
 *
 * 客户端 `ChatCtrl.On10400` 直接按 `channel` 归类：
 * ```js
 * n.prefix = n.channel;                       // 决定落在哪个页签
 * this.m_curModel.ShowMsg(n);
 * ```
 * 所以服务端只要推一条 `R10400 { channel: 101, msg: "..." }`，
 * 玩家就会在聊天面板的「系统」页签里看到播报。
 *
 * 官方用这个频道播报：抽到五星武将 / 出整只神器 / 战法激活等"值得炫耀"的事件。
 */
export const CHAT_CHANNEL_SYSTEM = 101;

/**
 * ★★★ **全服聊天历史（内存环形缓冲，最多 120 条）**（2026-10 新增）。
 *
 * ## 为什么需要
 *
 * 客户端 `ChatCtrl.send10413()` 是**空包**，用来**拉取聊天历史**：
 * ```js
 * send10413=function(){ … var i={}; e.sendMsg(NProtoNum.S10413,i) }
 * On10413=function(t){ this.m_curModel.scmd10413Handler(t.netData) }   // 期望 arr1[] / arr2[]
 * send10414=function(t,e){ … s.rid=t, s.channel=e … }                  // 点某人的私聊
 * ```
 * 服务端原来**只广播（`R10400`）、从不保存**，`S10413` 也没注册
 * → **打开聊天面板是空的**（用户实测：「聊天里也没有显示」）。
 *
 * ⚠️ **只存内存**（重启即清空）。原版大概会持久化，但聊天记录不是关键数据，
 *   先保证"打开面板能看到刚才的消息"。
 */
interface ChatHistoryEntry {
  channel: number;
  rid: bigint;
  sendtime: number;
  platform: string;
  zone_id: number;
  name: string;
  sex: number;
  classes: number;
  lev: number;
  msg: string;
  guild_name: string;
  vip_lev: number;
  looks: { key: number; val: number; str: string }[];
  city: string;
}

const CHAT_HISTORY_MAX = 120;
const chatHistory: ChatHistoryEntry[] = [];

/** 往聊天历史里追加一条（`broadcastSystem` / 玩家发言都走这里） */
function pushHistory(entry: ChatHistoryEntry): void {
  chatHistory.push(entry);
  if (chatHistory.length > CHAT_HISTORY_MAX) chatHistory.splice(0, chatHistory.length - CHAT_HISTORY_MAX);
}

/**
 * 全服系统播报（所有在线玩家可见，含触发者自己）。
 *
 * @param ctx  游戏上下文
 * @param msg  播报正文（可以是带 HTML 颜色的富文本，客户端走 `MessageParser.GetMsgData`）
 * @param name 触发者名字（留空则显示为「系统」）
 */
export function broadcastSystem(ctx: GameContext, msg: string, name = ''): void {
  const cfg = ctx.world.deps.config;
  const entry: ChatHistoryEntry = {
    channel: CHAT_CHANNEL_SYSTEM,
    rid: 0n,
    sendtime: Math.floor(Date.now() / 1000),
    platform: cfg.platform,
    zone_id: cfg.zoneId,
    name: name || '系统',
    sex: 0,
    classes: 0,
    lev: 0,
    msg,
    guild_name: '',
    vip_lev: 0,
    looks: [],
    city: '',
  };
  /** ★ 先记历史，再广播（顺序无所谓，但放一起便于维护） */
  pushHistory(entry);
  ctx.world.broadcast(NProto.R10400, entry);
  ctx.world.log.info(`[系统播报] ${name ? name + ' ' : ''}${msg}`);
}

export class ChatModule implements GameModule {  readonly name = 'chat';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S10400, (ctx) => this.onWorldChat(ctx));
    reg.on(NProto.S10402, (ctx) => this.onPrivateChat(ctx));
    /**
     * ★★★ **`S10413` = 拉取聊天历史**（空包 → `R10413 {arr1[], arr2[]}`）。
     *
     * 客户端 `ChatCtrl.send10413()` 发空包，`On10413` 把 `arr1` 交给
     * `scmd10413Handler`。服务端原来**没注册**它 → **打开聊天面板空白**
     * （用户报：「发招募公屏并没有像泛游这样…聊天里也没有显示」）。
     *
     * `arr1` 的字段和 `R10400`（实时广播）**完全一致**，所以直接把历史原样回过去。
     * `arr2` 是私聊会话列表 —— 目前没有私聊持久化，回空数组。
     */
    reg.on(NProto.S10413, (ctx) => this.onHistory(ctx));
  }

  /** `S10413 {}` → `R10413 {arr1, arr2}`（聊天历史） */
  private onHistory(ctx: GameContext): void {
    const cfg = ctx.world.deps.config;
    ctx.session.send(NProto.R10413, {
      /** `arr1` = 最近的全服/系统消息（最新的在后，与实时推送顺序一致） */
      arr1: chatHistory.map((e) => ({ ...e })),
      /** `arr2` = 私聊会话列表（未持久化，先回空） */
      arr2: [],
      platform: cfg.platform,
      zone_id: cfg.zoneId,
    });
    ctx.world.log.info(`聊天历史下发 rid=${ctx.session.player?.rid ?? 0} 共 ${chatHistory.length} 条`);
  }

  private onWorldChat(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;

    const msg = sanitize(String(ctx.data.msg ?? ''));
    if (!msg) return;

    const last = lastChatAt.get(player.rid) ?? 0;
    if (Date.now() - last < CHAT_CD_MS) return;
    lastChatAt.set(player.rid, Date.now());

    const channel = Number(ctx.data.channel) || 1;
    const payload = this.buildChat(session, channel, msg);

    /** ★ 记进历史（否则打开面板看不到自己刚说的话） */
    pushHistory({
      channel,
      rid: player.rid,
      sendtime: Math.floor(Date.now() / 1000),
      platform: String(payload.platform ?? ''),
      zone_id: Number(payload.zone_id ?? 0),
      name: String(payload.name ?? ''),
      sex: Number(payload.sex ?? 0),
      classes: Number(payload.classes ?? 0),
      lev: Number(payload.lev ?? 0),
      msg,
      guild_name: String(payload.guild_name ?? ''),
      vip_lev: Number(payload.vip_lev ?? 0),
      looks: (payload.looks ?? []) as { key: number; val: number; str: string }[],
      city: String(payload.city ?? ''),
    });

    // 世界频道广播给所有在线玩家（含自己）
    ctx.world.broadcast(NProto.R10400, payload);
    ctx.world.log.debug(`[聊天:${channel}] ${player.name}: ${msg}`);
  }

  private onPrivateChat(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;

    const msg = sanitize(String(ctx.data.msg ?? ''));
    if (!msg) return;

    const targetRid = toNumber(ctx.data.id);
    const target = ctx.world.getOnline(targetRid);
    const cfg = ctx.world.deps.config;

    const payload: Record<string, unknown> = {
      t_id: BigInt(targetRid),
      t_platform: String(ctx.data.platform ?? cfg.platform),
      t_zone_id: Number(ctx.data.zone_id) || cfg.zoneId,
      rid: BigInt(player.rid),
      platform: cfg.platform,
      zone_id: cfg.zoneId,
      name: player.name,
      face: 0,
      sex: player.row.sex,
      lev: player.row.lev,
      classes: player.row.career,
      guild: '',
      msg,
      looks: [],
    };

    // 发给对方 + 回显给自己
    target?.send(NProto.R10402, payload);
    if (!target) {
      ctx.reply(NProto.R10402, { ...payload, msg: `【对方不在线】${msg}` });
      return;
    }
    ctx.reply(NProto.R10402, payload);
  }

  private buildChat(session: Session, channel: number, msg: string): Record<string, unknown> {
    const player = session.player!;
    const cfg = session.conn ? undefined : undefined;
    void cfg;
    return {
      channel,
      rid: BigInt(player.rid),
      platform: 'local',
      zone_id: player.row.zone_id,
      name: player.name,
      sex: player.row.sex,
      classes: player.row.career,
      lev: player.row.lev,
      msg,
      guild_name: '',
      vip_lev: player.row.vip_lev,
      looks: [],
      city: '',
    };
  }
}

/** 简易敏感词/长度过滤，可在 config.json 扩展 */
function sanitize(msg: string): string {
  const t = msg.replace(/[\r\n\t]/g, ' ').trim();
  if (t.length > 120) return t.slice(0, 120);
  return t;
}

function toNumber(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 供其它模块复用：角色当前资源快照 */
export function walletSnapshot(session: Session): Record<string, number> {
  const p = session.player;
  if (!p) return {};
  return {
    gold: getRes(p, ResType.gold),
    coin: getRes(p, ResType.coin),
  };
}
