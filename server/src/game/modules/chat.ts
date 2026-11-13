/**
 * 聊天系统（10400 世界/跨服频道, 10402 私聊）。
 *
 *   10400 S{channel, msg}                        -> R{channel, rid, platform, zone_id, name, sex, classes, lev, msg, guild_name, vip_lev, looks[], city}
 *   10402 S{id, platform, zone_id, msg}          -> R{t_id, t_platform, t_zone_id, rid, platform, zone_id, name, face, sex, lev, classes, guild, msg, looks[]}
 *
 * 原端公共频道：1世界、4军团、8跨服、13招募、14同省、15跨服攻城、16国家。
 * 当前公共频道均限本区，军团/国家分别按真实归属过滤。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Session } from '../session.ts';
import { getRes, ResType } from '../services/wallet.ts';
import { findHeroShare } from './heroShare.ts';
import {findEquipmentShare, equipmentPublication, equipmentTokenPattern, hasEquipmentCacheToken} from './equipmentShare.ts';
import { sendError } from './error.ts';
import {friendStateKey, type FriendState} from '../services/friendState.ts';
import {buildLooks} from './role.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {vipLevel} from './recharge.ts';
import {hasDuelShareToken,publishDuelChat,duelChatVisible} from './duelShare.ts';
import { readGuildRecruitHistory } from '../services/guildRecruitState.ts';
import {hasVideoToken,publishVideoChat,videoChatVisible,videoChatHistory} from '../services/videoGalleryChat.ts';
import {ChatReportError,submitChatReport} from '../services/chatReports.ts';
import {commitPrivateMessage,readPrivateHistory,clearPrivateHistory} from '../services/privateChatHistory.ts';

const CHAT_CD_MS = 1000;
const PUBLIC_CHANNELS = new Set([1, 4, 8, 13, 14, 15, 16]);
const chatCooldowns = new WeakMap<object, Map<number, number>>();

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
 * 普通文本只保留世界实例内存；已发布武将、装备和切磋分享另行持久保存，冷登录可重开原链接。
 */
interface ChatHistoryEntry {
  channel: number;
  rid: bigint | number;
  _guildId?: number;
  _realm?: number;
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
const chatHistories = new WeakMap<object, ChatHistoryEntry[]>();
function history(ctx: GameContext): ChatHistoryEntry[] {
  let entries = chatHistories.get(ctx.world);
  if (!entries) { entries = []; chatHistories.set(ctx.world, entries); }
  return entries;
}

/** 往聊天历史里追加一条（`broadcastSystem` / 玩家发言都走这里） */
function pushHistory(ctx: GameContext, entry: ChatHistoryEntry): void {
  const chatHistory = history(ctx);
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
  pushHistory(ctx, entry);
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
     * `arr2` 是请求者自己的SQL私聊副本，只读恢复，最多100条。
     */
    reg.on(NProto.S10413, (ctx) => this.onHistory(ctx));
    reg.on(NProto.S10418, (ctx) => this.onReportHistory(ctx));
    reg.on(NProto.S10414, (ctx) => this.onClearPrivateHistory(ctx));
    reg.on(NProto.S12095, (ctx) => this.onSubmitReport(ctx));
  }

  private onClearPrivateHistory(ctx:GameContext):void {
    if(!ctx.session.player)return;
    try{clearPrivateHistory(ctx,ctx.data.rid,ctx.data.channel);}
    catch(error){
      ctx.world.log.error(`私聊删除拒绝: ${String(error)}`);sendError(ctx,228);
      // Original mouse confirmation optimistically removes the local contact first.
      // A rolled-back SQL deletion must restore that contact through the real snapshot.
      this.refreshPrivateHistory(ctx);return;
    }
    // Original10414 has no response schema. Refresh through the existing history contract.
    this.refreshPrivateHistory(ctx);
  }

  private refreshPrivateHistory(ctx:GameContext):void {
    try{ctx.session.send(NProto.R10413,{arr1:[],arr2:readPrivateHistory(ctx)});}
    catch(error){ctx.world.log.error(`私聊历史刷新待重试: ${String(error)}`);}
  }

