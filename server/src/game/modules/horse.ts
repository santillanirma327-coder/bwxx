import {heroLinkEffective} from '../services/heroLinkState.ts';
/**
 * 战马（客户端 `horse_list`，道具分组 `EItmGp.gp31`）—— 协议段 2005x。
 *
 * | 协议 | 客户端入口 | 状态 |
 * |---|---|---|
 * | `S20055 {hero_id,pos,item_id}` | `sd20055`（`main.beautified.js:21620`） | ✅ **穿戴** |
 * | `S20056 {hero_id,pos}` | `sd20056`（@21626） | ✅ **脱下** |
 * | `S20057 {src_hero_id,src_pos,tar_hero_id,tar_pos}` | `sd20057`（@21632） | ✅ **两武将互换** |
 * | `S20058 {hero_id,pos}` | `sd20058`（@21638） | ✅ **同位置列表**（别的武将骑的） |
 * | `S20063 {}` | `sd20063`（@21725） | ✅ **图鉴**（`hero_horse_handbook`，集齐两匹马即点亮） |
 * | `S20059 {hero_id,pos}` | @21654 / @22430 | ✅ 升级 |
 * | `S20060 {hero_id,pos}` | @21678 | ✅ 升星 |
 * | `S20061` / `S20062` | @21707 / @21713 | ✅ 分解 / 重生 |
 * | `S20064 {id}` | @21719 | ✅ 图鉴领奖 |
 *
 * ## 数据模型（★ 与命格/玉石不同：**战马穿戴后仍留在背包**）
 *
 * 客户端选马列表来自**背包**（`findGoodsByGroupAndType(gp31)`，@19794 读 `l.quantity/l.color`），
 * 并用 `chkHrsSy` 标"已骑乘"；等级/星级/阶都存在**背包实例的 `exattr`** 上：
 * `hrsLv=9`（等级）、`hrsStar=10`（星级）、`hrsStg=14`（阶）。
 * 所以这里**不把道具移出背包**，`hero.horse_list[]` 只引用它的 `{id, base_id, pos, exattr}`。
 *
 * ## 孔位与限制（全部来自配置，别自己编）
 *
 * - `hero_horse_key`：`open_lev = 140`（开系统 + 1 号位）、`second_open_lev = 150` +
 *   `second_hero_star = 12`（2 号位）、`max_wear_num = 2`；
 * - `hero_horse_wear[horse_id].suit_hero`：非空时**只有名单里的武将能骑**
 *   （例：`7000302` 是输出武将专用），空串 = 所有武将可骑；
 * - 属性/战力口径见 `services/fighting.ts: horseAttrOf()`（`hero_horse_lev_attr` + `hero_horse_star`）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { HeroModule, findHero, getHeroes } from './hero.ts';
import {readHandbook,ownedHandbookHorses,handbookRow,handbookPanel,HorseHandbookError} from '../services/horseHandbook.ts';
import type { HeroEntity } from './hero.ts';
import { costByDesc, grantByDesc, parseDescriptors, type Descriptor } from '../services/rewards.ts';
import {
  findItemById,
  getBag,
  getExattr,
  notifyBagChange,
  removeItemById,
  setExattr,
  type Exattr,
} from '../services/item.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { pushRoleData } from './role.ts';

interface ItemRow {
  name?: string;
  group?: number;
  color?: number;
}

export class HorseModule implements GameModule {
  readonly name = 'horse';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20055, (ctx) => this.onWear(ctx));
    reg.on(NProto.S20056, (ctx) => this.onTakeOff(ctx));
    reg.on(NProto.S20057, (ctx) => this.onSwap(ctx));
    reg.on(NProto.S20058, (ctx) => this.onSamePosList(ctx));
    reg.on(NProto.S20063, (ctx) => this.onHandbook(ctx));
    /** 升级（`20059` 单次；20065属于宝器天命）：消耗 `hero_horse_lev_data[color*1000+lev].item_loss`（战马青草 75） */
    reg.on(NProto.S20059, (ctx) => this.onLevelUp(ctx, 1));
    /** 升星：消耗 `hero_horse_star[color*1000+star*100+stage].loss_other.pieces` 个**该马的碎片** */
    reg.on(NProto.S20060, (ctx) => this.onStarUp(ctx));
    /** 分解（马 → `decompose_return`；碎片 → `hero_horse_piece.award`） */
    reg.on(NProto.S20061, (ctx) => this.onResolve(ctx));
    /** 重生：花 `reborn_gold` 元宝把等级/星级清零，返还 `reborn_return`（碎片） */
    reg.on(NProto.S20062, (ctx) => this.onReborn(ctx));
    /** 图鉴领奖（`id` = `handbook_id`）：奖励是 `attr` + `power`（全队） */
    reg.on(NProto.S20064, (ctx) => this.onClaimHandbook(ctx));
  }

  /* ------------------------- 穿戴 / 脱下 / 互换 / 列表 ------------------------- */

  private onWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = Number(ctx.data.pos);
    const itemId = toNum(ctx.data.item_id);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20055, { res, msg, hero_id: heroId, pos });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');

    const item = findItemById(player, itemId);
    if (!item) return reply(0, '没有这匹战马');
    const row = data.record<ItemRow>('item_data', 'get_data', Number(item.base_id)) ?? {};
    if (Number(row.group ?? 0) !== 31) return reply(0, '该道具不是战马');
    if (!Number.isSafeInteger(item.num) || item.num <= 0) return reply(0, '战马数量异常');

    const error = horseWearError(data, player, hero, pos, Number(item.base_id));
    if (error) return reply(0, error);
    const occupied = getHeroes(player).heroes.some(h => horseListOf(h).some(e => Number(e.id) === itemId &&
      !(Number(h.id) === heroId && Number(e.pos) === pos)));
    if (occupied) return reply(0, '该战马已经被骑乘，请使用交换功能');

    const exattr = Array.isArray(item.exattr) ? (item.exattr as Exattr[]) : [];
    const entry = { id: Number(item.id), base_id: Number(item.base_id), pos, exattr };
    const list = [...(Array.isArray(hero.horse_list) ? hero.horse_list : [])];
    const idx = list.findIndex((e) => Number(e.pos) === pos);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    if (!this.saveEquipment(ctx, () => {
      // Keep the selected ID for the equipped horse; its siblings must not inherit later cultivation.
      if (item.num > 1) {
        const bag = getBag(player);
        bag.items.push({ ...structuredClone(item), id: bag.next_id++, num: item.num - 1 });
        item.num = 1;
        player.markDirty('bag');
        player.afterCommit(() => notifyBagChange(player));
      }
      item.exattr = exattr;
      for (const type of [9, 10, 14]) setExattr(exattr, type, getExattr(exattr, type));
      player.markDirty('bag');
      player.afterCommit(() => notifyBagChange(player));
      hero.horse_list = list;
    })) return reply(0, '保存失败，请重试');
    ctx.world.log.info(`战马穿戴 rid=${player.rid} hero=${heroId} pos=${pos} horse=${item.base_id}`);
    reply(1, '');
  }

  private onTakeOff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const pos = Number(ctx.data.pos);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20056, { res, msg, hero_id: heroId, pos });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    if (!Number.isSafeInteger(pos) || pos < 1 || pos > 2) return reply(0, '战马孔位只有 1、2 号');
    const list = [...(Array.isArray(hero.horse_list) ? hero.horse_list : [])];
    const idx = list.findIndex((e) => Number(e.pos) === pos);
    if (idx < 0) return reply(0, '该位置没有战马');
    list.splice(idx, 1);
    if (!this.saveEquipment(ctx, () => { hero.horse_list = list; })) return reply(0, '保存失败，请重试');
    reply(1, '');
  }

  private onSwap(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const src = findHero(player, toNum(ctx.data.src_hero_id));
    const tar = findHero(player, toNum(ctx.data.tar_hero_id));
    if (!src || !tar) return ctx.session.send(NProto.R20057, { res: 0, msg: '武将不存在' });
    const srcPos = Number(ctx.data.src_pos);
    const tarPos = Number(ctx.data.tar_pos);
    const reply = (res: number, msg: string) => ctx.session.send(NProto.R20057, { res, msg });
    if (![srcPos, tarPos].every(pos => Number.isSafeInteger(pos) && pos >= 1 && pos <= 2)) return reply(0, '战马孔位只有 1、2 号');
    const sl = Array.isArray(src.horse_list) ? src.horse_list : [];
    const tl = Array.isArray(tar.horse_list) ? tar.horse_list : [];
    const si = sl.findIndex((e) => Number(e.pos) === srcPos);
    const ti = tl.findIndex((e) => Number(e.pos) === tarPos);
    if (si < 0 && ti < 0) return reply(0, '两边都没有战马');
    const sEntry = si >= 0 ? sl[si] : undefined;
    const tEntry = ti >= 0 ? tl[ti] : undefined;
    if (src === tar && srcPos === tarPos) return reply(1, '');
    for (const [entry, hero, pos] of [[sEntry, tar, tarPos], [tEntry, src, srcPos]] as const) {
      if (!entry) continue;
      const item = findItemById(player, Number(entry.id));
      if (!item || item.base_id !== Number(entry.base_id) ||
        Number(ctx.world.deps.data.record<ItemRow>('item_data', 'get_data', item.base_id)?.group) !== 31)
        return reply(0, '战马背包实例不存在');
      const error = horseWearError(ctx.world.deps.data, player, hero, pos, item.base_id);
      if (error) return reply(0, error);
    }
    if (!this.saveEquipment(ctx, () => {
      if (src === tar) {
        src.horse_list = sl.filter(e => Number(e.pos) !== srcPos && Number(e.pos) !== tarPos);
        if (tEntry) src.horse_list.push({ ...tEntry, pos: srcPos });
        if (sEntry) src.horse_list.push({ ...sEntry, pos: tarPos });
      } else {
        src.horse_list = sl.filter(e => Number(e.pos) !== srcPos);
        tar.horse_list = tl.filter(e => Number(e.pos) !== tarPos);
        if (tEntry) src.horse_list.push({ ...tEntry, pos: srcPos });
        if (sEntry) tar.horse_list.push({ ...sEntry, pos: tarPos });
      }
    })) return reply(0, '保存失败，请重试');
    reply(1, '');
  }

  private saveEquipment(ctx: GameContext, change: () => void): boolean {
    const player = ctx.session.player!;
    try {
      player.commitMutation(() => { change(); player.markDirty('hero'); });
    } catch (error) {
      ctx.world.log.error(`战马装备保存失败 rid=${player.rid}: ${String(error)}`);
      return false;
    }
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    return true;
  }

  /** `S20058 {hero_id,pos}` → `R20058 {list[{base_id,pos,hero_id,hero_name,exattr}]}` */
  private onSamePosList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const list: { base_id: number; pos: number; hero_id: number; hero_name: string; exattr: Exattr[] }[] = [];
    for (const hero of getHeroes(player).heroes) {
      if (Number(hero.id) === heroId) continue;
      for (const e of horseListOf(hero)) {
        if (Number(e.pos) !== pos) continue;
        list.push({
          base_id: Number(e.base_id),
          pos: Number(e.pos),
          hero_id: Number(hero.id),
          hero_name: heroName(data, player, Number(hero.id)),
          exattr: Array.isArray(e.exattr) ? (e.exattr as Exattr[]) : [],
        });
      }
    }
    ctx.session.send(NProto.R20058, { list });
  }

  /**
   * `S20063 {}` → `R20063 {horse_book_list[{handbood_id, horse_id, horse_id2, status}]}`
   *
   * `status`：**0 = 未集齐（按钮灰） / 1 = 可领取 / 2 = 已领取**（客户端 `HrsBIRdr.dataChanged`
   * 按 `status` 切按钮，@89241）。奖励由 `S20064` 领取（`attr` + `power`，全队加成）。
   */
  private onHandbook(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    try { ctx.session.send(NProto.R20063, { horse_book_list: handbookPanel(player, ctx.world.deps.data) }); }
    catch (error) { ctx.world.log.error('战马图鉴查询失败 rid=' + player.rid + ': ' + String(error)); ctx.session.send(NProto.R20063, { horse_book_list: [] }); }
  }

  /* ------------------------- 升级 / 升星 ------------------------- */

  /**
   * `S20059 {hero_id,pos}`（单次）→ `R20059 {res,msg,lev,hero_id,pos}`
   *
   * 消耗 = `hero_horse_lev_data[color*1000 + lev].item_loss`（战马青草 `75` = 钱包资源），
   * 上限 = `hero_horse_data[horse_id].max_lev`（100）。
   * ★ 等级写在**背包实例的 `exattr[hrsLv=9]`** 上，武将条目同步一份（客户端两处都会读）。
   */
  private onLevelUp(ctx: GameContext, upNum: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = Number(ctx.data.pos);
    const replyCmd = NProto.R20059;
    if (!Number.isSafeInteger(pos) || pos < 1 || pos > 2) return this.levFail(ctx, replyCmd, '战马孔位只有 1、2 号', heroId, pos, 0);
    if (!Number.isSafeInteger(upNum) || upNum < 1 || upNum > 100) return this.levFail(ctx, replyCmd, '升级次数必须为1到100的整数', heroId, pos, 0);
    const hero = findHero(player, heroId);
    if (!hero) return this.levFail(ctx, replyCmd, '武将不存在', heroId, pos, 0);
    const entry = horseListOf(hero).find((e) => Number(e.pos) === pos);
    if (!entry) return this.levFail(ctx, replyCmd, '该位置没有战马', heroId, pos, 0);
    const bagItem = findItemById(player, Number(entry.id));
    if (!bagItem) return this.levFail(ctx, replyCmd, '战马数据异常（背包里找不到）', heroId, pos, 0);
    if (bagItem.num !== 1 || bagItem.base_id !== Number(entry.base_id)) return this.levFail(ctx, replyCmd, '请重新穿戴该战马后再培养', heroId, pos, 0);
    const color = colorOf(data, Number(entry.base_id));
    const maxLev = maxLevOf(data, Number(entry.base_id));
    let lev = getExattr(bagItem.exattr, 9);
    if (maxLev > 0 && lev >= maxLev) return this.levFail(ctx, replyCmd, '已达最高等级', heroId, pos, lev);

    let up = 0;
    try {
      player.commitMutation(() => {
        for (let i = 0; i < upNum; i++) {
          if (maxLev > 0 && lev >= maxLev) break;
          const cost = data.record<{ item_loss?: unknown }>('hero_horse_data', 'hero_horse_lev_data', color * 1000 + lev)?.item_loss;
          if (!cost || !costByDesc(player, cost)) break;
          lev += 1;
          up += 1;
        }
        if (up === 0) throw new Error('升级材料不足（战马青草）');
        writeHorseLevel(player, bagItem, entry, { lev });
      });
    } catch (error) {
      ctx.world.log.error(`战马升级失败 rid=${player.rid}: ${String(error)}`);
      return this.levFail(ctx, replyCmd, '升级材料不足或保存失败，请重试', heroId, pos, getExattr(findItemById(player, Number(entry.id))?.exattr, 9));
    }
    this.commit(player, ctx, `战马升级 hero=${heroId} pos=${pos} +${up} → ${lev} 级`);
    ctx.session.send(replyCmd, { res: 1, msg: '', lev, hero_id: heroId, pos });
  }

  /**
   * `S20060 {hero_id,pos}` → `R20060 {res,msg,star,hero_id,pos}`
   *
   * 消耗 = `hero_horse_star[color*1000+star*100+stage].loss_other = {pieces: N}` 个**该马自己的碎片**
   * （碎片 base_id 取 `hero_horse_data[horse_id].reborn_return[0].base_id`，例：惊帆 → `7001101`）。
   * 上限 = `hero_horse_key.max_star`（3）。
   *
   * 与客户端 upHrsTrnDt 的 nextStar/nStage 一致：有下一阶配置先升阶，否则升星并回零阶。
   */
  private onStarUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = Number(ctx.data.pos);
    if (!Number.isSafeInteger(pos) || pos < 1 || pos > 2) return this.starFail(ctx, '战马孔位只有 1、2 号', heroId, pos, 0);
    const hero = findHero(player, heroId);
    if (!hero) return this.starFail(ctx, '武将不存在', heroId, pos, 0);
    const entry = horseListOf(hero).find((e) => Number(e.pos) === pos);
    if (!entry) return this.starFail(ctx, '该位置没有战马', heroId, pos, 0);
    const bagItem = findItemById(player, Number(entry.id));
    if (!bagItem) return this.starFail(ctx, '战马数据异常（背包里找不到）', heroId, pos, 0);
    if (bagItem.num !== 1 || bagItem.base_id !== Number(entry.base_id)) return this.starFail(ctx, '请重新穿戴该战马后再培养', heroId, pos, 0);
    const color = colorOf(data, Number(entry.base_id));
    const star = getExattr(bagItem.exattr, 10);
    const stage = getExattr(bagItem.exattr, 14);
    const maxStar = Math.trunc(horseKey(data, 'max_star', 3));
    if (star >= maxStar) return this.starFail(ctx, '已达最高星级', heroId, pos, star);
    const row = data.record<{ loss_other?: { pieces?: unknown }; item_loss?: unknown }>(
      'hero_horse_data',
      'hero_horse_star',
      color * 1000 + star * 100 + stage
    );
    if (!row) return this.starFail(ctx, '升星配置缺失', heroId, pos, star);
    const nextStage = data.record<{ star?: number; stage?: number }>('hero_horse_data', 'hero_horse_star', color * 1000 + star * 100 + stage + 1);
    const advanceStage = nextStage && Number(nextStage.star) === star && Number(nextStage.stage) === stage + 1;
    const next = advanceStage ? star : star + 1;
    const nextStageValue = advanceStage ? stage + 1 : 0;
    if (!data.record('hero_horse_data', 'hero_horse_star', color * 1000 + next * 100 + nextStageValue)) return this.starFail(ctx, '下一阶配置缺失', heroId, pos, star);
    /** 碎片消耗 */
    const needPieces = Math.max(0, Math.trunc(Number(row.loss_other?.pieces ?? 0)));
    const pieceId = pieceIdOf(data, Number(entry.base_id));
    if (needPieces > 0 && pieceId <= 0) return this.starFail(ctx, '升星配置缺失（碎片 id）', heroId, pos, star);
    try {
      player.commitMutation(() => {
        if (needPieces > 0 && !costByDesc(player, [{ type: 'loss', label: 'item', base_id: pieceId, num: needPieces }])) throw new Error(`升星需要 ${needPieces} 个碎片`);
        if (!costByDesc(player, row.item_loss)) throw new Error('升星材料不足');
        writeHorseLevel(player, bagItem, entry, { star: next, stage: nextStageValue });
      });
    } catch (error) {
      ctx.world.log.error(`战马升星失败 rid=${player.rid}: ${String(error)}`);
      return this.starFail(ctx, '升星材料不足或保存失败，请重试', heroId, pos, star);
    }
    this.commit(player, ctx, `战马升星 hero=${heroId} pos=${pos} ${star}星${stage}阶→${next}星${nextStageValue}阶（碎片×${needPieces}）`);
    ctx.session.send(NProto.R20060, { res: 1, msg: '', star: next, hero_id: heroId, pos });
  }

  /* ------------------------- 分解 / 重生 ------------------------- */

  /**
   * `S20061 {list[{id,num}]}` → `R20061 {res,msg}`
   *
   * - 马（`group=31`）→ `hero_horse_data[horse].decompose_return`（马魂 `74` ×N）；
   * - 碎片（`group=32`）→ `hero_horse_piece[base_id].award`（马魂 ×6）。
   * ⚠️ **正被骑乘的马不能分解**（客户端界面里不会给，服务端自己拦）。
   */
  private onResolve(ctx: GameContext): void {
    this.recycle(ctx, false);
  }

  /** BWXX 重生会消耗战马，返还星/阶对应碎片与全部等级青草。 */
  private onReborn(ctx: GameContext): void {
    this.recycle(ctx, true);
  }

  private recycle(ctx: GameContext, reborn: boolean): void {
    const player = ctx.session.player;
    if (!player) return;
    const cmd = reborn ? NProto.R20062 : NProto.R20061;
    const reply = (res: number, msg: string): void => ctx.session.send(cmd, { res, msg });
    const data = ctx.world.deps.data;
    const list = Array.isArray(ctx.data.list) ? ctx.data.list : [];
    if (!list.length) return reply(0, '请选择要处理的战马或碎片');
    // The native list can expand a stack into several identical IDs; aggregate before checking stock.
    const amounts = new Map<number, number>();
    for (const one of list) {
      if (!one || typeof one !== 'object') return reply(0, '目标数据无效');
      const id = Number(one.id), num = Number(one.num);
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(num) || num <= 0) return reply(0, '目标或数量无效');
      const total = (amounts.get(id) ?? 0) + num;
      if (!Number.isSafeInteger(total)) return reply(0, '目标数量无效');
      amounts.set(id, total);
    }
    const plan: { id: number; num: number; awards: Descriptor[] }[] = [];
    let horseCount = 0;
    try {
      for (const [id, num] of amounts) {
        const item = findItemById(player, id);
        if (!item || !Number.isSafeInteger(item.num) || item.num < num) return reply(0, '目标不存在或数量不足');
        const baseId = Number(item.base_id);
        const group = Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.group);
        if (group !== 31 && (reborn || group !== 32)) return reply(0, '该道具不能进行此操作');
        if (group === 31 && isHorseWorn(player, id)) return reply(0, '请先卸下已骑乘的战马');
        const awards = group === 31
          ? horseRecycleAwards(data, item, reborn)
          : checkedGains(data.record<{ award?: unknown }>('hero_horse_data', 'hero_horse_piece', baseId)?.award, true);
        plan.push({ id, num, awards: scaleGains(awards, num) });
        if (group === 31) horseCount += num;
      }
    } catch (error) {
      ctx.world.log.error(`战马返还配置异常 rid=${player.rid}: ${String(error)}`);
      return reply(0, '返还配置异常，请稍后重试');
    }
    const gold = Number(horseKey(data, 'reborn_gold', 50));
    const need = reborn ? gold * horseCount : 0;
    if (!Number.isSafeInteger(need) || need < 0) return reply(0, '重生消耗配置异常');
    try {
      player.commitMutation(() => {
        if (need > 0 && !costByDesc(player, [{ type: 'loss', label: 'gold', num: need }])) throw new Error(`重生需要 ${need} 元宝`);
        for (const one of plan) {
          if (!removeItemById(player, one.id, one.num)) throw new Error('目标数量不足');
          grantByDesc(player, one.awards);
        }
      });
    } catch (error) {
      ctx.world.log.error(`战马回收失败 rid=${player.rid}: ${String(error)}`);
      return reply(0, '材料不足或保存失败，请检查后重试');
    }
    pushRoleData(ctx.session);
    reply(1, '');
    ctx.world.log.info(`战马${reborn ? '重生' : '分解'} rid=${player.rid} 数量=${[...amounts.values()].reduce((a, b) => a + b, 0)} 元宝=-${need}`);
  }

  /* ------------------------- 图鉴领奖 ------------------------- */

  /**
   * `S20064 {id}` → `R20064 {res,msg,id}` —— `id` 是 **`handbook_id`**（客户端
   * `HrsBIRdr.itemClick → sd20064(this.item_data.id)`，@89259）。
   *
   * 条件：两匹马都拥有（背包里有）且**未领过**；奖励 = `hero_horse_handbook.attr` + `power`（全队）。
   * `status` 2 已由原生已领取渲染验证；领取记录同事务保存，激活后永久保留。
   */
  private onClaimHandbook(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const requested = ctx.data.id, id = typeof requested === 'number' && Number.isInteger(requested) && requested >= 1 && requested <= 0x7fffffff ? requested : 0;
    const original = ctx.session;
    if (!id) { original.send(NProto.R20064, { res: 0, msg: '战马图鉴编号无效', id: 0 }); return; }
    const session = Object.create(original);
    session.send = (cmd: number, value: Record<string, unknown>) => { const copy = structuredClone(value); player.afterCommit(() => original.send(cmd, copy)); };
    ctx = { ...ctx, session };
    try {
      player.commitMutation(() => {
        const data = ctx.world.deps.data, row = handbookRow(data, id), save = readHandbook(player, data), owned = ownedHandbookHorses(player);
        if (save.handbookTaken[String(id)] === 1) throw new HorseHandbookError('该图鉴奖励已领取');
        if (!owned.has(row.horse_id1) || !owned.has(row.horse_id2)) throw new HorseHandbookError('还没有集齐这两匹战马');
        player.set('horse', { ...save, handbookTaken: { ...save.handbookTaken, [String(id)]: 1 } });
        new HeroModule().pushList(ctx.session); pushRoleData(ctx.session);
        ctx.session.send(NProto.R20064, { res: 1, msg: '', id });
        ctx.session.send(NProto.R20063, { horse_book_list: handbookPanel(player, data) });
      });
      ctx.world.log.info('战马图鉴已保存 rid=' + player.rid + ' handbook=' + id);
    } catch (error) {
      ctx.world.log.error('战马图鉴领奖失败 rid=' + player.rid + ': ' + String(error));
      original.send(NProto.R20064, { res: 0, msg: error instanceof HorseHandbookError ? error.message : '战马图鉴保存失败，请重试', id });
    }
  }

  /** 统一提交：落盘 + 推武将列表（`R20000` 带 `horse_list`）+ 背包（`R17001`）+ 战力 */
  private commit(player: Player, ctx: GameContext, logLine: string): void {
    notifyBagChange(player);
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    ctx.world.log.info(`rid=${player.rid} ${logLine}`);
  }

  private levFail(ctx: GameContext, cmd: number, msg: string, heroId: number, pos: number, lev: number): void {
    ctx.session.send(cmd, { res: 0, msg, lev, hero_id: heroId, pos });
  }

  private starFail(ctx: GameContext, msg: string, heroId: number, pos: number, star: number): void {
    ctx.session.send(NProto.R20060, { res: 0, msg, star, hero_id: heroId, pos });
  }
}

