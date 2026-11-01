/**
 * 玉石（客户端 `ysList` / "玉石培养"，道具分组 `EItmGp.gp25`）—— 协议段 2005x / 2007x。
 *
 * | 协议 | 客户端入口 | 说明 |
 * |---|---|---|
 * | `S20050 {hero_id,pos,item_id}` | `send20050`（`main.beautified.js:21093`） | 穿戴（`item_id` = **背包实例 id**） |
 * | `S20051 {hero_id,pos}` | `send20051`（@21100） | 脱下 |
 * | `S20052 {src_hero_id,src_pos,tar_hero_id,tar_pos}` | `send20052`（@21109） | 两武将孔位互换 |
 * | `S20053 {hero_id}` | `send20053`（@21116） | **其它武将同一孔位的玉石列表**（不是"可穿列表"） |
 * | `S20054 {hero_id,pos,item_list[{item_id,num}]}` | `send20054`（@21135） | **强化**（吃材料涨经验/升星） |
 * | `S20070 {hero_id,pos}` | `sd20070` | **首次升阶**（色 5 → 色 6，换 base_id） |
 * | `S20071 {hero_id,pos}` | `sd20071` | **升阶**（阶 1→5） |
 * | `S20072 {hero_id,pos,item_list[…]}` | `sd20072`（@23274） | **提炼**（提炼石 → `ysTlLev`） |
 * | `S20073 {hero_id,pos}` | `cliXlBtn`（@23631） | **洗炼**（扣元宝，生成候选属性） |
 * | `S20074 {hero_id,pos}` | `cliXlChangeBtn`（@23651） | **替换**（候选 25..29 → 生效 20..24） |
 *
 * ⚠️ 任务书起点把 `20073/20074` 当成了"提炼"、且不知道有个 `20072` ——
 *    实际是 `20072` 提炼、`20073` 洗炼、`20074` 替换（依据：`rv20072→setYsDt(3)` 提炼页、
 *    `rv20073/rv20074→setYsDt(4)` 洗炼页，@23289-23309）。搞反会把两个页签功能对调。
 *
 * ## 数据模型（全部逐字核对过客户端 / 配置表，详见 `docs/re/jade-protocols.md`）
 *
 * - 玉石道具：`item_data.get_data[4000T0C]`（40 个，`group=25`）：`T` = 类型 1~8
 *   （1生命 2攻击 3增伤 4减伤 5青龙 6白虎 7朱雀 8玄武），`C` = 品质 1~6。
 *   材料：粉尘 `4000901~908`（`group=26, type = 玉石type`）、提炼石 `4001001~004`（`group=26, type=9`）。
 * - 孔位 8 个：`hero_jade_pos[pos] = {need_type: pos, need_star: 1, need_role_lev: 125}`
 *   —— **第 i 孔只能放 `type == i` 的玉石，且要 125 级**（官方口径，别改成 1 级）。
 * - `hero.jade_list[]` 的 `exattr`（客户端 `bagCtrl.getExattrVByK`）：
 *   `7=ysLev` 星级(0~10)、`8=ysExp` 当前星内经验、`15=ysTlLev` 提炼等级、`16=ysTlExp`、
 *   `17=ysRankNum` 阶(0~5)、`20..24=ysAttr1..5` **生效的洗炼属性**、`25..29=ysAttr1_t..5_t` 候选。
 *   ★ `20..29` 里存的**不是属性数值，而是属性池 id 1..10**；真实属性要用
 *   `hero_jade_data#"13"[100000 + 100*tlLev + id].attr` 反查（提炼等级越高数值越大）。
 * - 经验/上限：`hero_jade_lev[jade_type*1000+color*100+star].exp`（每星需求，`999999`=满星）、
 *   `hero_jade_limit[type*1000+color*100].stren_lev`（星级上限）、
 *   `"10"[tlLev].exp`（每级提炼需求）、`"11"[rankNum].extract_lev`（提炼上限）、
 *   `"12"[rankNum].loss`（洗炼元宝 200~400）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { findHero, getHeroes, HeroModule } from './hero.ts';
import { BagModule, StorageType } from './bag.ts';
import { pushRoleData } from './role.ts';
import { createHeroRosterProjection } from '../services/heroRosterProjection.ts';
import { jadeEquipmentPlan, JadeEquipmentError } from '../services/jadeEquipment.ts';
import type { HeroEntity } from './hero.ts';
import type { ItemStack } from './initialSave.ts';
import {
  EquipAttrType,
  addItem,
  findItemById,
  getBag,
  getExattr,
  removeItemById,
  notifyBagChange,
  setExattr,
  type Exattr,
} from '../services/item.ts';
import { costByDesc } from '../services/rewards.ts';
import { EQUIP_KIND_CFG, entryAtPos, samePosEntries } from '../services/equipSlots.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { previewPlayer } from '../services/previewPlayer.ts';

const KIND = 'jade' as const;

/** 升阶/提炼/洗炼解锁等级（`HeroConst.HYS_SGC`，@81182） */
const HYS_SGC = 155;

