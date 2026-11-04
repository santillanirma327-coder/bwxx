/**
 * 成就系统（协议段 125xx）。
 *
 *   12501 S{}            -> R{achieve_list[{id, progress, status}]}   成就列表（进场/打开面板）
 *   12502 R{id, progress}                                            进度更新推送
 *   12503 S{id}          -> R{res, msg, id}                          领取成就奖励
 *
 * 配置表 `achieve_data.achieve`（397 条 / 41 种 type）:
 *   { id, type, name, client_value(目标值), award(奖励描述符) }
 *   - `client_value` 是**目标值**（例：主角等级达到10级 → 10）
 *   - `progress` 上报"当前值"，客户端自己判断 progress >= client_value 可领
 *   - `status`: 0=进行中 1=可领取 2=已领取（客户端按这个画红点/按钮）
 *
 * ★ 服务端能自己算的 type（已实现）：
 *     1  主角等级        2  总战力        5  达到指定等级的武将数量
 *     9 累计获得指定星级武将  10 擂台积分  17 参与擂台后的排名
 *     20 过关斩将层数  55 觉醒人数  91/92 英魂激活/等级人数
 *     11 日常副本成功次数 21 守卫荆州层数 51 九州难度 63 四国之路层数
 *     12 将军府召唤次数 13 橙/红游历接取次数 14 献祭人数 60 云游完成轮数
 *   玩法实现后调一次即可（例如副本通关时 report 对应 id）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { getHeroes } from './hero.ts';
import { computeFightCapacity } from './role.ts';
import { pushRoleData } from './role.ts';
import {atticEntries,atticState,ATTIC_LOCAL} from '../services/heroAtticState.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
import { getDungeonSave } from '../services/dungeonState.ts';
import { heroAcquisitionProgress, gameplayAchievementProgress, rememberHeroAwakening, rememberTacticsSlots } from '../services/achievementProgress.ts';
import { friendProgress } from '../services/friendState.ts';
import { completedDiceRounds, type DiceProgress } from '../services/worldDiceProgress.ts';
import { getExattr, EquipAttrType } from '../services/item.ts';
import type { ItemStack } from './initialSave.ts';
import { assertEconomicState, assertEconomicRewardState } from '../services/welfareValidation.ts';
import { getWallet } from '../services/wallet.ts';
import { assertAchieveState } from '../services/achieveValidation.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { assertAchievementProgressState } from '../services/achievementProgressValidation.ts';
import { assertDungeonProgressState } from '../services/dungeonProgressValidation.ts';
import { assertAdventureProgressState } from '../services/adventureProgressValidation.ts';
import { assertArenaProgressState } from '../services/arenaProgressValidation.ts';
import { assertHeroProgressState } from '../services/heroProgressValidation.ts';
import { assertFormationProgressState } from '../services/formationProgressValidation.ts';
import { assertTacticsProgressState } from '../services/tacticsProgressValidation.ts';
import { assertWorldDiceProgressState } from '../services/worldDiceProgressValidation.ts';
import { assertBagProgressState } from '../services/welfareValidation.ts';

class AchieveRefusal extends Error {}

export interface AchieveEntry {
  /** 当前进度值 */
  progress: number;
  /** 0=进行中 1=可领取 2=已领取 */
  status: number;
}

export interface AchieveSave {
  /** v2 repairs level/star counts; v3 repairs premature feature-unlock rewards. */
  snapshot_version?: number;
  /** 成就 id -> 记录 */
  entries: Record<string, AchieveEntry>;
}

export function getAchieveSave(player: Player): AchieveSave {
  assertAchieveState(player);
  const save = player.get<AchieveSave>('achieve', () => ({ entries: {} }));
  save.entries ??= {};
  return save;
}

interface AchieveRow {
  id: number;
  type: number;
  name?: string;
  client_value?: number;
  award?: unknown;
}