/* ------------------------------------------------------------------ */
/* 配置小工具                                                            */
/* ------------------------------------------------------------------ */

/** `hero_horse_key[key].val`（`open_lev` / `second_open_lev` / `max_wear_num` …） */
export function horseKey(data: GameData, key: string, fallback: number): number {
  const row = data.findRecord<{ val?: unknown; key?: string }>('hero_horse_data', key, ['hero_horse_key']);
  const val = row?.val;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function horseWearError(data: GameData, player: Player, hero: HeroEntity, pos: number, baseId: number): string | undefined {
  if (!Number.isSafeInteger(pos) || pos < 1 || pos > 2) return '战马孔位只有 1、2 号';
  const openLev = horseKey(data, 'open_lev', 140);
  if (player.lev < openLev) return `主角等级需达到 ${openLev} 级`;
  if (pos === 2) {
    const level = horseKey(data, 'second_open_lev', 150), star = horseKey(data, 'second_hero_star', 12);
    if (player.lev < level) return `二号位需主角 ${level} 级`;
    if (Number(heroLinkEffective(data,player,hero).star) < star) return `二号位需武将 ${star} 星`;
  }
  const suit = String(data.record<{ suit_hero?: unknown }>('hero_horse_data', 'hero_horse_wear', baseId)?.suit_hero ?? '').trim();
  if (suit && !suit.split(',').map(Number).includes(Number(hero.base_id))) return '该武将不能骑乘这匹战马';
}

/** 战马品质（**取自 `item_data.color`**，配置表里没有这个字段；7000101→2、7000201→3、7000301→4） */
export function colorOf(data: GameData, baseId: number): number {
  return Math.trunc(Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.color ?? 0));
}