interface ItemRow {
  name?: string;
  group?: number;
  type?: number;
  color?: number;
}

export class JadeModule implements GameModule {
  readonly name = 'jade';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20050, (ctx) => this.onEquipment(ctx));
    reg.on(NProto.S20051, (ctx) => this.onEquipment(ctx));
    reg.on(NProto.S20052, (ctx) => this.onEquipment(ctx));
    reg.on(NProto.S20053, (ctx) => this.onSamePosList(ctx));
    reg.on(NProto.S20054, (ctx) => this.onStrengthen(ctx));
    reg.on(NProto.S20070, (ctx) => this.onAscend(ctx, true));
    reg.on(NProto.S20071, (ctx) => this.onAscend(ctx, false));
    reg.on(NProto.S20072, (ctx) => this.onExtract(ctx));
    reg.on(NProto.S20073, (ctx) => this.onRecast(ctx));
    reg.on(NProto.S20074, (ctx) => this.onRecastApply(ctx));
  }

  /* ------------------------- 穿戴 / 脱下 / 交换 / 列表 ------------------------- */

  private onEquipment(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try {
      player.commitMutation(() => {
        const plan = jadeEquipmentPlan(ctx);
        player.set('hero', plan.roster);
        if (plan.bagChanged) player.set('bag', plan.bag);
        const view = previewPlayer(player), session = Object.create(ctx.session);
        session.player = view;
        session.send = (cmd: number, value: Record<string, unknown>) => {
          const payload = structuredClone(value);
          player.afterCommit(() => ctx.session.send(cmd, payload));
        };
        const data = ctx.world.deps.data, module = new HeroModule(), projection = createHeroRosterProjection(data, view);
        if (plan.bagChanged) new BagModule().pushChange({ ...ctx, session }, StorageType.backpack);
        session.send(NProto.R20002, { flag: 1, list: plan.roster.heroes.map(h => module.heroToProto(h, data, view, projection)) });
        pushRoleData(session);
        const fields = ctx.cmd === NProto.S20052 ? {} : { hero_id: ctx.data.hero_id, pos: ctx.data.pos };
        session.send(ctx.cmd, { res: 1, msg: '', ...fields });
        player.afterCommit(() => {
          if (plan.bagChanged) notifyBagChange(player);
          markSystemDirty(player, 'hero');
          ctx.world.invalidateRank?.();
          ctx.world.log.info(`玉石装备操作已保存 rid=${player.rid} cmd=${ctx.cmd}`);
        });
      });
    } catch (error) {
      const wire = (v: unknown, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0;
      const fields = ctx.cmd === NProto.S20052 ? {} : { hero_id: wire(ctx.data.hero_id, 0x7fffffff), pos: wire(ctx.data.pos, 127) };
      ctx.world.log.error(`玉石装备保存失败 rid=${player.rid} cmd=${ctx.cmd}: ${String(error)}`);
      ctx.session.send(ctx.cmd, { res: 0, msg: error instanceof JadeEquipmentError ? error.message : '玉石操作保存失败，请重试', ...fields });
    }
  }

  /**
   * `S20053 {hero_id}` → `R20053 {list[{base_id,pos,hero_id,hero_name,exattr[]}]}`
   *
   * 客户端 `on20053`（@21120）按 `this.silkTarPos`（**不在请求里**）过滤同一 pos，
   * 并用 `exattr` 读星级(`ysLev`)/提炼(`ysTlLev`)/阶(`ysRankNum`) ⇒ **exattr 必须带全**。
   */
  private onSamePosList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    // S20053 has no pos; the native HeroCtrl filters by its local silkTarPos.
    // The slot helper may initialize legacy lists, so use a detached roster.
    const view = previewPlayer(player), save = getHeroes(view);
    if (!save || !Array.isArray(save.heroes)) { ctx.session.send(NProto.R20053, { list: [] }); return; }
    save.heroes = save.heroes.filter(h => !!h && typeof h === 'object' && !Array.isArray(h));
    for (const hero of save.heroes) {
      if (Array.isArray(hero.jade_list)) hero.jade_list = hero.jade_list.filter(e => !!e && typeof e === 'object' && !Array.isArray(e));
    }
    const list: { base_id: number; pos: number; hero_id: number; hero_name: string; exattr: Exattr[] }[] = [];
    for (let pos = 1; pos <= EQUIP_KIND_CFG[KIND].maxPos; pos++) {
      for (const e of samePosEntries(save.heroes, KIND, pos, heroId)) {
        const integer = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff;
        if (!integer(e.hero_id) || !integer(e.base_id)) continue;
        list.push({
          base_id: e.base_id,
          pos: e.pos,
          hero_id: e.hero_id,
          hero_name: heroName(ctx.world.deps.data, view, e.hero_id),
          exattr: candidateExattr(e.exattr),
        });
      }
    }
    ctx.session.send(NProto.R20053, { list });
  }

  /* ------------------------- 强化（吃材料涨经验/升星） ------------------------- */

  /**
   * `S20054 {hero_id, pos, item_list[{item_id, num}]}` → `R20054 {res, msg, lev, exp}`
   *
   * ⚠️ `item_list[].item_id` 是**背包实例 id**（客户端 `send20054` 里 `parseInt(n)`
   *   既当请求字段又拿去 `bagCtrl.GetItemById`，@21144-21152），不是 base_id。
   *
   * 材料规则（客户端 `gMaterials(type)` + `gYsExp`）：
   *   - 粉尘（`group=26`，`type == 玉石.type`）→ `hero_jade_exp[base_id].exp`（10）
   *   - 另一颗玉石（`group=25`，`type == 玉石.type`，`color != 6`）→
   *     `hero_jade_lev[…].back_exp + 它自己的 ysExp`
   */
  private onStrengthen(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.expFail(ctx, NProto.R20054, '武将不存在');
    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.expFail(ctx, NProto.R20054, '该位置没有玉石');

    const row = data.record<ItemRow>('item_data', 'get_data', Number(entry.base_id)) ?? {};
    const type = Number(row.type ?? 0);
    const color = Number(row.color ?? 0);
    const jadeType = jadeTypeOf(data, type);
    const maxStar = maxStarOf(data, type, color);

    let star = getExattr(entry.exattr, EquipAttrType.ysLev);
    let exp = getExattr(entry.exattr, EquipAttrType.ysExp);

    const list = Array.isArray(ctx.data.item_list) ? (ctx.data.item_list as { item_id?: unknown; num?: unknown }[]) : [];
    if (list.length === 0) return this.expFail(ctx, NProto.R20054, '请选择强化材料');

    let fuel = 0;
    const consumed: { id: number; num: number }[] = [];
    for (const one of list) {
      const instanceId = toNum(one.item_id);
      const want = Math.max(1, toNum(one.num) || 1);
      const mat = findItemById(player, instanceId);
      if (!mat) continue;
      const mrow = data.record<ItemRow>('item_data', 'get_data', Number(mat.base_id)) ?? {};
      const group = Number(mrow.group ?? 0);
      const num = Math.min(want, Number(mat.num) || 1);
      if (Number(mrow.type ?? 0) !== type) continue;
      if (group === 26) {
        const per = Math.max(
          0,
          Math.trunc(
            Number(data.record<{ exp?: number }>('hero_jade_data', 'hero_jade_exp', Number(mat.base_id))?.exp ?? 0)
          )
        );
        fuel += per * num;
      } else if (group === 25 && Number(mrow.color ?? 0) !== 6) {
        const mJadeType = jadeTypeOf(data, Number(mrow.type ?? 0));
        const mStar = getExattr(mat.exattr, EquipAttrType.ysLev);
        const mExp = getExattr(mat.exattr, EquipAttrType.ysExp);
        const back = Math.max(
          0,
          Math.trunc(
            Number(
              data.record<{ back_exp?: number }>(
                'hero_jade_data',
                'hero_jade_lev',
                mJadeType * 1000 + Number(mrow.color ?? 0) * 100 + mStar
              )?.back_exp ?? 0
            )
          )
        );
        fuel += (back + mExp) * num;
      } else {
        continue;
      }
      consumed.push({ id: instanceId, num });
    }
    if (consumed.length === 0) return this.expFail(ctx, NProto.R20054, '请选择强化材料');
    if (fuel <= 0) return this.expFail(ctx, NProto.R20054, '该材料不能用于强化');
    if (maxStar > 0 && star >= maxStar) return this.expFail(ctx, NProto.R20054, '该玉石强化等级已到达上限');

    exp += fuel;
    while (star < maxStar) {
      const need = stepExp(data, jadeType, color, star);
      if (need <= 0 || need > exp) break;
      exp -= need;
      star += 1;
    }
    /** 满星后经验不再累计（客户端也是到顶就不涨） */
    if (star >= maxStar) exp = 0;

    for (const c of consumed) removeItemById(player, c.id, c.num);
    applyJadeLevel(entry, star, exp);
    this.commit(player, ctx, `玉石强化 hero=${heroId} pos=${pos} 材料经验=${fuel} 星=${star} 经验=${exp}`);
    ctx.session.send(NProto.R20054, { res: 1, msg: '', lev: star, exp });
  }

  /* ------------------------- 升阶（20070 首阶 / 20071 后续） ------------------------- */

  /**
   * 升阶。
   *
   * | 协议 | 条件 | 表 | 结果 |
   * |---|---|---|---|
   * | `S20070` | `color == 5` 且 `ysRankNum == 0` | `"7"[base_id] = {id2, loss}` | `base_id → id2`（色6）、阶 → 1 |
   * | `S20071` | `ysRankNum >= 1` 且 `< 5` | `"8"[type*100 + ysRankNum].loss` | 阶 +1 |
   *
   * 两段都**消耗背包里 1 颗同款至尊玉**（`4000X05`），并按被消耗那颗的
   * `back_exp + ysExp` **折算粉尘返还**（客户端 `11012` 文案承诺"经验转化为粉尘"，
   * ❓官方具体折算方式配置里查不到，这里按 §4.1 的写法：每 10 点经验 = 1 颗同类型粉尘）。
   * 升 1 阶**追加 1 条随机洗炼属性**（`ysAttrN`，上限 5 条；客户端 `11003` 文案）。
   */
  private onAscend(ctx: GameContext, first: boolean): void {
    const cmd = first ? NProto.R20070 : NProto.R20071;
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, cmd, '武将不存在', heroId, pos);
    if (player.lev < HYS_SGC) return this.fail(ctx, cmd, `${HYS_SGC} 级开启玉石升阶`, heroId, pos);
    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.fail(ctx, cmd, '该位置没有玉石', heroId, pos);

    const row = data.record<ItemRow>('item_data', 'get_data', Number(entry.base_id)) ?? {};
    const type = Number(row.type ?? 0);
    const color = Number(row.color ?? 0);
    const rank = getExattr(entry.exattr, EquipAttrType.ysRankNum);
    /** 四象玉石（type5~8）没有升阶/提炼/洗炼页签（`gYsTypeCfg != 1`） */
    if (jadeTypeOf(data, type) !== 1) return this.fail(ctx, cmd, '该玉石不能升阶', heroId, pos);

    if (first) {
      if (color !== 5) return this.fail(ctx, cmd, '该玉石不能进行首次升阶', heroId, pos);
      if (rank !== 0) return this.fail(ctx, cmd, '该玉石已经升过阶', heroId, pos);
      const cfg = data.record<{ id2?: number; loss?: unknown }>('hero_jade_data', '7', Number(entry.base_id));
      if (!cfg || !cfg.id2) return this.fail(ctx, cmd, '升阶配置缺失', heroId, pos);
      if (!this.consumeAscendMaterial(player, data, type, '7', Number(entry.base_id))) {
        return this.fail(ctx, cmd, '升阶材料不足（需同款至尊玉石 1 颗）', heroId, pos);
      }
      entry.base_id = Number(cfg.id2);
      setExattr(asExattr(entry), EquipAttrType.ysRankNum, 1);
    } else {
      if (rank < 1) return this.fail(ctx, cmd, '该玉石需要先完成首次升阶', heroId, pos);
      if (rank >= 5) return this.fail(ctx, cmd, '该玉石已升到最高阶', heroId, pos);
      const cfg = data.record<{ loss?: unknown }>('hero_jade_data', '8', type * 100 + rank);
      const loss = cfg?.loss;
      if (!loss || (typeof loss === 'string' && loss === '')) return this.fail(ctx, cmd, '该玉石已升到最高阶', heroId, pos);
      if (!this.consumeAscendMaterial(player, data, type, '8', type * 100 + rank)) {
        return this.fail(ctx, cmd, '升阶材料不足（需同类型至尊玉石 1 颗）', heroId, pos);
      }
      setExattr(asExattr(entry), EquipAttrType.ysRankNum, rank + 1);
    }

    /** 升 1 阶 = 多 1 条随机洗炼属性（上限 5 条） */
    const rolled = rollNewAttr(data, entry, type, getExattr(entry.exattr, EquipAttrType.ysTlLev));
    this.commit(
      player,
      ctx,
      `玉石升阶 hero=${heroId} pos=${pos} ${first ? '色5→6' : `阶${rank}→${rank + 1}`} 新属性池id=${rolled ?? '-'}`
    );
    ctx.session.send(cmd, { res: 1, msg: '', hero_id: heroId, pos });
  }

  /* ------------------------- 提炼（20072） ------------------------- */

  /**
   * `S20072 {hero_id,pos,item_list[{item_id,num}]}` → `R20072 {res,msg,lev,exp}`
   *
   * 材料 = **提炼石** `4001001~004`（`group=26, type=9`）的背包实例，
   * 每颗经验 `"14"[base_id].exp` = 10/40/100/250；
   * 逐级消耗 `"10"[tlLev].exp`，上限 `"11"[ysRankNum].extract_lev`（阶 0 → 不能提炼）。
   */
  private onExtract(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.expFail(ctx, NProto.R20072, '武将不存在');
    if (player.lev < HYS_SGC) return this.expFail(ctx, NProto.R20072, `${HYS_SGC} 级开启玉石提炼`);
    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.expFail(ctx, NProto.R20072, '该位置没有玉石');

    const rank = getExattr(entry.exattr, EquipAttrType.ysRankNum);
    const maxTl = data.record<{ extract_lev?: number }>('hero_jade_data', '11', rank);
    const tlMax = Math.trunc(Number(maxTl?.extract_lev ?? 0));
    if (rank < 1 || tlMax <= 0) return this.expFail(ctx, NProto.R20072, '该玉石还不能提炼（需先升阶）');

    let tlLev = getExattr(entry.exattr, EquipAttrType.ysTlLev);
    let tlExp = getExattr(entry.exattr, EquipAttrType.ysTlExp);

    const list = Array.isArray(ctx.data.item_list) ? (ctx.data.item_list as { item_id?: unknown; num?: unknown }[]) : [];
    if (list.length === 0) return this.expFail(ctx, NProto.R20072, '请选择提炼材料');
    let fuel = 0;
    const consumed: { id: number; num: number }[] = [];
    for (const one of list) {
      const instanceId = toNum(one.item_id);
      const want = Math.max(1, toNum(one.num) || 1);
      const mat = findItemById(player, instanceId);
      if (!mat) continue;
      const mrow = data.record<ItemRow>('item_data', 'get_data', Number(mat.base_id)) ?? {};
      if (Number(mrow.group ?? 0) !== 26 || Number(mrow.type ?? 0) !== 9) continue;
      const per = Math.max(
        0,
        Math.trunc(Number(data.record<{ exp?: number }>('hero_jade_data', '14', Number(mat.base_id))?.exp ?? 0))
      );
      const num = Math.min(want, Number(mat.num) || 1);
      fuel += per * num;
      consumed.push({ id: instanceId, num });
    }
    if (consumed.length === 0) return this.expFail(ctx, NProto.R20072, '请选择提炼材料');
    if (fuel <= 0) return this.expFail(ctx, NProto.R20072, '该材料不能用于提炼');
    if (tlLev >= tlMax) return this.expFail(ctx, NProto.R20072, '该玉石提炼等级已到达上限');

    tlExp += fuel;
    while (tlLev < tlMax) {
      const need = Math.trunc(
        Number(data.record<{ exp?: number }>('hero_jade_data', '10', tlLev)?.exp ?? 0)
      );
      /** 50 级的 999999999999 是哨兵（到顶） */
      if (need <= 0 || need >= 999999999) break;
      if (need > tlExp) break;
      tlExp -= need;
      tlLev += 1;
    }
    if (tlLev >= tlMax) tlExp = 0;

    for (const c of consumed) removeItemById(player, c.id, c.num);
    setExattr(asExattr(entry), EquipAttrType.ysTlLev, tlLev);
    setExattr(asExattr(entry), EquipAttrType.ysTlExp, tlExp);
    this.commit(player, ctx, `玉石提炼 hero=${heroId} pos=${pos} 材料经验=${fuel} 提炼=${tlLev} 经验=${tlExp}`);
    ctx.session.send(NProto.R20072, { res: 1, msg: '', lev: tlLev, exp: tlExp });
  }

  /* ------------------------- 洗炼（20073）/ 替换（20074） ------------------------- */

  /**
   * `S20073 {hero_id,pos}` → 洗炼：扣元宝（`"12"[ysRankNum].loss`，200~400），
   * 为**每条已有的** `ysAttrN(20..24)` 重新随机一个属性池 id，写进候选 `ysAttrN_t(25..29)`。
   *
   * 池子按玉石类型切半（客户端 `11001/11002` 文案）：
   *   type 2/3（攻击/增伤）→ 池 id 1..5；type 1/4（生命/减伤）→ 池 id 6..10。
   * 权重配置里没有（`activity_jade_draw_data#3` 的 weight 是玉石抽取活动，不是洗炼）
   * ⇒ 这里**等概率**（❓推测，已在 spec §10.2 标注）。
   */
  private onRecast(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, NProto.R20073, '武将不存在', heroId, pos);
    if (player.lev < HYS_SGC) return this.fail(ctx, NProto.R20073, `${HYS_SGC} 级开启玉石洗炼`, heroId, pos);
    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.fail(ctx, NProto.R20073, '该位置没有玉石', heroId, pos);

    const row = data.record<ItemRow>('item_data', 'get_data', Number(entry.base_id)) ?? {};
    const type = Number(row.type ?? 0);
    const color = Number(row.color ?? 0);
    const rank = getExattr(entry.exattr, EquipAttrType.ysRankNum);
    if (color < 6) return this.fail(ctx, NProto.R20073, '该玉石还不能洗炼（需先升阶）', heroId, pos);

    const cost = data.record<{ loss?: unknown }>('hero_jade_data', '12', rank)?.loss;
    if (cost && typeof cost === 'object' && Object.keys(cost as object).length > 0) {
      if (!costByDesc(player, cost)) return this.fail(ctx, NProto.R20073, '元宝不足', heroId, pos);
    }

    const tlLev = getExattr(entry.exattr, EquipAttrType.ysTlLev);
    const pool = poolIdsFor(type);
    const ex = asExattr(entry);
    let rolled = 0;
    for (let i = 0; i < 5; i++) {
      const cur = ex.find((e) => Number(e.type) === EquipAttrType.ysAttr1 + i);
      if (!cur) continue;
      const pick = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : 0;
      setExattr(ex, EquipAttrType.ysAttr1_t + i, pick);
      rolled += 1;
    }
    if (rolled === 0) return this.fail(ctx, NProto.R20073, '没有可洗炼的属性', heroId, pos);

    this.commit(player, ctx, `玉石洗炼 hero=${heroId} pos=${pos} 候选条数=${rolled} 提炼=${tlLev}`);
    ctx.session.send(NProto.R20073, { res: 1, msg: '', hero_id: heroId, pos });
  }

  /** `S20074` 替换：把候选 `ysAttrN_t(25..29)` 覆盖到生效 `ysAttrN(20..24)`（按下标配对） */
  private onRecastApply(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, NProto.R20074, '武将不存在', heroId, pos);
    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.fail(ctx, NProto.R20074, '该位置没有玉石', heroId, pos);

    const ex = asExattr(entry);
    let applied = 0;
    for (let i = 0; i < 5; i++) {
      const cand = ex.find((e) => Number(e.type) === EquipAttrType.ysAttr1_t + i);
      if (!cand) continue;
      setExattr(ex, EquipAttrType.ysAttr1 + i, Number(cand.value) || 0);
      applied += 1;
    }
    if (applied === 0) return this.fail(ctx, NProto.R20074, '没有可替换的属性', heroId, pos);
    this.commit(player, ctx, `玉石替换 hero=${heroId} pos=${pos} 覆盖条数=${applied}`);
    ctx.session.send(NProto.R20074, { res: 1, msg: '', hero_id: heroId, pos });
  }

  /* ------------------------- 内部工具 ------------------------- */

  /**
   * 消耗 1 颗"同款/同类型的至尊玉"，并把被吃那颗的强化经验**折算成粉尘返还**。
   *
   * ⚠️ 协议里材料只有 `base_id`（`#7/#8` 的 loss 描述符），所以这里从背包里挑
   *   **星级最低**的那颗来消耗（最不心疼），并按它的 `back_exp + ysExp` 折算。
   *   ❓官方实现按哪一颗、折算比例如何，配置和客户端都查不到（spec §10.3）。
   */
  private consumeAscendMaterial(player: Player, data: GameData, type: number, sheet: string, key: number): boolean {
    const cfg = data.record<{ loss?: unknown; id2?: number }>('hero_jade_data', sheet, key);
    const desc = parseLossList(cfg?.loss);
    if (desc.length === 0) return false;
    const need = desc[0];
    const bag = getBag(player);
    const candidates = bag.items
      .filter((i) => Number(i.base_id) === Number(need.base_id))
      .sort((a, b) => getExattr(a.exattr, EquipAttrType.ysLev) - getExattr(b.exattr, EquipAttrType.ysLev));
    const mat = candidates[0];
    if (!mat) return false;
    if (Number(mat.num) < need.num) return false;

    /** 折算返还粉尘（每 10 点强化经验 = 1 颗粉尘，`hero_jade_exp` 里每颗粉尘就是 10 点） */
    const mStar = getExattr(mat.exattr, EquipAttrType.ysLev);
    const mExp = getExattr(mat.exattr, EquipAttrType.ysExp);
    const mrow = data.record<ItemRow>('item_data', 'get_data', Number(mat.base_id)) ?? {};
    const mJadeType = jadeTypeOf(data, Number(mrow.type ?? 0));
    const back = Math.trunc(
      Number(
        data.record<{ back_exp?: number }>(
          'hero_jade_data',
          'hero_jade_lev',
          mJadeType * 1000 + Number(mrow.color ?? 0) * 100 + mStar
        )?.back_exp ?? 0
      )
    );
    const refundExp = back + mExp;
    removeItemById(player, Number(mat.id), need.num);
    if (refundExp > 0) {
      const dustId = dustIdOf(data, type);
      const dustNum = Math.floor(refundExp / 10);
      if (dustId > 0 && dustNum > 0) addItem(player, dustId, dustNum, 1);
    }
    return true;
  }

  /** 统一提交：落盘 + 推 R20000（客户端 20xxx 回包只看 res，数据全靠推送） */
  private commit(player: Player, ctx: GameContext, logLine: string): void {
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    ctx.world.log.info(`rid=${player.rid} ${logLine}`);
  }

  private fail(ctx: GameContext, cmd: number, msg: string, heroId = 0, pos = 0): void {
    ctx.session.send(cmd, { res: 0, msg, hero_id: heroId, pos });
  }

  /** 强化/提炼的失败回包是 `{res,msg,lev,exp}`（没有 hero_id/pos 字段） */
  private expFail(ctx: GameContext, cmd: number, msg: string): void {
    ctx.session.send(cmd, { res: 0, msg, lev: 0, exp: 0 });
  }
}

