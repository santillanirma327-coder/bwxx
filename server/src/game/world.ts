import {syncVipAttributes} from './services/vipAttributeSync.ts';
import {syncTitleAttributes} from './services/titleAttributeSync.ts';
/** 世界: 在线会话管理、全服广播、定时落盘 */
import type { ServerConfig } from '../core/config.ts';
import type { ProtocolRegistry } from '../net/protocol.ts';
import type { Repo, RoleRow } from '../db/repo.ts';
import type { RankEntry } from './modules/rank.ts';
import { computeFightCapacity } from './modules/role.ts';
import { getHangup } from './modules/hangup.ts';
import { getArenaSave } from './modules/arena.ts';
import { getDungeonSave } from './modules/dungeon.ts';
import { clearedEndlessFloors } from './services/progress.ts';
import { getRgmanSave } from './modules/rgman.ts';
import { settleGuildBoss } from './modules/boss.ts';
import { settleActBs } from './modules/actBs.ts';
import { refreshSiege } from './modules/siege.ts';
import { settleOnlineGift } from './modules/olgift.ts';
import { settleTrialRanking } from './services/trialRanking.ts';
import { settleMingzhaoRanking } from './services/mingzhaoRanking.ts';
import { settleSwordSeason } from './services/swordState.ts';
import { settleDragonSeason } from './services/dragonArenaState.ts';
import { settleQuickActivity } from './services/quickActivity.ts';
import type { GameData } from '../data/configLoader.ts';
import type { Session } from './session.ts';
import type { GameModule } from './types.ts';
import { Player } from './player.ts';
import { settleAnimalSoul } from './modules/animalSoul.ts';
import { settleLookExpiry } from './modules/look.ts';
import { settleRankTitles } from './services/rankTitles.ts';
import { pushMailList } from './modules/mail.ts';
import { createLogger } from '../core/log.ts';
import { previewPlayer } from './services/previewPlayer.ts';

// Modules observed together in rankEntry; this is a request-local SQL batch,
// not a player-state cache. Unlisted/conditional modules retain lazy reads.
const fightProjectionModules = ['dgn', 'animalSoul', 'heroMethod', 'heroAttic',
  'artifact', 'tactics', 'horse', 'rune', 'soulBook', 'title'] as const;
const rankProjectionModules = ['dungeon', ...fightProjectionModules, 'hangup', 'arena', 'rgman'] as const;

type ArenaRankEntry = Pick<RankEntry, 'player' | 'arenaPoint'>;
type FightRankEntry = Pick<RankEntry, 'player' | 'fc'>;
type ProjectedRankEntry = RankEntry | ArenaRankEntry | FightRankEntry;
type RankScope = 'full' | 'arena' | 'fc';

export interface WorldDeps {
  config: ServerConfig;
  protocol: ProtocolRegistry;
  repo: Repo;
  data: GameData;
}

export class World {
  readonly sessions = new Map<string, Session>();
  readonly onlineByRid = new Map<number, Session>();
  private unsavedPlayers = new Map<number, Player>();
  private pendingLogouts = new Map<number, { player: Player; at: number }>();
  private presenceChanges = new Set<number>();
  private presenceTimer: NodeJS.Timeout | null = null;
  private rankTitleTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  readonly log = createLogger('world');
  readonly startedAt = Date.now();
  /** 已装载的业务模块（进场时按顺序下发初始数据） */
  modules: GameModule[] = [];
  /** 服务器时间偏移（秒），GM 的「设服务器时间」指令会改它 */
  timeOffset = 0;
  private timer: NodeJS.Timeout | null = null;

  /** 服务器当前时间（秒，含 GM 偏移） */
  now(): number {
    return Math.floor(Date.now() / 1000) + this.timeOffset;
  }

  readonly deps: WorldDeps;

  constructor(deps: WorldDeps) {
    this.deps = deps;
  }

  get onlineCount(): number {
    return this.onlineByRid.size;
  }

  addSession(s: Session): void {
    this.sessions.set(s.id, s);
  }

  removeSession(s: Session): void {
    this.sessions.delete(s.id);
  }