/** Match HeroCtrl.gHrsOpAwrds: star-row total shards, optionally converted into souls, plus level return. */
function horseRecycleAwards(data: GameData, item: { base_id: number; exattr?: unknown }, reborn: boolean): Descriptor[] {
  const baseId = Number(item.base_id), color = colorOf(data, baseId);
  const lev = getExattr(item.exattr, 9), star = getExattr(item.exattr, 10), stage = getExattr(item.exattr, 14);
  if (![lev, star, stage].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('invalid horse attributes');
  const starRow = data.record<{ reborn_return_num?: unknown }>('hero_horse_data', 'hero_horse_star', color * 1000 + star * 100 + stage);
  const levelRow = data.record<{ return?: unknown }>('hero_horse_data', 'hero_horse_lev_data', color * 1000 + lev);
  const pieces = Number(starRow?.reborn_return_num);
  if (!levelRow || !starRow || !Number.isSafeInteger(pieces) || pieces <= 0) throw new Error('missing horse refund row');
  const base = data.record<{ reborn_return?: unknown }>('hero_horse_data', 'hero_horse_data', baseId);
  const fragments = checkedGains(base?.reborn_return, true).map(d => ({ ...d, num: pieces }));
  const awards = fragments.flatMap(d => {
    if (d.label !== 'item' || Number(d.base_id) <= 0) throw new Error('invalid horse fragment');
    if (reborn) return [d];
    const piece = data.record<{ award?: unknown }>('hero_horse_data', 'hero_horse_piece', Number(d.base_id));
    return scaleGains(checkedGains(piece?.award, true), pieces);
  });
  return [...awards, ...checkedGains(levelRow.return)];
}

function checkedGains(raw: unknown, required = false): Descriptor[] {
  const gains = parseDescriptors(raw);
  if (required && !gains.length) throw new Error('missing refund descriptors');
  for (const d of gains) {
    const num = Number(d.num);
    if (d.type !== 'gain' || !Number.isSafeInteger(num) || num <= 0) throw new Error('invalid refund descriptor');
  }
  return gains;
}

function scaleGains(gains: Descriptor[], count: number): Descriptor[] {
  return gains.map(d => {
    const num = Number(d.num) * count;
    if (!Number.isSafeInteger(num) || num <= 0) throw new Error('refund amount overflow');
    return { ...d, num };
  });
}

/** 等级上限：`hero_horse_data[horse_id].max_lev`（100） */
export function maxLevOf(data: GameData, baseId: number): number {
  return Math.trunc(Number(data.record<{ max_lev?: unknown }>('hero_horse_data', 'hero_horse_data', baseId)?.max_lev ?? 0));
}

/** 该马的碎片 base_id（`hero_horse_data[horse_id].reborn_return[0].base_id`，例：惊帆 → 7001101） */
export function pieceIdOf(data: GameData, baseId: number): number {
  const back = data.record<{ reborn_return?: unknown }>('hero_horse_data', 'hero_horse_data', baseId)?.reborn_return;
  const first = parseDescList(back)[0];
  return first ? Number(first.base_id ?? 0) : 0;
}

/** 从资源描述符对象里取第一条 `type=loss|gain` 的 `{base_id,num}` */
function parseDescList(raw: unknown): { base_id?: number; num?: number }[] {
  if (!raw || typeof raw !== 'object') return [];
  const out: { base_id?: number; num?: number }[] = [];
  for (const v of Object.values(raw as Record<string, unknown>)) {
    const d = v as { type?: string; base_id?: number; num?: number; label?: string };
    if (d && (d.type === 'loss' || d.type === 'gain') && Number(d.base_id) > 0) {
      out.push({ base_id: Number(d.base_id), num: Number(d.num ?? 1) });
    }
  }
  return out;
}

/** 骑乘状态写回：**背包实例的 `exattr` 是权威**，武将条目同步一份（客户端两处都读） */
function writeHorseLevel(
  player: Player,
  bagItem: { exattr?: unknown },
  entry: { exattr?: unknown },
  patch: { lev?: number; star?: number; stage?: number }
): void {
  const ex = asExattr(bagItem);
  if (patch.lev !== undefined) setExattr(ex, 9, patch.lev);
  if (patch.star !== undefined) setExattr(ex, 10, patch.star);
  if (patch.stage !== undefined) setExattr(ex, 14, patch.stage);
  entry.exattr = ex;
  player.markDirty('bag');
  player.afterCommit(() => notifyBagChange(player));
  player.markDirty('hero');
}

/** 该实例是否正被某个武将骑乘 */
function isHorseWorn(player: Player, instanceId: number): boolean {
  for (const h of getHeroes(player).heroes) {
    for (const e of horseListOf(h)) {
      if (Number(e.id) === Number(instanceId)) return true;
    }
  }
  return false;
}

function asExattr(entry: { exattr?: unknown }): Exattr[] {
  if (!Array.isArray(entry.exattr)) entry.exattr = [];
  return entry.exattr as Exattr[];
}

/* ------------------------------------------------------------------ */
/* 模块存档 + 图鉴加成                                                    */
/* ------------------------------------------------------------------ */

export interface HorseSave {
  /** 已领取的图鉴（`handbook_id`）—— 客户端 `status` 2 = 已领取 */
  handbookTaken: Record<string, number>;
}

export function getHorseSave(player: Player): HorseSave {
  return player.get<HorseSave>('horse', () => ({ handbookTaken: {} }));
}

/**
 * **战马图鉴加成**（全队）：已领取的 `hero_horse_handbook` 行的 `attr` + `power`。
 *
 * 调用方把它并进 `extraFlat` / `extraFcBonus`（与神器、兵法图鉴同一口径），
 * 见 `hero.ts: heroToProto` 与 `role.ts: computeFightCapacity`。
 */
export function horseHandbookOf(
  data: GameData,
  player: Player
): { flat: Record<string, number>; fcBonus: number } {
  const flat: Record<string, number> = {};
  let fcBonus = 0;
  const save = typeof player.read === 'function' ? player.read<HorseSave>('horse') : getHorseSave(player), ledger = save?.handbookTaken;
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) return { flat, fcBonus };
  for (const [id, taken] of Object.entries(ledger)) {
    if (taken !== 1 || !/^[1-9]\d*$/.test(id) || String(Number(id)) !== id) continue;
    let row: { attr?: unknown; power?: unknown };
    try { row = handbookRow(data, Number(id)); } catch { continue; }
    fcBonus += Number(row.power ?? 0) || 0;
    for (const [k, v] of Object.entries((row.attr ?? {}) as Record<string, unknown>)) {
      const val = Number(v) || 0;
      if (val !== 0) flat[k] = (flat[k] ?? 0) + val;
    }
  }
  return { flat, fcBonus };
}