  private onSubmitReport(ctx:GameContext):void {
    if(!ctx.session.player)return;
    try{submitChatReport(ctx);}
    catch(error){
      if(!(error instanceof ChatReportError))ctx.world.log.error(`举报保存失败 rid=${ctx.session.player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R12095,{res:0,msg:error instanceof ChatReportError?error.message:'举报保存失败，请稍后重试'});return;
    }
    // Network failures after commit must not produce a contradictory failure receipt.
    ctx.session.send(NProto.R12095,{res:1,msg:'举报已记录'});
  }

  /** `S10418 {id}` exposes only the selected role's recent public messages, never private chat. */
  private onReportHistory(ctx:GameContext):void {
    const player=ctx.session.player;if(!player)return;
    const raw=ctx.data.id,rid=typeof raw==='bigint'?Number(raw):raw;
    if(typeof rid!=='number'||!Number.isSafeInteger(rid)||rid<=0||rid===player.rid){
      ctx.session.send(NProto.R10418,{id:typeof rid==='number'&&Number.isSafeInteger(rid)&&rid>0?BigInt(rid):0n,chat_log_list:[]});return;
    }
    const viewer=ctx.world.deps.repo.getRole(player.rid),target=ctx.world.deps.repo.getRole(rid);
    if(!viewer||viewer.zone_id!==player.row.zone_id||!target||target.zone_id!==viewer.zone_id){ctx.session.send(NProto.R10418,{id:BigInt(rid),chat_log_list:[]});return;}
    const chatLog=ctx.world.deps.repo.chatReportHistory({zoneId:viewer.zone_id,rid,guildId:viewer.guild_id,realm:viewer.realm,now:ctx.world.now()});
    ctx.session.send(NProto.R10418,{id:BigInt(rid),chat_log_list:chatLog});
  }

  /** `S10413 {}` → `R10413 {arr1, arr2}`（聊天历史） */
  private onHistory(ctx: GameContext): void {
    const cfg = ctx.world.deps.config;
    const player = ctx.session.player;
    if (!player) return;
    let privateHistory:Record<string,unknown>[];
    try{privateHistory=readPrivateHistory(ctx);}
    catch(error){ctx.world.log.error(`私聊历史来源异常: ${String(error)}`);sendError(ctx,228);return;}
    const combined = new Map<string, ChatHistoryEntry>();
    let recruits: ReturnType<typeof readGuildRecruitHistory> = [];
    let videos:Record<string,any>[]=[];
    try { recruits = readGuildRecruitHistory(ctx.world.deps.repo, player.row.zone_id); }
    catch (error) { ctx.world.log.error(`军团招募历史保留待核实: ${String(error)}`); }
    try{videos=videoChatHistory(ctx);}catch(error){ctx.world.log.error(`录像分享历史保留待核实: ${String(error)}`);}
    for (const entry of [...ctx.world.deps.repo.heroShareHistory(player.row.zone_id, ctx.world.now()), ...ctx.world.deps.repo.equipmentShareHistory(player.row.zone_id, ctx.world.now()), ...ctx.world.deps.repo.duelShareHistory(player.row.zone_id,cfg.platform,ctx.world.now()), ...recruits, ...videos, ...history(ctx)] as ChatHistoryEntry[]) {
      if (entry.zone_id !== player.row.zone_id || (entry.channel === 4 && (!entry._guildId || entry._guildId !== player.row.guild_id))) continue;
      if (entry.channel === 16 && entry._realm !== player.row.realm) continue;
      // Expired share links are omitted without deleting or mutating history during a query.
      const token = entry.msg.match(/\{hero_share,(\d+),[^,{}]+,([^,{}]+),(\d+)\}/);
      if (token && !findHeroShare(ctx, Number(token[1]))) continue;
      const equipmentTokens=[...entry.msg.matchAll(equipmentTokenPattern)];
      if(equipmentTokens.some(t=>!findEquipmentShare(ctx,Number(t[6]))))continue;
      if(hasDuelShareToken(entry.msg)&&!duelChatVisible(ctx,entry))continue;
      if(hasVideoToken(entry.msg)&&!videoChatVisible(ctx,entry))continue;
      combined.set(`${entry.rid}:${entry.sendtime}:${entry.msg}`, entry);
    }
    const chatHistory = [...combined.values()].sort((a,b) => a.sendtime - b.sendtime).slice(-CHAT_HISTORY_MAX);
    ctx.session.send(NProto.R10413, {
      /** `arr1` = 最近的全服/系统消息（最新的在后，与实时推送顺序一致） */
      arr1: chatHistory.map((e) => ({ ...e })),
      /** Only the requesting player's own committed private copies. */
      arr2: privateHistory,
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

    const channel = ctx.data.channel;
    if (typeof channel !== 'number' || !PUBLIC_CHANNELS.has(channel) || (channel === 4 && !player.row.guild_id)) { sendError(ctx, 228); return; }
    let lastChatAt = chatCooldowns.get(ctx.world);
    if (!lastChatAt) { lastChatAt = new Map(); chatCooldowns.set(ctx.world, lastChatAt); }
    const now = ctx.world.now(), last = lastChatAt.get(player.rid);
    // A newly issued one-time share token has its own durable creation cooldown.
    if (!msg.includes('hero_share') && last !== undefined && now * 1000 - last < CHAT_CD_MS) return;
    const payload = buildPublicChat(session, channel, msg, ctx.world.deps.config.platform);
    const entry: ChatHistoryEntry = {
      channel,
      rid: player.rid,
      sendtime: now,
      _guildId: channel === 4 ? player.row.guild_id : 0,
      _realm: player.row.realm,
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
    };

    // Each share's existing transaction also owns the evidence write. Failure in either
    // rolls back both; public broadcasts and memory cooldowns happen only after commit.
    let publication:((record:()=>void)=>void)|undefined;
    try{
      // One path: valid player names may themselves contain another token's name.
      if(hasVideoToken(msg))publication=record=>publishVideoChat(ctx,entry,record);
      else if(hasDuelShareToken(msg))publication=record=>publishDuelChat(ctx,entry,record);
      else{
        if(msg.includes('hero_share')&&hasEquipmentCacheToken(msg))throw Error('Mixed share tokens');
        if(msg.includes('hero_share')){
          const token=msg.match(/^\{hero_share,([1-9]\d*),([^,{}]+),([^,{}]+),([1-9]\d*)\}$/);
          const share = token && findHeroShare(ctx, Number(token[1]));
          if (!share || share.rid !== player.rid || share.channel !== channel || token![3] !== ctx.world.deps.config.platform || Number(token![4]) !== player.row.zone_id) throw Error('Invalid share token');
          publication=record=>ctx.world.deps.repo.publishHeroShare(Number(token![1]),player.rid,entry,now,record);
        }else if(hasEquipmentCacheToken(msg)){
          const id=equipmentPublication(ctx,msg);
          publication=record=>ctx.world.deps.repo.publishEquipmentShare(id,player.rid,entry,now,record);
        }
      }
      ctx.world.deps.repo.appendChatReportHistory({zoneId:player.row.zone_id,rid:player.rid,channel,
        guildId:channel===4?player.row.guild_id:0,realm:channel===16?player.row.realm:0,content:msg,now},publication);
    }
    catch(error){ctx.world.log.error(`聊天举报记录保存失败 rid=${player.rid}: ${String(error)}`);sendError(ctx,228);return;}
    lastChatAt.set(player.rid, now * 1000);
    pushHistory(ctx, entry);

    // 世界频道广播给所有在线玩家（含自己）
    ctx.world.broadcast(NProto.R10400, payload, s => s.player?.row.zone_id === player.row.zone_id && (channel !== 4 || s.player.row.guild_id === player.row.guild_id) && (channel !== 16 || s.player.row.realm === player.row.realm));
    ctx.world.log.debug(`[聊天:${channel}] ${player.name}: ${msg}`);
  }

  private onPrivateChat(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;

    const msg = sanitize(String(ctx.data.msg ?? ''));
    if (!msg) return;

    // Cached public links carry channel visibility; private publication is separate work.
    if(hasEquipmentCacheToken(msg)||hasDuelShareToken(msg)||hasVideoToken(msg)){sendError(ctx,228);return;}

    const cfg = ctx.world.deps.config;
    const rawId = ctx.data.id;
    const targetRid = typeof rawId === 'bigint' ? Number(rawId) : rawId;
    if (typeof targetRid !== 'number' || !Number.isSafeInteger(targetRid) || targetRid <= 0 ||
      ctx.data.platform !== cfg.platform || ctx.data.zone_id !== player.row.zone_id) {
      sendError(ctx, 228); return;
    }
    if (targetRid === player.rid) { sendError(ctx, 1008008); return; }
    const row = ctx.world.deps.repo.getRole(targetRid);
    if (!row) { sendError(ctx, 1013001); return; }
    if (row.zone_id !== player.row.zone_id) { sendError(ctx, 228); return; }
    // Read durable relations without creating nodes, rotating daily gifts or flushing players.
    // The original table has no private-chat blacklist text; reject with its generic bad request.
    try {
      const raw = ctx.world.deps.repo.getGlobal(friendStateKey(player.row.zone_id));
      if (raw) {
        const users = (JSON.parse(raw) as FriendState).users;
        if (users[String(player.rid)]?.blocked.includes(targetRid) || users[String(targetRid)]?.blocked.includes(player.rid)) {
          sendError(ctx, 228); return;
        }
      }
    } catch (error) {
      ctx.world.log.error(`私聊关系读取失败 rid=${player.rid}: ${String(error)}`);
      sendError(ctx, 228); return;
    }
    const target = ctx.world.getOnline(targetRid);
    if (!target?.player || target.isClosed || target.player.rid !== targetRid || target.player.row.zone_id !== row.zone_id) {
      sendError(ctx, 1008007); return;
    }

    const looks = buildLooks(previewPlayer(player));
    let payload: Record<string, unknown> = {
      t_id: BigInt(targetRid),
      t_platform: cfg.platform,
      t_zone_id: row.zone_id,
      rid: BigInt(player.rid),
      platform: cfg.platform,
      zone_id: player.row.zone_id,
      name: player.name,
      face: looks.find(look => look.key === 1)?.val ?? 0,
      sex: player.row.sex,
      lev: player.row.lev,
      classes: player.row.career,
      guild: player.row.guild_name ?? '',
      msg,
      looks,
    };

    try{payload=commitPrivateMessage(ctx,targetRid,payload);}
    catch(error){ctx.world.log.error(`私聊保存拒绝: ${String(error)}`);sendError(ctx,228);return;}
    // Committed acceptance is durable even if a socket disappears before notification.
    try{target.send(NProto.R10402,payload);}catch(error){ctx.world.log.error(`私聊已保存，收件通知待恢复: ${String(error)}`);}
    try{ctx.reply(NProto.R10402,payload);}catch(error){ctx.world.log.error(`私聊已保存，发送者回显待恢复: ${String(error)}`);}
  }

}

/** Shared live profile projection for ordinary public chat and committed guild recruitment. */
export function buildPublicChat(session: Session, channel: number, msg: string, platform: string): Record<string, unknown> {
    const player = session.player!;
    const view = previewPlayer(player);
    return {
      channel,
      rid: BigInt(player.rid),
      platform,
      zone_id: player.row.zone_id,
      name: player.name,
      sex: player.row.sex,
      classes: player.row.career,
      lev: player.row.lev,
      msg,
      guild_name: player.row.guild_name ?? '',
      vip_lev: vipLevel(view),
      looks: buildLooks(view),
      city: String(view.read<{city?:string}>('role')?.city ?? ''),
    };
}

/** 简易敏感词/长度过滤，可在 config.json 扩展 */
function sanitize(msg: string): string {
  const t = msg.replace(/[\r\n\t]/g, ' ').trim();
  if (t.length > 120) return t.slice(0, 120);
  return t;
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