  addOnline(s: Session): void {
    if (s.player && this.onlineByRid.get(s.player.rid) !== s) {
      this.onlineByRid.set(s.player.rid, s);
      this.invalidateRank();
      this.queuePresence(s.player.rid);
    }
  }

  removeOnline(s: Session): void {
    if (s.player) {
      const cur = this.onlineByRid.get(s.player.rid);
      if (cur === s) {
        this.onlineByRid.delete(s.player.rid);
        this.invalidateRank();
        // Presence uses the same real epoch seconds as login, independently of the GM clock.
        this.pendingLogouts.set(s.player.rid, { player: s.player, at: Math.floor(Date.now() / 1000) });
        this.saveLogout(s.player.rid);
        this.queuePresence(s.player.rid);
      }
    }
    this.removeSession(s);
  }

  private queuePresence(rid: number): void {
    if (this.stopping) return;
    this.presenceChanges.add(rid);
    if (this.presenceTimer) return;
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null;
      const rids = [...this.presenceChanges];
      this.presenceChanges.clear();
      for (const module of this.modules) {
        try { module.onPresenceChanged?.(this, rids); }
        catch (error) { this.log.error(`模块 ${module.name} 在线状态推送失败: ${String(error)}`); }
      }
    }, 0);
    this.presenceTimer.unref();
  }

  /** Called only after a durable identity mutation, separately from owning-session changes. */
  notifyRoleProfileChanged(rid: number): void {
    if (this.stopping) return;
    for (const module of this.modules) {
      try { module.onRoleProfileChanged?.(this, [rid]); }
      catch (error) { this.log.error(`模块 ${module.name} 角色资料推送失败: ${String(error)}`); }
    }
  }

  /** A failed save must not make an offline friend appear absent since their login. */
  pendingLogoutAt(rid: number): number | undefined {
    return this.pendingLogouts.get(rid)?.at;
  }

  private saveLogout(rid: number): void {
    const pending = this.pendingLogouts.get(rid);
    if (!pending) return;
    try {
      this.deps.repo.transaction(() => this.deps.repo.updateRoleFields(rid, { last_logout_at: pending.at }));
      pending.player.row.last_logout_at = pending.at;
      const online = this.onlineByRid.get(rid)?.player;
      if (online?.rid === rid) online.row.last_logout_at = pending.at;
      this.pendingLogouts.delete(rid);
    } catch (error) {
      this.log.error(`离线时刻保存失败，将重试 rid=${rid}: ${String(error)}`);
    }
  }

  getOnline(rid: number): Session | undefined {
    return this.onlineByRid.get(rid);
  }

  isOnline(rid: number): boolean {
    return this.onlineByRid.has(rid);
  }

  /** 广播给所有在线玩家（可过滤） */
  broadcast(cmd: number, data: Record<string, unknown> = {}, filter?: (s: Session) => boolean): number {
    let n = 0;
    for (const s of this.onlineByRid.values()) {
      if (s.isClosed) continue;
      if (filter && !filter(s)) continue;
      s.send(cmd, data);
      n++;
    }
    return n;
  }

  /** 给某个玩家发系统邮件 */
  sendSystemMail(rid: number, title: string, content: string, items: unknown[] = [], keepDays = 30): number {
    const now = Math.floor(this.now());
    const mailId = this.deps.repo.addMail({
      rid,
      title,
      content,
      sender: '系统',
      items: JSON.stringify(items),
      status: 0,
      created_at: now,
      expire_at: now + keepDays * 86400,
    });
    pushMailList(this,rid);
    return mailId;
  }

  /** 邮件行 -> 客户端结构（字段名按 19121/19123 等协议对齐，后续按协议表微调） */
  mailToProto(mailId: number): Record<string, unknown> {
    const m = this.deps.repo.getMail(mailId, 0) ?? null;
    return m ? { id: m.id, title: m.title, content: m.content, status: m.status, time: m.created_at } : { id: mailId };
  }

  start(): void {
    this.stopping = false;
    try { settleQuickActivity(this); }
    catch (error) { this.log.error('速战达人结算失败，将重试: '+String(error)); }
    if (this.timer) return;
    try { settleTrialRanking(this); }
    catch (error) { this.log.error(`守卫荆州排行启动结算失败，将重试: ${String(error)}`); }
    if (this.modules.some(m => m.name === 'mingzhao')) {
      try { settleMingzhaoRanking(this, true); }
      catch (error) { this.log.error(`冥沼排行启动结算失败，将重试: ${String(error)}`); }
    }
    try { settleSwordSeason(this); }
    catch (error) { this.log.error(`剑门赛期启动结算失败，将重试: ${String(error)}`); }
    try { settleDragonSeason(this); }
    catch (error) { this.log.error('龙战赛期启动结算失败，将重试: '+String(error)); }
    this.timer = setInterval(() => this.tick(), 10_000);
    this.log.info('世界心跳启动');
  }

  stop(): boolean {
    this.stopping = true;
    if (this.presenceTimer) clearTimeout(this.presenceTimer);
    this.presenceTimer = null;
    if (this.rankTitleTimer) clearTimeout(this.rankTitleTimer);
    this.rankTitleTimer = null;
    this.presenceChanges.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const s of this.sessions.values()) s.cleanup();
    this.retrySaves();
    if (this.unsavedPlayers.size) this.log.error(`停服时仍有 ${this.unsavedPlayers.size} 个角色未保存`);
    if (this.pendingLogouts.size) this.log.error(`停服时仍有 ${this.pendingLogouts.size} 个角色离线时刻未保存`);
    return this.unsavedPlayers.size === 0 && this.pendingLogouts.size === 0;
  }

  private tick(): void {
    if (this.modules.some(m => m.name === 'title')) settleRankTitles(this,
      [...this.onlineByRid.values()].filter(s => !s.isClosed && !!s.player).map(s => s.player!));
    try { settleQuickActivity(this); }
    catch (error) { this.log.error('速战达人结算失败，将重试: '+String(error)); }
    try { settleDragonSeason(this); }
    catch (error) { this.log.error('龙战赛期结算失败，将重试: '+String(error)); }
    try { settleTrialRanking(this); }
    catch (error) { this.log.error(`守卫荆州排行每日结算失败，将重试: ${String(error)}`); }
    if (this.modules.some(m => m.name === 'mingzhao')) {
      try { settleMingzhaoRanking(this, true); }
      catch (error) { this.log.error(`冥沼排行每周结算失败，将重试: ${String(error)}`); }
    }
    try { settleSwordSeason(this); }
    catch (error) { this.log.error(`剑门赛期结算失败，将重试: ${String(error)}`); }
    try { settleGuildBoss(this); }
    catch (error) { this.log.error(`军团BOSS定时结算失败，将重试: ${String(error)}`); }
    try { settleActBs(this); }
    catch (error) { this.log.error(`单骑救主定时结算失败，将重试: ${String(error)}`); }
    try { refreshSiege(this); }
    catch (error) { this.log.error(`攻城指挥者每日更新失败，将重试: ${String(error)}`); }
    for (const s of this.sessions.values()) {
      if (s.player) {
        getDungeonSave(s.player, this.now()); settleOnlineGift(s.player, this.now());
        if (this.modules.some(m => m.name === 'title')) syncTitleAttributes(s);
        if (this.modules.some(m => m.name === 'recharge')) syncVipAttributes(s);
        if (this.modules.some(m => m.name === 'look')) settleLookExpiry({session: s, world: this, cmd: 0, data: {}, reply() {}});
        if (this.modules.some(m => m.name === 'animalSoul')) settleAnimalSoul({ session: s, world: this, cmd: 20700, data: {}, reply() {} });
      }
      s.player?.flush();
    }
    this.retrySaves();
  }

  retainUnsavedPlayer(player: Player): void {
    this.unsavedPlayers.set(player.rid, player);
    this.invalidateRank();
  }

  private retrySaves(): void {
    for (const [rid, player] of this.unsavedPlayers) {
      if (player.flush(true)) this.unsavedPlayers.delete(rid);
    }
    for (const rid of this.pendingLogouts.keys()) this.saveLogout(rid);
  }

  /** 新建玩家对象 */
  createPlayer(row: import('../db/repo.ts').RoleRow): Player {
    const pending = this.unsavedPlayers.get(row.rid);
    if (pending) {
      return pending;
    }
    return new Player(this.deps.repo, row, () => this.now());
  }

  /** 排行榜快照（含离线玩家），带 30 秒缓存，避免每翻一页都扫全表 */
  private rankCaches = new Map<RankScope, { at: number; list: ProjectedRankEntry[] }>();

  private pendingRankPlayer(row: RoleRow): Player | undefined {
    const candidates = [this.onlineByRid.get(row.rid)?.player, this.unsavedPlayers.get(row.rid)];
    return candidates.find(player => player?.rid === row.rid && player.row.zone_id === row.zone_id);
  }

  private rankEntry(source: Player, scope: RankScope): ProjectedRankEntry {
    // Arena position needs no cultivation, combat power or dungeon history.
    // Omitted fields stay absent; the default full-ranking contract is unchanged.
    if (scope === 'arena') {
      const player = previewPlayer(source);
      return {player, arenaPoint: Number(getArenaSave(player).point ?? 0)};
    }
    if (scope === 'fc') {
      const player = previewPlayer(source, undefined, fightProjectionModules);
      return {player, fc: computeFightCapacity(player, this.deps.data)};
    }
    const player = previewPlayer(source, undefined, rankProjectionModules), dungeon = getDungeonSave(player);
    return { player, fc: computeFightCapacity(player, this.deps.data), stage: Number(getHangup(player).cur_id ?? 1),
      arenaPoint: Number(getArenaSave(player).point ?? 0), runningMan: clearedEndlessFloors(player),
      trialBest: dungeon.trial.best, ggzj: Number(getRgmanSave(player).hard_pass ?? 0) };
  }

  rankEntries(): RankEntry[];
  rankEntries(scope: 'arena'): ArenaRankEntry[];
  rankEntries(scope: 'fc'): FightRankEntry[];
  rankEntries(scope: RankScope = 'full'): ProjectedRankEntry[] {
    const now = Date.now();
    let cache = this.rankCaches.get(scope);
    let rebuilt = false;
    if (!cache || now - cache.at >= 30_000) {
      const list: ProjectedRankEntry[] = [];
      for (const row of this.deps.repo.allRoles(this.deps.config.zoneId)) {
        try { list.push(this.rankEntry(this.pendingRankPlayer(row) ?? new Player(this.deps.repo, row, () => this.now()), scope)); }
        catch { /* A corrupt role must not prevent the other real players from ranking. */ }
      }
      cache = { at: now, list };
      this.rankCaches.set(scope, cache);
      rebuilt = true;
    }
    // Cache only detached snapshots. Refresh online/pending saves, and never expose the cached Player to callers.
    return cache.list.flatMap(entry => {
      // A rebuild already projected each live source in this synchronous call.
      // The next call must still refresh it, even without a dirty/version marker.
      const current = rebuilt ? undefined : this.pendingRankPlayer(entry.player.row);
      try { return [current ? this.rankEntry(current, scope) : { ...entry, player: previewPlayer(entry.player) }]; }
      catch { return []; }
    });
  }

  /** Fresh collection ownership; online objects include pending cultivation changes. */
  crossRankPlayers(): Player[] {
    return this.deps.repo.crossRankRoles().map(row =>
      previewPlayer(this.pendingRankPlayer(row) ?? new Player(this.deps.repo, row, () => this.now())));
  }

  /** 数据变化后让榜单缓存失效（升级/通关/擂台得分时调用） */
  invalidateRank(): void {
    this.rankCaches.clear();
    if (this.stopping || this.rankTitleTimer || !this.modules.some(m => m.name === 'title')) return;
    this.rankTitleTimer = setTimeout(() => {
      this.rankTitleTimer = null;
      if (!this.stopping) settleRankTitles(this,
        [...this.onlineByRid.values()].filter(s => !s.isClosed && !!s.player).map(s => s.player!));
    }, 0);
    this.rankTitleTimer.unref();
  }
}