function horseListOf(hero: HeroEntity): { id?: unknown; base_id?: unknown; pos?: unknown; exattr?: unknown }[] {
  return Array.isArray(hero.horse_list)
    ? (hero.horse_list as { id?: unknown; base_id?: unknown; pos?: unknown; exattr?: unknown }[])
    : [];
}

function heroName(data: GameData, player: Player, heroId: number): string {
  const hero = getHeroes(player).heroes.find((h) => Number(h.id) === heroId);
  if (!hero) return '';
  const base = data.record<{ name?: string }>('hero_data', 'heroBase', Number(hero.base_id));
  return String(base?.name ?? '') || `武将${hero.base_id}`;
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** 供测试/GM 用：把一匹战马发给玩家（带等级/星级/阶的 `exattr`） */
export function grantHorse(player: Player, baseId: number, lev = 0, star = 0, stage = 0): { id: number } {
  const bag = getBag(player);
  const ex: Exattr[] = [];
  setExattr(ex, 9, lev);
  setExattr(ex, 10, star);
  setExattr(ex, 14, stage);
  const item = { id: bag.next_id++, base_id: baseId, num: 1, bind: 1, exattr: ex };
  bag.items.push(item);
  player.markDirty('bag');
  notifyBagChange(player);
  return { id: item.id };
}
