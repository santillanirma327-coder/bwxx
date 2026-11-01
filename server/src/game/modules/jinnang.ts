import {heroLinkEffective} from '../services/heroLinkState.ts';
/**
 * 锦囊（客户端 `silk` / `jinnang_list`，道具分组 `EItmGp.gp5`）—— 协议段 2003x。
 *
 * | 协议 | 客户端入口 | 说明 |
 * |---|---|---|
 * | `S20030 {hero_id, pos, item_id}` | `send20030`（`main.beautified.js:18626`） | 穿戴 |
 * | `S20031 {hero_id, pos}` | `send20031`（@18633） | 脱下 |
 * | `S20032 {src_hero_id,src_pos,tar_hero_id,tar_pos}` | `send20032`（@18640） | 与别的武将交换 |
 * | `S20033 {hero_id}` | `send20033`（@18647） | 可替换列表（`R20033.list[{base_id,pos,hero_id,hero_name}]`） |
 * | `S20034/S20035 {hero_id,item_id,type}` | `clickCz`/`clickBc`（@23864/@23876） | **特殊锦囊洗炼**（type 1=背包 2=武将） |
 * | `S20036 {}` / `S20037 {skill_list[{skill_id}]}` | @23903/@23914 | 锦囊技能方案（读取 / 保存） |
 * | `S20038 {type}` | `sd20038`（@23927） | 洗炼消耗查询（`R20038 {type,count,max_count,if_free}`） |
 *
 * ## 数据模型
 *
 * - 道具分组5；孔位类别用infoBase.type（1普通/2特殊），不要混用item_data.type。
 *   401/402常量指定的9070020/9070010才是可洗炼特殊锦囊，item_data.type分别为3/4。
 *   品质 `color` 3~6（紫/橙/红/金）。
 * - 孔位：`hero_jinnang_data#pos[pos]`，12 个：pos 1~10 `{need_star:6, need_role_lev:56~190, type:1}`、
 *   pos 11 `{need_star:13, type:2}`、pos 12 `{need_star:15, type:2}`。
 *   ★ 这就是客户端提示「武将 6 星可穿戴锦囊」的出处，服务端**必须按它校验**。
 * - 锦囊**没有等级**（配置 `hero_jinnang_data#infoBase[base_id] = {type, fc, limit, desc, desc2}`），
 *   它的战力是配置直给的 `fc`（7200 ~ 216000，见 `services/fighting.ts: jinnangFcBonusOf`）。
 * - 洗炼出的属性落在 `exattr`：`silkSkll1/2=34/35`（技能）、`spSilkAtt1/2=36/37`（特殊属性）、
 *   `spSilkTAtt1/2=32/33` 是**洗炼预览（临时）**那一份 —— 保存（`20035`）才写回正式字段。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import { findHero, getHeroes, HeroModule, type HeroEntity } from './hero.ts';
import { costByDesc, parseDescriptors } from '../services/rewards.ts';
import { findItemById, getExattr, setExattr, notifyBagChange, type Exattr } from '../services/item.ts';
import { EQUIP_KIND_CFG, entryAtPos } from '../services/equipSlots.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { queryJinnangSave, assertJinnangWriteState, jinnangBag, splitJinnangId, jinnangWishLimit as wishLimit } from '../services/jinnangState.ts';
import { BagModule, StorageType } from './bag.ts';
import { pushRoleData } from './role.ts';

const KIND = 'jinnang' as const;
// Native HeroConst.HOLIYS_SGC: one wearer per item type across the entire hero roster.
const SINGLE_WEARER = new Set([9060060, 9060070, 9060085, 9060086]);

/**
 * 特殊锦囊洗炼：`exattr` 的**候选/生效**两套字段（客户端 `gCzDt`，@23814-23863）。
 *
 * | 槽 | 候选（洗炼结果） | 生效 | 内容 |
 * |---|---|---|---|
 * | 技能 1 | `silkTSkll1=30` | `silkSkll1=34` | `hero_jinnang_data#skillCfg` 的**键**（id） |
 * | 技能 2 | `silkTSkll2=31` | `silkSkll2=35` | 同上 |
 * | 属性 1 | `spSilkTAtt1=32` | `spSilkAtt1=36` | `hero_jinnang_data#spSilkAttr` 的键 1~16 |
 * | 属性 2 | `spSilkTAtt2=33` | `spSilkAtt2=37` | 同上 |
 *
 * `S20034`（`clickCz`）= 洗炼：按 `#costCfg[special_red_recast_loss|special_gold_recast_loss]`
 * 扣材料，随机出 4 个候选；`S20035`（`clickBc`）= **保存**：候选覆盖到生效字段。
 */