/** R20053 cultivation fields are a display projection; never normalize the owned item. */
function candidateExattr(raw: Exattr[]): Exattr[] {
  const out: Exattr[] = [];
  for (const attr of raw) {
    if (!attr || !Number.isSafeInteger(attr.type) || attr.type <= 0 || attr.type > 0x7fff) continue;
    const target = attr.target ?? 0, value = attr.value ?? 0;
    const signed = (n: number) => Number.isSafeInteger(n) && n >= -2147483648 && n <= 2147483647;
    if (!signed(target) || !signed(value)) continue;
    out.push({ type: attr.type, target, value, desc: String(attr.desc ?? '') });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 配置换算（导出给离线测试与 fc 用）                                     */
/* ------------------------------------------------------------------ */

/** `hero_jade_type[type].jade_type`：1~4 → 1（属性玉石），5~8 → 2（四象玉石） */
export function jadeTypeOf(data: GameData, type: number): number {
  return Math.trunc(Number(data.record<{ jade_type?: number }>('hero_jade_data', 'hero_jade_type', type)?.jade_type ?? 0));
}

/**
 * 星级上限：`hero_jade_limit` 里 `{type,color}` 相同的行的**最大 `stren_lev`**。
 *
 * ⚠️ 这张表的主键是 `type*1000 + color*100 + stren_lev`（例如 `1102` = type1/color1/上限2），
 *   所以**不能**直接用 `type*1000+color*100` 去查（会永远查不到 → 上限 0 → 强化永远"已满级"）。
 */
export function maxStarOf(data: GameData, type: number, color: number): number {
  let best = 0;
  for (const row of data.records<{ type?: number; color?: number; stren_lev?: number }>(
    'hero_jade_data',
    'hero_jade_limit'
  )) {
    if (Number(row.type) !== Number(type) || Number(row.color) !== Number(color)) continue;
    best = Math.max(best, Math.trunc(Number(row.stren_lev ?? 0)));
  }
  return best;
}

/** 从 star 升到 star+1 需要的经验（`999999` = 满星哨兵 ⇒ 返回 0） */
export function stepExp(data: GameData, jadeType: number, color: number, star: number): number {
  const need = Math.trunc(
    Number(data.record<{ exp?: number }>('hero_jade_data', 'hero_jade_lev', jadeType * 1000 + color * 100 + star)?.exp ?? 0)
  );
  return need >= 999999 ? 0 : need;
}

/** 洗炼属性池：type 2/3 → id 1..5；type 1/4 → id 6..10；四象(5~8) → 空 */
export function poolIdsFor(type: number): number[] {
  if (type === 2 || type === 3) return [1, 2, 3, 4, 5];
  if (type === 1 || type === 4) return [6, 7, 8, 9, 10];
  return [];
}

/** 洗炼属性池 → 真实属性：`"13"[100000 + 100*tlLev + poolId].attr` */
export function jadePoolAttr(data: GameData, tlLev: number, poolId: number): Record<string, number> | undefined {
  if (poolId <= 0) return undefined;
  return data.record<{ attr?: Record<string, number> }>(
    'hero_jade_data',
    '13',
    100000 + 100 * Math.max(0, Math.trunc(tlLev)) + poolId
  )?.attr;
}

/** 给玉石**追加**一条随机洗炼属性（升 1 阶加 1 条，上限 5 条），返回池 id */
export function rollNewAttr(data: GameData, entry: { exattr?: unknown }, type: number, tlLev: number): number | null {
  const ex = asExattr(entry);
  let used = 0;
  for (let i = 0; i < 5; i++) {
    if (ex.some((e) => Number(e.type) === EquipAttrType.ysAttr1 + i)) used += 1;
  }
  if (used >= 5) return null;
  const pool = poolIdsFor(type);
  if (pool.length === 0) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  setExattr(ex, EquipAttrType.ysAttr1 + used, pick);
  /** 提炼等级只影响数值，不在这里体现；保留参数便于将来加"按 tlLev 过滤池"的规则 */
  void tlLev;
  void data;
  return pick;
}

/** 玉石强化等级/经验一起写（`exattr` 7/8） */
export function applyJadeLevel(entry: { exattr?: unknown; lev?: number }, star: number, exp: number): void {
  const ex = asExattr(entry);
  setExattr(ex, EquipAttrType.ysLev, star);
  setExattr(ex, EquipAttrType.ysExp, exp);
  /** ★ 顶层 `lev` 是历史遗留（`jadeAttrOf` 老代码读它）—— 一并写，避免两处口径不一致 */
  entry.lev = star;
}

/** 该类型玉石对应的粉尘 base_id（`hero_jade_exp` 的 8 行，type 1..8） */
export function dustIdOf(data: GameData, type: number): number {
  for (const row of data.records<{ exp_id?: number; type?: number }>('hero_jade_data', 'hero_jade_exp')) {
    if (Number(row.type) === Number(type)) return Number(row.exp_id ?? 0);
  }
  return 0;
}

/** `{0:{type:'loss',base_id,num}, …}` → 数组（升阶材料用） */
function parseLossList(raw: unknown): { base_id: number; num: number }[] {
  if (!raw || typeof raw !== 'object' || typeof raw === 'string') return [];
  const out: { base_id: number; num: number }[] = [];
  for (const v of Object.values(raw as Record<string, unknown>)) {
    const d = v as { type?: string; base_id?: number; num?: number };
    if (d && d.type === 'loss' && Number(d.base_id) > 0) {
      out.push({ base_id: Number(d.base_id), num: Math.max(1, Math.trunc(Number(d.num) || 1)) });
    }
  }
  return out;
}

/** `entry.exattr` 的安全视图（保证是数组） */
function asExattr(entry: { exattr?: unknown }): Exattr[] {
  if (!Array.isArray(entry.exattr)) entry.exattr = [];
  return entry.exattr as Exattr[];
}

/** 交换/替换列表里显示的"在谁身上"（客户端只拿来渲染文本） */
function heroName(data: GameData, player: Player, heroId: number): string {
  const hero = getHeroes(player).heroes.find((h) => Number(h.id) === Number(heroId));
  if (!hero) return '';
  const base = data.record<{ name?: string }>('hero_data', 'heroBase', Number(hero.base_id));
  return String(base?.name ?? '') || `武将${hero.base_id}`;
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** 供其它模块判断"这件道具是不是玉石" */
export function isJadeItem(data: GameData, baseId: number): boolean {
  return EQUIP_KIND_CFG.jade.groups.includes(Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.group ?? 0));
}

export type { HeroEntity, ItemStack };