export class AchieveModule implements GameModule {
  readonly name = 'achieve';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('achieve', (session) => this.pushList(qctx(session)));
    reg.on(NProto.S12501, (ctx) => this.pushList(ctx));
    reg.on(NProto.S12503, (ctx) => this.onClaim(ctx));
  }

  onEnter(ctx: GameContext): void {
    try { this.refresh(ctx.session.player ?? null, ctx); }
    catch (error) { ctx.world.log.error(`成就登录存档异常: ${String(error)}`); }
    this.pushList(ctx);
  }

  /** 把服务端能自己算的成就进度刷新一遍 */
  private refresh(player: Player | null, ctx: GameContext): void {
    if (!player) return;
    assertBagProgressState(player, ctx.world.deps.data);
    const friends = ctx.world.deps.repo?.getGlobal
      ? friendProgress(ctx.world.deps.repo, player.row.zone_id, player.rid) : { count: 0, given: 0 };
    assertDungeonProgressState(player);
    assertAdventureProgressState(player);
    assertArenaProgressState(player);
    assertHeroProgressState(player);
    assertFormationProgressState(player);
    assertTacticsProgressState(player);
    assertWorldDiceProgressState(player);
    atticState(ctx.world.deps.data, player);
    assertAchievementProgressState(player);
    const data = ctx.world.deps.data;
    const save = getAchieveSave(player);
    const rows = data.records<AchieveRow>('achieve_data', 'achieve');
    const heroes = getHeroes(player).heroes;
    const acquired = heroAcquisitionProgress(player, heroes);
    const awakened = rememberHeroAwakening(player, heroes, data);
    const tacticsSlots = rememberTacticsSlots(player, heroes, data);
    const actions = gameplayAchievementProgress(player);
    const actionCount = (key: keyof typeof actions): number => Number.isSafeInteger(actions[key]) && actions[key] >= 0 ? actions[key] : 0;
    const fc = computeFightCapacity(player, data);
    const dungeon = getDungeonSave(player);
    // 过关斩将使用副本 type=1 的历史记录；1010001 对应第1层。
    const endlessFloor = Object.entries(dungeon.his).reduce((max, [key, entry]) => {
      const id = Number(key);
      if (entry.count <= 0 || id < 1010001 || id > 1011200) return max;
      return Math.max(max, id - 1010000);
    }, 0);
    let dailyCompletions = 0, jiuzhouDifficulty = 0;
    const countryFloors = [0, 0, 0, 0];
    for (const [id, entry] of Object.entries(dungeon.his)) {
      if (!Number.isSafeInteger(entry.count) || entry.count <= 0) continue;
      const stage = data.record<{ type: number; diff: number; pass: number }>('dungeon_data', 'baseConfig', id);
      if (!stage) continue;
      if (stage.type >= 2 && stage.type <= 6) dailyCompletions += entry.count;
      if (stage.type === 7) jiuzhouDifficulty = Math.max(jiuzhouDifficulty, Number(stage.diff) || 0);
      if (stage.type >= 8 && stage.type <= 11)
        countryFloors[stage.type - 8] = Math.max(countryFloors[stage.type - 8], Number(stage.pass) || 0);
    }

    const readModule = <T>(key: string): T | null => player.peek?.<T>(key) ??
      ctx.world.deps.repo?.loadModule<T | null>(player.rid, key, null) ?? null;
    const positions = Object.entries(readModule<{ pos?: Record<string, number> }>('formation')?.pos ?? {});
    const equipped = new Set<number>();
    let mainWeaponLevel = 0;
    if (positions.length === 6 && new Set(positions.map(([, id]) => id)).size === 6 &&
      positions.every(([pos, id]) => /^[1-6]$/.test(pos) && Number.isSafeInteger(id) && id > 0)) {
      const inventory = new Map((readModule<{ items: ItemStack[] }>('bag')?.items ?? []).map(item => [item.id, item]));
      const levels = positions.map(([, id]) => {
        const hero = heroes.find(h => h.id === id), entries = hero?.weapon_list ?? [];
        const entry = entries.find(e => e.pos === 1), item = entry && inventory.get(entry.id);
        const info = hero && data.record<{ weapon_id: number; need_star: number }>('hero_weapon_data', 'base_info', hero.base_id);
        if (!hero || entries.length !== 1 || !entry || !item || !info || item.num !== 1 || info.weapon_id !== entry.base_id ||
          item.base_id !== entry.base_id || hero.star < info.need_star || equipped.has(entry.id)) return 0;
        equipped.add(entry.id);
        const level = Number(item.lev ?? getExattr(item.exattr, EquipAttrType.weaponStren));
        return Number.isSafeInteger(level) && level >= 0 && data.record('hero_weapon_data', 'strengthen', level) ? level : 0;
      });
      mainWeaponLevel = Math.min(...levels);
    }
    const activated = readModule<{ activated?: Record<string, number> }>('tactics')?.activated ?? {};
    const tacticsCounts: Record<number, number> = {};
    for (const row of data.records<{ tactics_id: number; color: number }>('tactics_data', 'tactics_data')) {
      if (Number(activated[String(row.tactics_id)]) === 1)
        tacticsCounts[row.color] = (tacticsCounts[row.color] ?? 0) + 1;
    }
    const repairLevelCounts = Number(save.snapshot_version ?? 0) < 2;
    const repairUnlocks = Number(save.snapshot_version ?? 0) < 3;
    let changed = repairUnlocks;
    for (const row of rows) {
      let value: number | null = null;
      switch (Number(row.type)) {
        case 1: {
          if (/^主角等级达到\d+级$/.test(row.name ?? '')) value = player.row.lev;
          else {
            const source = row.name === '开启云游天下' ? ['travel_world_data', '1'] :
              row.name === '开启战法' ? ['tactics_data', 'base_data'] : null;
            if (source) {
              const level = Number(data.record<{ val: number }>(source[0], source[1], 'open_lev')?.val);
              value = Number.isSafeInteger(level) && level > 0 && player.row.lev >= level ? 1 : 0;
            }
          }
          break;
        }
        case 2: value = fc; break;
        case 3: value = friends.count; break;
        case 4: value = friends.given; break;
        case 6: value = Number(player.row.guild_id ?? 0) > 0 ? 1 : 0; break;
        case 5: {
          const match = row.name?.match(/^(\d+)个武将达到(\d+)级$/);
          if (match) value = heroes.filter(h => h.lev >= Number(match[2])).length;
          break;
        }
        case 9: {
          const match = row.name?.match(/^获得(\d+)个(\d+)星武将$/);
          if (match) value = acquired.heroStars[match[2]] ?? 0;
          else {
            const wake = row.name?.match(/^获得\d+个觉醒(\d+)阶武将$/);
            if (wake) value = Object.entries(awakened).filter(([id, tier]) => Number.isSafeInteger(Number(id)) && Number(id) > 0 &&
              Number.isSafeInteger(tier) && tier >= Number(wake[1]) && !!data.record('hero_data', 'heroWake', tier)).length;
          }
          break;
        }
        case 10: {
          const match = row.name?.match(/^擂台达到(\d+)分$/);
          const arena = player.peek?.<{ point: number }>('arena') ??
            ctx.world.deps.repo?.loadModule<{ point: number } | null>(player.rid, 'arena', null);
          if (match) value = arena && Number(arena.point) >= Number(match[1]) ? 1 : 0;
          break;
        }
        case 11: value = dailyCompletions; break;
        case 12: value = actionCount('generalDraws'); break;
        case 13: {
          const match = row.name?.match(/^接取(橙色|红色)游历订单\d+次$/);
          if (match) value = actionCount(match[1] === '橙色' ? 'travelOrange' : 'travelRed');
          break;
        }
        case 14: value = actionCount('sacrificedHeroes'); break;
        case 15: value = actionCount('guildDungeonChallenges'); break;
        case 16: value = actionCount('guildDungeonKills'); break;
        case 18: {
          const match = row.name?.match(/^全体6个上阵武将神兵升到(\d+)级$/);
          if (match) value = mainWeaponLevel >= Number(match[1]) ? 1 : 0;
          break;
        }
        case 20: value = endlessFloor; break;
        case 21: value = Math.max(0, Number(dungeon.trial.best) || 0); break;
        case 51: {
          const match = row.name?.match(/^九州秘境通关(简单|普通|困难|噩梦|地狱)1难度$/);
          if (match) value = jiuzhouDifficulty >= ({ 简单: 1, 普通: 2, 困难: 3, 噩梦: 4, 地狱: 5 })[match[1]] ? 1 : 0;
          break;
        }
        case 63: {
          const match = row.name?.match(/^四国之路进度都达到(\d+)层$/);
          if (match) value = countryFloors.filter(floor => floor >= Number(match[1])).length;
          break;
        }
        case 50: {
          const adv = readModule<{ bestLayer?: number; layer?: number }>('adv');
          value = Math.max(0, Number(adv?.bestLayer) || 0, Number(adv?.layer) || 0);
          break;
        }
        case 17: {
          const arena = player.peek?.<{ total_count?: number }>('arena') ??
            ctx.world.deps.repo?.loadModule<{ total_count?: number } | null>(player.rid, 'arena', null);
          const match = row.name?.match(/^擂台排名达到第(\d+)名$/);
          if (!match || !arena || Number(arena.total_count ?? 0) < 1) { value = 0; break; }
          const standings = (ctx.world.rankEntries?.() ?? []).filter(entry => entry.player.row.zone_id === player.row.zone_id)
            .sort((a, b) => b.arenaPoint - a.arenaPoint || a.player.rid - b.player.rid);
          const rank = standings.findIndex(entry => entry.player.rid === player.rid) + 1;
          value = rank > 0 && rank <= Number(match[1]) ? 1 : 0;
          break;
        }
        case 55: value = heroes.filter(h => Number(h.wake_lev) > 0).length; break;
        case 60: value = completedDiceRounds(data, readModule<DiceProgress>('worldDice')); break;
        case 81: {
          const match = row.name?.match(/^激活(橙色|红色|金色)战法\d+个$/);
          if (match) value = tacticsCounts[({ 橙色: 4, 红色: 5, 金色: 6 })[match[1]]] ?? 0;
          break;
        }
        case 82: value = tacticsSlots; break;
        case 83: value=player.lev>=ATTIC_LOCAL.openLevel?1:0;break;
        case 84: {const match=row.name?.match(/升星至(\d+)星/);if(match)value=atticEntries(data,player).filter(e=>e.star>=Number(match[1])).length;break;}
        case 91: value = heroes.filter(h => Number(h.brave_soul_status) > 0).length; break;
        case 92: {
          const match = row.name?.match(/^(\d+)个武将英魂升到(\d+)级$/);
          if (match) value = heroes.filter(h => Number(h.brave_soul_status) > 0 && Number(h.brave_soul_lev) >= Number(match[2])).length;
          break;
        }
        default: value = null; // 需要玩法上报
      }
      if (value === null) continue;
      const cur = save.entries[String(row.id)] ?? { progress: 0, status: 0 };
      const repair = (repairLevelCounts && [5, 9].includes(Number(row.type))) ||
        (repairUnlocks && Number(row.type) === 1 && ['开启云游天下', '开启战法'].includes(row.name ?? ''));
      if (cur.status !== 2 && (value > cur.progress || repair)) {
        cur.progress = value;
        cur.status = value >= Number(row.client_value ?? 0) ? 1 : 0;
        save.entries[String(row.id)] = cur;
        changed = true;
      }
    }
    if (repairUnlocks) save.snapshot_version = 3;
    if (changed) player.markDirty('achieve');
  }

  /** 玩法上报进度（副本/擂台等接入后调用） */
  report(player: Player, achieveId: number, value: number): void {
    const save = getAchieveSave(player);
    const cur = save.entries[String(achieveId)] ?? { progress: 0, status: 0 };
    if (cur.status === 2 || value <= cur.progress) return;
    cur.progress = value;
    save.entries[String(achieveId)] = cur;
    player.markDirty('achieve');
    markSystemDirty(player, 'achieve');
  }

  pushList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const rows = data.records<AchieveRow>('achieve_data', 'achieve');
    let list: { id: number; progress: number; status: number }[];
    try {
      assertAchieveState(player);
      assertBagProgressState(player, data);
      assertDungeonProgressState(player);
      assertAdventureProgressState(player);
      assertArenaProgressState(player);
      assertHeroProgressState(player);
      assertFormationProgressState(player);
      assertTacticsProgressState(player);
      assertWorldDiceProgressState(player);
      atticState(data, player);
      assertAchievementProgressState(player);
      const projected = previewPlayer(player), session = Object.create(ctx.session);
      session.player = projected;
      this.refresh(projected, { ...ctx, session });
      const save = getAchieveSave(projected);
      list = rows.map((row) => {
        const cur = save.entries[String(row.id)] ?? { progress: 0, status: 0 };
        return { id: row.id, progress: cur.progress, status: cur.status };
      });
    } catch (error) {
      ctx.world.log.error(`成就列表存档异常 rid=${player.rid}: ${String(error)}`);
      list = rows.map(row => ({ id: row.id, progress: 0, status: 0 }));
    }
    ctx.session.send(NProto.R12501, { achieve_list: list });
  }

  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      ctx.session.send(NProto.R12503, { res: 0, msg: '成就参数无效', id: 0 });
      return;
    }
    const row = ctx.world.deps.data.record<AchieveRow>('achieve_data', 'achieve', id);
    if (!row) {
      ctx.session.send(NProto.R12503, { res: 0, msg: '成就不存在', id });
      return;
    }
    try {
      player.commitMutation(() => {
        assertEconomicState(ctx, ['wallet', 'bag']);
        this.refresh(player, ctx);
        const save = getAchieveSave(player);
        const cur = save.entries[String(id)] ?? { progress: 0, status: 0 };
        if (cur.status === 2) throw new AchieveRefusal('奖励已领取');
        if (cur.progress < Number(row.client_value ?? 0)) throw new AchieveRefusal('成就未完成');
        const previous = { ...getWallet(player).res };
        const got = grantByDesc(player, row.award);
        assertEconomicRewardState(ctx, previous);
        cur.status = 2;
        save.entries[String(id)] = cur;
        player.markDirty('achieve');
        player.afterCommit(() => {
          markSystemDirty(player, 'achieve');
          ctx.session.send(NProto.R12503, { res: 1, msg: '', id });
          pushGainPopup(ctx.session, got);
          pushRoleData(ctx.session);
          this.pushList(ctx);
        });
      });
    } catch (error) {
      if (!(error instanceof AchieveRefusal)) ctx.world.log.error(`成就奖励保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R12503, { res: 0, msg: error instanceof AchieveRefusal ? error.message : '奖励保存失败，请稍后重试', id });
    }
  }
}