const CAND = { skill1: 30, skill2: 31, att1: 32, att2: 33 } as const;
const LIVE = { skill1: 34, skill2: 35, att1: 36, att2: 37 } as const;

/** 锦囊模块存档（技能方案 + 洗炼次数） */
export interface JinnangSave {
  /** 技能方案（`S20037` 保存的 skill_id 列表，`S20036` 读回） */
  skills: number[];
  /** 特殊锦囊洗炼：日期(YYYY-MM-DD) 与当天次数 */
  recastDate: string;
  recastCount: number;
  /** Per-quality progress toward lucky recast. Legacy daily totals cannot identify either quality. */
  recastProgress?: Record<string, number>;
}

export function getJinnangSave(player: Player): JinnangSave {
  const save = player.get<JinnangSave>('jinnang', () => ({ skills: [], recastDate: '', recastCount: 0 }));
  save.skills ??= []; save.recastDate ??= ''; save.recastCount ??= 0;
  return save;
}

interface ItemRow {
  name?: string;
  group?: number;
  type?: number;
  color?: number;
}

export class JinnangModule implements GameModule {
  readonly name = 'jinnang';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20030, (ctx) => this.guardedWrite(ctx, () => this.onWear(ctx)));
    reg.on(NProto.S20031, (ctx) => this.guardedWrite(ctx, () => this.onTakeOff(ctx)));
    reg.on(NProto.S20032, (ctx) => this.guardedWrite(ctx, () => this.onSwap(ctx)));
    reg.on(NProto.S20033, (ctx) => this.onSamePosList(ctx));
    reg.on(NProto.S20034, (ctx) => this.guardedWrite(ctx, () => this.onRecast(ctx)));
    reg.on(NProto.S20035, (ctx) => this.guardedWrite(ctx, () => this.onRecastApply(ctx)));
    reg.on(NProto.S20036, (ctx) => this.onSkillQuery(ctx));
    reg.on(NProto.S20037, (ctx) => this.guardedWrite(ctx, () => this.onSkillSave(ctx)));
    reg.on(NProto.S20038, (ctx) => this.onRecastCost(ctx));
  }

  private guardedWrite(ctx: GameContext, action: () => void): void {
    if (!ctx.session.player) return;
    try { assertJinnangWriteState(ctx); action(); }
    catch (error) {
      if (ctx.cmd === NProto.S20037) ctx.session.send(ctx.cmd, { res: 0, msg: String(error), skill_list: [] });
      else this.fail(ctx, ctx.cmd, String(error));
    }
  }

  /* ------------------------- 穿戴 / 脱下 / 交换 / 列表 ------------------------- */

  private onWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const itemId = toNum(ctx.data.item_id);
    const hero = player.read<{ heroes: HeroEntity[] }>('hero')?.heroes.find(h => h.id === heroId);
    if (!hero) return this.fail(ctx, NProto.R20030, '武将不存在', heroId, pos);
    try {
      player.commitMutation(() => {
        for (const h of getHeroes(player).heroes) h.jinnang_list ??= [];
        const item = findItemById(player, itemId);
        if (!Number.isSafeInteger(itemId) || !item || item.num < 1 || getHeroes(player).heroes.some(h => h.jinnang_list.some(e => e.id === itemId))) throw Error('没有这件可穿戴锦囊');
        const old = entryAtPos(hero, KIND, pos);
        if (old && findItemById(player, old.id)) throw Error('锦囊实例重复');
        this.validatePlacement(ctx, hero, pos, item.base_id, [{ hero: heroId, pos }]);
        const bag = jinnangBag(player), index = bag.items.findIndex(e => e.id === itemId);
        let chosen = structuredClone(item);
        if (item.num > 1) { chosen.id = splitJinnangId(player, bag); chosen.num = 1; item.num--; }
        else bag.items.splice(index, 1);
        if (old) { const { pos, ...saved } = old; bag.items.push({ ...saved, num: 1, bind: saved.bind ?? 1 }); }
        const { num, ...saved } = chosen;
        hero.jinnang_list = [...hero.jinnang_list.filter(e => e.pos !== pos), { ...saved, pos }];
        player.markDirty('hero'); player.markDirty('bag'); notifyBagChange(player);
        this.publish(ctx);
      });
    } catch (error) { return this.fail(ctx, NProto.R20030, String(error), heroId, pos); }
    ctx.session.send(NProto.R20030, { res: 1, msg: '', hero_id: heroId, pos });
    ctx.world.log.info(`锦囊穿戴 rid=${player.rid} hero=${heroId} pos=${pos} item=${itemId}`);
  }

  private onTakeOff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = player.read<{ heroes: HeroEntity[] }>('hero')?.heroes.find(h => h.id === heroId);
    if (!hero) return this.fail(ctx, NProto.R20031, '武将不存在', heroId, pos);
    try {
      player.commitMutation(() => {
        for (const h of getHeroes(player).heroes) h.jinnang_list ??= [];
        if (!Number.isSafeInteger(pos) || pos < 1 || pos > 12) throw Error('锦囊位置无效');
        const entry = entryAtPos(hero, KIND, pos), bag = jinnangBag(player);
        if (entry && bag.items.some(e => e.id === entry.id)) throw Error('锦囊实例重复');
        if (!entry) throw Error('该位置没有锦囊');
        const { pos: slot, ...saved } = entry;
        bag.items.push({ ...saved, num: 1, bind: saved.bind ?? 1 });
        hero.jinnang_list = hero.jinnang_list.filter(e => e.pos !== pos);
        player.markDirty('hero'); player.markDirty('bag'); notifyBagChange(player);
        this.publish(ctx);
      });
    } catch (error) { return this.fail(ctx, NProto.R20031, String(error), heroId, pos); }
    ctx.session.send(NProto.R20031, { res: 1, msg: '', hero_id: heroId, pos });
    ctx.world.log.info(`锦囊脱下 rid=${player.rid} hero=${heroId} pos=${pos}`);
  }

  private onSwap(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const src = player.read<{ heroes: HeroEntity[] }>('hero')?.heroes.find(h => h.id === toNum(ctx.data.src_hero_id));
    const tar = player.read<{ heroes: HeroEntity[] }>('hero')?.heroes.find(h => h.id === toNum(ctx.data.tar_hero_id));
    if (!src || !tar) return ctx.session.send(NProto.R20032, { res: 0, msg: '武将不存在' });
    const sp = toNum(ctx.data.src_pos), tp = toNum(ctx.data.tar_pos);
    try {
      player.commitMutation(() => {
        for (const h of getHeroes(player).heroes) h.jinnang_list ??= [];
        if (![sp, tp].every(p => Number.isSafeInteger(p) && p >= 1 && p <= 12) || (src.id === tar.id && sp === tp)) throw Error('交换位置无效');
        const s = entryAtPos(src, KIND, sp), t = entryAtPos(tar, KIND, tp);
        if (!s && !t) throw Error('没有可交换的锦囊');
        const excluded = [{ hero: src.id, pos: sp }, { hero: tar.id, pos: tp }];
        if (s) this.validatePlacement(ctx, tar, tp, s.base_id, excluded);
        if (t) this.validatePlacement(ctx, src, sp, t.base_id, excluded);
        src.jinnang_list = src.jinnang_list.filter(e => e.pos !== sp && (src !== tar || e.pos !== tp));
        if (src !== tar) tar.jinnang_list = tar.jinnang_list.filter(e => e.pos !== tp);
        if (t) src.jinnang_list.push({ ...t, pos: sp });
        if (s) tar.jinnang_list.push({ ...s, pos: tp });
        player.markDirty('hero');
        this.publish(ctx);
      });
    } catch (error) { return ctx.session.send(NProto.R20032, { res: 0, msg: String(error) }); }
    ctx.session.send(NProto.R20032, { res: 1, msg: '' });
    ctx.world.log.info(
      `锦囊交换 rid=${player.rid} ${src.id}:${toNum(ctx.data.src_pos)} <-> ${tar.id}:${toNum(ctx.data.tar_pos)}`
    );
  }

  /**
   * `S20033 {hero_id}` → `R20033 {list[{base_id,pos,hero_id,hero_name}]}`
   *
   * ⚠️ 客户端的 `pos` 来自 `this.silkTarPos`（**不在请求里**），
   *   所以服务端把"别的武将在该位置上的锦囊"都列出来最省事；
   *   客户端 `on20033` 自己按 `hero_jinnang_data#pos[tarPos].type` 过滤（@18656）。
   *   它还要求 `hero_jinnang_data#infoBase[base_id]` 存在（@18659）。
   */
  private onSamePosList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const raw = player.read<any>('hero'), heroes = Array.isArray(raw?.heroes) ? raw.heroes : [];
    const valid = (v: unknown, max = 0x7fffffff) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= max;
    const list = heroes.filter((h: any) => h && valid(h.id) && h.id !== heroId && Array.isArray(h.jinnang_list)).flatMap((h: any) => h.jinnang_list.filter((e: any) => e && valid(e.base_id) && valid(e.pos, 12) && jinnangInfo(ctx.world.deps.data, e.base_id)).map((e: any) => ({
      base_id: e.base_id, pos: e.pos, hero_id: h.id,
      hero_name: String(ctx.world.deps.data.record<{ name?: string }>('hero_data', 'heroBase', h.base_id)?.name ?? '') || `武将${h.base_id}`,
    })));
    ctx.session.send(NProto.R20033, { list });
  }

  /* ------------------------- 特殊锦囊洗炼（20034 洗炼 / 20035 保存） ------------------------- */

  /**
   * `S20034 {hero_id, item_id, type}` → `R20034 {res,msg,hero_id,item_id,type}`
   *
   * `type` 1=背包、2=武将；费用按实际道具的红/金品质取300/1000两份材料。
   *
   * 洗炼结果写进**候选**槽位（30~33），玩家点「保存」（`S20035`）才覆盖到生效槽位（34~37）。
   * 成功前先推背包与R20002，使gCzDt2读取的候选已经更新。
   */
  private onRecast(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const itemId = toNum(ctx.data.item_id);
    const type = toNum(ctx.data.type);
    let quality = 0;
    try {
      player.commitMutation(() => {
        const entry = this.recastEntry(ctx, heroId, itemId, type);
        quality = Number(data.record<ItemRow>('item_data', 'get_data', entry.base_id)?.type);
        const cost = this.recastCost(data, quality), costs = parseDescriptors(cost);
        if (!costs.length || costs.some(c => c.type !== 'loss' || !Number.isSafeInteger(Number(c.num)) || Number(c.num) <= 0)) throw Error('洗炼消耗配置无效');
        const high = skillPool(data), low = Object.entries(data.sheet<{ lev: number }>('hero_jinnang_data', 'skillCfg')).filter(([, r]) => r.lev === 1).map(([k]) => Number(k)), attIds = attrPool(data);
        if (!high.length || !low.length || !attIds.length) throw Error('洗炼结果配置无效');
        const save = getJinnangSave(player), max = wishLimit(data, quality), count = recastProgress(save, quality, max);
        const lucky = count === max, wishes = [...new Set(save.skills)].filter(id => high.includes(id));
        if (lucky && !wishes.length) throw Error('请先选择心愿技能再进行幸运重铸');
        if (!costByDesc(player, cost)) throw Error('重铸材料不足');
        const ex = asExattr(entry), pick = (pool: number[]) => pool[Math.floor(Math.random() * pool.length)];
        // BWXX descriptions define legal combinations; their relative probabilities are not published.
        const combinations = quality === 3 ? [[high, low], [low, low], [high, []]] : [[high, high], [high, low]];
        const combination = combinations[Math.floor(Math.random() * combinations.length)];
        const s1 = lucky ? pick(wishes) : pick(combination[0]);
        const second = lucky && quality === 3 ? low : combination[1];
        setExattr(ex, CAND.skill1, s1); setExattr(ex, CAND.skill2, second.length ? pick(second) : 0);
        setExattr(ex, CAND.att1, pick(attIds)); setExattr(ex, CAND.att2, quality === 4 ? pick(attIds) : 0);
        save.recastProgress ??= {}; save.recastProgress[String(quality)] = lucky ? 0 : count + 1;
        player.markDirty('jinnang'); player.markDirty(type === 1 ? 'bag' : 'hero');
        this.publish(ctx);
      });
    } catch (error) { return this.fail(ctx, NProto.R20034, String(error), heroId); }
    this.sendRecastCost(ctx, quality);
    ctx.session.send(NProto.R20034, { res: 1, msg: '', hero_id: heroId, item_id: itemId, type });
  }

  /** `S20035 {hero_id,item_id,type}` —— 保存（候选 30~33 → 生效 34~37） */
  private onRecastApply(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const itemId = toNum(ctx.data.item_id);
    const type = toNum(ctx.data.type);
    try {
      player.commitMutation(() => {
        const entry = this.recastEntry(ctx, heroId, itemId, type), ex = asExattr(entry);
        const skills = new Set(Object.keys(ctx.world.deps.data.sheet('hero_jinnang_data', 'skillCfg')).map(Number)), attrs = new Set(attrPool(ctx.world.deps.data));
        const values = [30, 31, 32, 33].map(k => getExattr(ex, k));
        const quality = Number(ctx.world.deps.data.record<ItemRow>('item_data', 'get_data', entry.base_id)?.type);
        const levels = values.slice(0, 2).filter(Boolean).map(v => Number(ctx.world.deps.data.record<{ lev: number }>('hero_jinnang_data', 'skillCfg', v)?.lev));
        const validSkills = quality === 3 ? (levels.length === 1 && levels[0] === 2) || (levels.length === 2 && levels.includes(1)) : levels.length === 2 && levels.includes(2);
        if (!values.every((v, i) => Number.isSafeInteger(v) && ((i === 1 || (i === 3 && quality === 3)) && v === 0 || (i < 2 ? skills : attrs).has(v))) || !values[0] || !validSkills || (quality === 3 && values[3] !== 0)) throw Error('没有完整有效的洗炼结果');
        values.forEach((v, i) => setExattr(ex, 34 + i, v));
        entry.exattr = ex.filter(e => ![30, 31, 32, 33].includes(e.type));
        player.markDirty(type === 1 ? 'bag' : 'hero');
        this.publish(ctx);
      });
    } catch (error) { return this.fail(ctx, NProto.R20035, String(error), heroId); }
    ctx.session.send(NProto.R20035, { res: 1, msg: '', hero_id: heroId, item_id: itemId, type });
  }

  /* ------------------------- 锦囊技能方案（20036 / 20037） ------------------------- */

  /** `S20036 {}` → `R20036 {skill_list[{skill_id}]}` */
  private onSkillQuery(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = queryJinnangSave(player), pool = new Set(skillPool(ctx.world.deps.data));
    ctx.session.send(NProto.R20036, { skill_list: [...new Set(save.skills)].filter(id => pool.has(id)).slice(0, 4).map((skill_id) => ({ skill_id })) });
  }

  /**
   * `S20037 {skill_list[{skill_id}]}` → `R20037 {res,msg,skill_list}`
   *
   * 保存锦囊技能方案（客户端 `sd20037`，@23914）。技能池是
   * `hero_jinnang_data#skillCfg` 里 `lev == 2` 的行（`gSilkSkillLs`，@23795-23813）。
   */
  private onSkillSave(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    if (!Array.isArray(ctx.data.skill_list)) return ctx.session.send(NProto.R20037, { res: 0, msg: '心愿技能数据格式错误', skill_list: [] });
    const raw = ctx.data.skill_list as { skill_id?: unknown }[];
    const pool = new Set(skillPool(data));
    const picked: number[] = [];
    for (const one of raw) {
      const id = toNum(one.skill_id);
      if (!Number.isSafeInteger(id) || !pool.has(id)) return ctx.session.send(NProto.R20037, { res: 0, msg: '心愿技能无效', skill_list: [] });
      if (!picked.includes(id)) picked.push(id);
    }
    if (picked.length > 4) return ctx.session.send(NProto.R20037, { res: 0, msg: '最多选择4个心愿技能', skill_list: [] });
    try {
      player.commitMutation(() => { getJinnangSave(player).skills = picked; player.markDirty('jinnang'); });
    } catch (error) { return ctx.session.send(NProto.R20037, { res: 0, msg: String(error), skill_list: [] }); }
    ctx.session.send(NProto.R20037, {
      res: 1,
      msg: '',
      skill_list: picked.map((skill_id) => ({ skill_id })),
    });
    ctx.world.log.info(`锦囊技能方案 rid=${player.rid} 保存 ${picked.length} 条 skill_id=[${picked.join(',')}]`);
  }

  /* ------------------------- 洗炼消耗查询（20038） ------------------------- */

  /** R20038 uses quality 3/4, unlike 20034/20035 source 1/2. max_count is lucky progress, not a daily cap. */
  private onRecastCost(ctx: GameContext): void {
    if (ctx.session.player) this.sendRecastCost(ctx, toNum(ctx.data.type));
  }

  private sendRecastCost(ctx: GameContext, type: number): void {
    if (![3, 4].includes(type)) return ctx.session.send(NProto.R20038, { type: 0, count: 0, max_count: 0, if_free: 0 });
    const max = wishLimit(ctx.world.deps.data, type), count = recastProgress(queryJinnangSave(ctx.session.player!), type, max);
    ctx.session.send(NProto.R20038, { type, count, max_count: max, if_free: 0 });
  }

  /* ------------------------- 内部工具 ------------------------- */

  private validatePlacement(ctx: GameContext, hero: HeroEntity, pos: number, baseId: number, excluded: { hero: number; pos: number }[]): void {
    validateJinnangPlacement(ctx.world.deps.data, ctx.session.player!, hero, pos, baseId, excluded);
  }

  /** 20034/20035 type is NSpSilkCt.EType: 1 bag, 2 hero; quality comes from the actual item. */
  private recastEntry(ctx: GameContext, heroId: number, itemId: number, source: number): { base_id: number; exattr?: unknown } {
    const player = ctx.session.player!;
    if (![1, 2].includes(source) || !Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 0x7fffffff || !Number.isSafeInteger(heroId) || heroId < 0 || heroId > 0x7fffffff || (source === 2 && heroId === 0)) throw Error('洗炼目标无效');
    const entry = source === 1 ? findItemById(player, itemId) : findHero(player, heroId)?.jinnang_list.find(e => e.id === itemId);
    const data = ctx.world.deps.data, red = Number(data.record<{ value: number }>('base_data', '1', 401)?.value), gold = Number(data.record<{ value: number }>('base_data', '1', 402)?.value);
    if (!entry || ![red, gold].includes(entry.base_id) || (source === 1 && ('num' in entry && entry.num !== 1))) throw Error('没有这件特殊锦囊');
    return entry;
  }

  /** `#costCfg[special_red_recast_loss | special_gold_recast_loss].val` */
  private recastCost(data: GameData, type: number): unknown {
    const key = type === 4 ? 'special_gold_recast_loss' : 'special_red_recast_loss';
    return data.record<{ val?: unknown }>('hero_jinnang_data', 'costCfg', key)?.val;
  }

  private publish(ctx: GameContext): void {
    const owner = ctx.session.player!, player = previewPlayer(owner), session = Object.create(ctx.session), module = new HeroModule();
    session.player = player;
    session.send = (cmd: number, value: Record<string, unknown>) => { const payload = structuredClone(value); owner.afterCommit(() => ctx.session.send(cmd, payload)); };
    new BagModule().pushChange({ ...ctx, session }, StorageType.backpack);
    session.send(NProto.R20002, { flag: 1, list: getHeroes(player).heroes.map(h => module.heroToProto(h, ctx.world.deps.data, player)) });
    pushRoleData(session);
    owner.afterCommit(() => ctx.world.invalidateRank?.());
  }

  private fail(ctx: GameContext, cmd: number, msg: string, heroId = 0, pos = 0): void {
    const wire = (value: unknown, max = 0x7fffffff) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : 0;
    ctx.session.send(cmd, { res: 0, msg, hero_id: wire(heroId), pos: wire(pos, 127), item_id: wire(ctx.data.item_id), type: wire(ctx.data.type, 127) });
  }
}

/** Shared by individual wear/swap and atomic preset plans; roster may be the planned final state. */
export function validateJinnangPlacement(data: GameData, player: Player, hero: HeroEntity, pos: number, baseId: number, excluded: {hero:number;pos:number}[], roster = getHeroes(player).heroes): void {
    const cond = data.record<{ need_star: number; need_role_lev: number; type: number }>('hero_jinnang_data', 'pos', pos), info = jinnangInfo(data, baseId);
    if (!Number.isSafeInteger(pos) || !cond || !info || !isJinnangItem(data, baseId) || cond.type !== info.type) throw Error('锦囊类型与孔位不符');
    if (player.lev < cond.need_role_lev || heroLinkEffective(data,player,hero).star < cond.need_star) throw Error('等级或武将星级不足');
    // Native getIsSyByHeroBaseIdAnySilkBaseId checks limit as a hero base-id allowlist.
    const allowed = Object.values(info.limit ?? {}).map(Number);
    if (allowed.length && !allowed.includes(hero.base_id)) throw Error('该武将不适用此锦囊');
    if (SINGLE_WEARER.has(baseId) && roster.some(h => h.jinnang_list.some(e =>
      e.base_id === baseId && !excluded.some(x => x.hero === h.id && x.pos === e.pos)))) throw Error('此锦囊仅限1名武将佩戴');
    if (info.type === 1 && hero.jinnang_list.some(e => e.base_id === baseId && !excluded.some(x => x.hero === hero.id && x.pos === e.pos))) throw Error('该武将已穿戴同款锦囊');
}

/** 技能池：`hero_jinnang_data#skillCfg` 里 `lev == 2` 的行的**键**（客户端 `gSilkSkill(id)` 也按键查） */
export function skillPool(data: GameData): number[] {
  const out: number[] = [];
  const rows = data.sheet<{ lev?: number; skill_id?: number }>('hero_jinnang_data', 'skillCfg');
  for (const [k, v] of Object.entries(rows)) {
    if (Number(v?.lev) === 2) out.push(Number(k));
  }
  return out;
}

/** 特殊属性池：`hero_jinnang_data#spSilkAttr` 的键 1~16 */
export function attrPool(data: GameData): number[] {
  return Object.keys(data.sheet('hero_jinnang_data', 'spSilkAttr')).map((k) => Number(k));
}

/** `entry.exattr` 的安全视图 */
function asExattr(entry: { exattr?: unknown }): Exattr[] {
  if (!Array.isArray(entry.exattr)) entry.exattr = [];
  return entry.exattr as Exattr[];
}

function recastProgress(save: JinnangSave, quality: number, max: number): number {
  const count = Number(save.recastProgress?.[String(quality)] ?? 0);
  return Number.isSafeInteger(count) && count >= 0 && count <= max ? count : 0;
}

/** `hero_jinnang_data#infoBase[base_id]`（服务端判断"是不是锦囊"用） */
export function jinnangInfo(data: GameData, baseId: number): { type?: number; fc?: number; desc2?: string; limit?: Record<string, string> } | undefined {
  return data.record('hero_jinnang_data', 'infoBase', baseId);
}

export function isJinnangItem(data: GameData, baseId: number): boolean {
  return EQUIP_KIND_CFG.jinnang.groups.includes(Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.group ?? 0));
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
