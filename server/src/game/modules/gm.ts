/**
 * GM 控制台（10100 指令查询 / 10110 执行指令）。
 *
 * 客户端自带 GM 面板（gm.min js + 配置表 gm_data.json），面板把命令字符串原样发上来:
 *   S10110 { cmd: "设等级 10" }  ->  R10110 { msg: "..." }
 * 本模块按 gm_data.json 里的中文指令实现服务端可执行的那部分，其余统一回未实现提示。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { addItem, getBag } from '../services/item.ts';
import { notifyBagChange } from '../services/item.ts';
/** ★ 装备型道具（玉石/命格）要建**独立实例**并带 `exattr`，不能用会合并堆叠的 `addItem` */
import { addEquipItem, EquipAttrType, setExattr, type Exattr } from '../services/item.ts';
import { addRes, getByLabel, getRes, ResType } from '../services/wallet.ts';
/** ★ 伪道具（group 17）判定 + 统一发放：`获得物品` / `发材料` 都靠它把资源送进钱包 */
import { grantByDesc } from '../services/rewards.ts';
import { resourceLabelOfItem } from '../services/attrs.ts';
import type { Player } from '../player.ts';
import { getArtifactSave, artifactAttrOf } from './artifact.ts';
/** ★ 引导存档（`跳过引导` / `复位引导` 用） */
import { getGuideSave } from './guide.ts';
import { getTacticsSave } from './tactics.ts';
import { getRechargeSave } from './recharge.ts';
import { forceVipLevel, grantPrivilege, setVipLevel, syncAchLev, vipLevel, RechargeModule } from './recharge.ts';
import { pushRoleData, computeFightCapacity } from './role.ts';
import { getHeroes } from './hero.ts';
/** ★ `发武将` 要走真正的 `addHero`（会校验 `max_num` 上限并推 R20000） */
import { addHero } from './hero.ts';
/** ★ 军团副本/BOSS 的次数存在军团记录里（跨玩家共享），重置要用到这两个 */
import { findGuild, persistGuild } from './guild.ts';
/** ★ 挂机快速作战次数 */
import { getHangup } from './hangup.ts';
/** ★ 重置领取状态用 */
import { getDailyTaskSave } from './dailyTask.ts';
import { getAchieveSave } from './achieve.ts';
/** ★ 战马 `发战马` 要写 `exattr`（等级/星级/阶） */
import { grantHorse } from './horse.ts';
/** ★ 系统状态自动同步（GM 改了数据也要推给客户端） */
import { markSystemDirty } from '../services/systemSync.ts';
import { getArenaSave } from './arena.ts';
import { getDungeonSaveForReset, getDungeonSave } from './dungeon.ts';
/** ★ MIGRATE-1.3：新手保护 / 敌人数值查看（融合后的敌人生成入口） */
import { generateEnemyUnits, shouldApplyNewbieProtection, newbieProtectionOf } from '../services/battle.ts';
/** ★ 战令进阶（霸业之证）—— 攻城略地模块（MIGRATE-3.2） */
import { SiegeModule } from './siege.ts';

import {gmAllowed} from '../services/accessPolicy.ts';

export class GmModule implements GameModule {
  readonly name = 'gm';
  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S10100, (ctx) => this.onSearch(ctx));
    reg.on(NProto.S10110, (ctx) => this.onCommand(ctx));
    reg.on(NProto.S10101, (ctx) => this.onCommand(ctx));
  }

  /** 10100: 返回可用指令列表（客户端 GM 面板搜索用） */
  private onSearch(ctx: GameContext): void {
    if (!gmAllowed(ctx.session, ctx.world.deps.config)) {ctx.reply(NProto.R10100, {cmds: []}); return;}
    const data = ctx.world.deps.data;
    const table = data.has('gm_data') ? data.table<Record<string, Record<string, Record<string, unknown>>>>('gm_data') : null;
    const cmds: Record<string, unknown>[] = [];
    if (table) {
      for (const bucket of Object.values(table)) {
        for (const row of Object.values(bucket)) {
          cmds.push({
            type: String(row.type ?? ''),
            cmd: String(row.command ?? ''),
            desc: String(row.btnStr ?? ''),
            example: String(row.command ?? '').replace('{param}', '1'),
          });
        }
      }
    }
    ctx.reply(NProto.R10100, { cmds });
  }

  /** 10110: 执行一条 GM 指令 */
  private onCommand(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    const raw = String(ctx.data.cmd ?? '').trim();
    if (!gmAllowed(session, ctx.world.deps.config)) {
      ctx.reply(NProto.R10110, {msg: '未获GM权限'});
      ctx.reply(NProto.R10101, {result: '未获GM权限'});
      return;
    }
    ctx.world.log.info(`GM 指令来自 ${player ? player.name : session.remote}: ${raw}`);

    if (!player) {
      ctx.reply(NProto.R10110, { msg: '尚未进入游戏' });
      return;
    }

    let msg: string;
    try {
      msg = this.execute(ctx, player, raw);
    } catch (e) {
      msg = `执行异常: ${(e as Error).message}`;
    }
    if (player) {
      ctx.world.deps.repo.logAction(player.rid, session.account?.id ?? 0, 'gm', raw);
      player.saveAll();
    }
    ctx.reply(NProto.R10110, { msg });
    ctx.reply(NProto.R10101, { result: msg });
  }

  /* ------------------------- 指令实现 ------------------------- */

  private execute(ctx: GameContext, player: Player, raw: string): string {
    const [name, ...rest] = splitCommand(raw);
    const args = rest.join(' ').trim();
    const nums = rest.map((x) => Number(x)).filter((n) => Number.isFinite(n));
    const n0 = nums[0] ?? 0;
    const n1 = nums[1] ?? 1;

    switch (name) {
      /**
       * ★★ **设星级**（`设星级 {武将id} {星级}`）—— 2026-10-04 新增，配合升星上限修复做验收。
       * 星级上限由 `heroBase.max_star` 决定（1~15），这里**按上限夹紧**并回显，方便复现"卡上限"。
       */
      /**
     * ★★ **设命格**（`设命格 {武将id} {位置1-6} {天命等级0-100} [命格base_id]`）—— 2026-10-04 新增。
     *
     * 命格属性来源：`hero_seal_destiny_data#3[id = color*10000 + lev]`（天命，品质5满级**生命+660000**）
     * 与 `hero_seal_data#2`（命格等级）；color 由命格 base_id 在 `hero_seal_data#6` 里查。
     * 默认 `60010105` = 品质 5。
     */
    /**
     * ★★ **设符文**（`设符文 {武将id} {runeId} [符石base_id ...]`）—— 2026-10-04 新增。
     *
     * 符文战力是配置**直给的固定战力**：`hero_rune_data#2[runeId].fight`（例 120000）
     * + 每颗符石 `#5[base_id].power`（例 15000）⇒ 走 `services/fighting.ts: runeFcBonusOf`。
     */
    /**
     * ★★ **设玉石**（`设玉石 {武将id} {item_id} {等级0-10} [位置1-8]`）—— 2026-10-04 新增。
     *
     * 玉石属性来自 `hero_jade_data#hero_jade_data[item_id*100 + 等级]`：
     * `fc` 是配置直给战力（例 4000101 lev0 → 20000），`attr{53}` 是万分比攻击（400 = +4%）。
     */
    /**
     * ★★ **设兵法**（`设兵法 {武将id} {tactics_id} [位置1-3]`）—— 2026-10-04 新增。
     *
     * 兵法战力来自 `tactics_data#tactics_data[tactics_id].power`（例 60000），
     * 图鉴（`tactics_book`）另有 `attr` + `power`，条件是「已领取图鉴 && 武将穿着该图鉴的战法」。
     * 配合 `领兵法图鉴 {handbook_id}` 使用。
     */
    case '设兵法': {
      const hid = Math.trunc(nums[0] ?? 0);
      if (!hid) return '用法: 设兵法 {武将id} {tactics_id} [位置1-3]';
      const tid = Math.trunc(nums[1] ?? 0);
      const pos = Math.max(1, Math.min(3, Math.trunc(nums[2] ?? 1)));
      const hs = getHeroes(player);
      const hero = hs.heroes.find((h) => Number(h.id) === hid);
      if (!hero) return `没找到武将 id=${hid}`;
      const ts = getTacticsSave(player);
      const key = String(hid);
      ts.wear[key] = ts.wear[key] ?? {};
      ts.wear[key][String(pos)] = tid;
      markSystemDirty(player, 'tactics');
      pushRoleData(ctx.session);
      return `武将 id=${hid} 位置 ${pos} 兵法 tactics_id=${tid}`;
    }

    /** **领兵法图鉴**（`领兵法图鉴 {handbook_id}`）：写入 `bookTaken`，之后穿着对应战法就有图鉴加成 */
    case '领兵法图鉴': {
      const hbId = Math.trunc(nums[0] ?? 0);
      if (!hbId) return '用法: 领兵法图鉴 {handbook_id}';
      const ts2 = getTacticsSave(player);
      ts2.bookTaken[String(hbId)] = 1;
      markSystemDirty(player, 'tactics');
      return `已领取兵法图鉴 ${hbId}`;
    }

    case '设玉石': {
      const hid = Math.trunc(nums[0] ?? 0);
      if (!hid) return '用法: 设玉石 {武将id} {item_id} {星级0-10} [位置1-8]';
      const itemId = Math.trunc(nums[1] ?? 0);
      const lev = Math.max(0, Math.min(10, Math.trunc(nums[2] ?? 0)));
      const pos = Math.max(1, Math.min(8, Math.trunc(nums[3] ?? itemId % 10)));
      const hs = getHeroes(player);
      const hero = hs.heroes.find((h) => Number(h.id) === hid);
      if (!hero) return `没找到武将 id=${hid}`;
      /**
       * ★ 星级必须写进 `exattr[ysLev=7]`（而不是顶层 `lev`）——客户端读的是 exattr
       *   （`bagCtrl.getExattrVByK(item.exattr, ComIt.IEquipAttrType.ysLev)`），
       *   写 `lev` 只有服务端老代码认，面板会一直显示 0 星。
       */
      const ex: Exattr[] = [];
      setExattr(ex, EquipAttrType.ysLev, lev);
      setExattr(ex, EquipAttrType.ysExp, 0);
      hero.jade_list = (hero.jade_list ?? []).filter((e) => Number(e.pos) !== pos);
      hero.jade_list.push({ id: pos * 1000 + 7, base_id: itemId, pos, lev, exattr: ex });
      markSystemDirty(player, 'hero');
      pushRoleData(ctx.session);
      return `武将 id=${hid} 位置 ${pos} 玉石 item=${itemId} 星级=${lev}`;
    }

    /**
     * ★★ **发玉石**（`发玉石 {item_id} {星级0-10} [数量] [阶0-5]`）—— 2026-10-05 新增。
     *
     * 往**背包**里放带 `exattr` 的独立实例（供"穿戴/强化/升阶/提炼/洗炼"全链路验收）。
     * 数量 >1 时会发多颗（每颗单独一个实例 id）。
     */
    case '发玉石': {
      const itemId = Math.trunc(nums[0] ?? 0);
      if (!itemId) return '用法: 发玉石 {item_id} {星级0-10} [数量] [阶0-5]';
      const star = Math.max(0, Math.min(10, Math.trunc(nums[1] ?? 0)));
      const num = Math.max(1, Math.min(99, Math.trunc(nums[2] ?? 1)));
      const rank = Math.max(0, Math.min(5, Math.trunc(nums[3] ?? 0)));
      const ids: number[] = [];
      for (let i = 0; i < num; i++) {
        const ex: Exattr[] = [];
        setExattr(ex, EquipAttrType.ysLev, star);
        setExattr(ex, EquipAttrType.ysExp, 0);
        setExattr(ex, EquipAttrType.ysRankNum, rank);
        setExattr(ex, EquipAttrType.ysTlLev, 0);
        setExattr(ex, EquipAttrType.ysTlExp, 0);
        const it = addEquipItem(player, itemId, ex, star);
        ids.push(Number(it.id));
      }
      return `背包已发玉石 ${itemId} ×${num}（星级 ${star} 阶 ${rank}）实例 id=[${ids.join(',')}]`;
    }

    /** **发命格**（`发命格 {item_id} [强化等级] [精炼等级]`）：7 位道具 id，如 6001010=功曹印(type1) */
    case '发命格': {
      const itemId = Math.trunc(nums[0] ?? 0);
      if (!itemId) return '用法: 发命格 {item_id} [强化等级0-50] [精炼等级0-30]';
      const stren = Math.max(0, Math.trunc(nums[1] ?? 0));
      const refine = Math.max(0, Math.trunc(nums[2] ?? 0));
      const ex: Exattr[] = [];
      setExattr(ex, EquipAttrType.sealStren, stren);
      setExattr(ex, EquipAttrType.sealRefine, refine);
      const it = addEquipItem(player, itemId, ex, 0);
      return `背包已发命格 ${itemId}（强化 ${stren} / 精炼 ${refine}）实例 id=${it.id}`;
    }

    /** **发锦囊**（`发锦囊 {base_id} [数量]`）：如 9030010=乐进锦囊(紫)、9060010=特殊锦囊 */
    case '发锦囊': {
      const baseId = Math.trunc(nums[0] ?? 0);
      if (!baseId) return '用法: 发锦囊 {base_id} [数量]';
      const num = Math.max(1, Math.min(99, Math.trunc(nums[1] ?? 1)));
      addItem(player, baseId, num, 1);
      return `背包已发锦囊 ${baseId} ×${num}`;
    }

    /**
     * ★★ **发战马**（`发战马 {base_id} [等级0-100] [星级0-3] [阶0-9]`）—— 2026-10-05 新增。
     *
     * 战马的等级/星级/阶都存在**背包实例的 `exattr`** 上（`hrsLv=9 / hrsStar=10 / hrsStg=14`），
     * 用普通 `获得物品` 发出来的马是 0 级 0 星 —— 验收属性/战力时要用这条。
     * 例：`发战马 7000201 50 2 0`。
     */
    case '发战马': {
      const baseId = Math.trunc(nums[0] ?? 0);
      if (!baseId) return '用法: 发战马 {base_id} [等级0-100] [星级0-3] [阶0-9]';
      const lev = Math.max(0, Math.min(100, Math.trunc(nums[1] ?? 0)));
      const star = Math.max(0, Math.min(3, Math.trunc(nums[2] ?? 0)));
      const stage = Math.max(0, Math.min(9, Math.trunc(nums[3] ?? 0)));
      const got = grantHorse(player, baseId, lev, star, stage);
      return `背包已发战马 ${baseId}（等级${lev} 星级${star} 阶${stage}）实例 id=${got.id}`;
    }

    /**
     * **发材料**（`发材料 {base_id} {数量}`）：粉尘 4000901-8 / 提炼石 4001001-4 / 器魂 20 /
     * 夜明珠 1000230 / **马魂 74 / 战马青草 75**。
     * ★ 伪道具（group 17，如 74/75）自动进**钱包**（否则背包里看不见、消耗时又扣不到）。
     */
    case '发材料': {
      const baseId = Math.trunc(nums[0] ?? 0);
      const num = Math.max(1, Math.min(99999999, Math.trunc(nums[1] ?? 1)));
      if (!baseId) return '用法: 发材料 {base_id} {数量}';
      const resLabel = resourceLabelOfItem(baseId);
      if (resLabel) {
        grantByDesc(player, { 0: { type: 'gain', label: 'item', base_id: baseId, num } });
        return `已发资源 ${resLabel}（伪道具 ${baseId}）×${num}，当前 ${getByLabel(player, resLabel)}`;
      }
      addItem(player, baseId, num, 1);
      return `背包已发材料 ${baseId} ×${num}`;
    }

    /**
     * ★★ **设锦囊**（`设锦囊 {武将id} {base_id} [位置1-12]`）—— 2026-10-04 新增。
     * 战力来自 `hero_jinnang_data#infoBase[base_id].fc`（例 9030010 → 7200）。
     */
    case '设锦囊': {
      const hid2 = Math.trunc(nums[0] ?? 0);
      if (!hid2) return '用法: 设锦囊 {武将id} {base_id} [位置1-12]';
      const jb = Math.trunc(nums[1] ?? 0);
      const jpos = Math.max(1, Math.min(12, Math.trunc(nums[2] ?? 1)));
      const hs2 = getHeroes(player);
      const hero2 = hs2.heroes.find((h) => Number(h.id) === hid2);
      if (!hero2) return `没找到武将 id=${hid2}`;
      hero2.jinnang_list = (hero2.jinnang_list ?? []).filter((e) => Number(e.pos) !== jpos);
      hero2.jinnang_list.push({ id: jpos * 1000 + 8, base_id: jb, pos: jpos, exattr: [] });
      markSystemDirty(player, 'hero');
      pushRoleData(ctx.session);
      return `武将 id=${hid2} 位置 ${jpos} 锦囊 base_id=${jb}`;
    }

    case '设符文': {
      const hid = Math.trunc(nums[0] ?? 0);
      if (!hid) return '用法: 设符文 {武将id} {runeId} [符石base_id ...]';
      const runeId = Math.trunc(nums[1] ?? 0);
      const soulBids = nums.slice(2).map((n) => Math.trunc(n)).filter((n) => n > 0);
      const hs = getHeroes(player);
      const hero = hs.heroes.find((h) => Number(h.id) === hid);
      if (!hero) return `没找到武将 id=${hid}`;
      hero.rune_id = runeId;
      hero.soul_list = soulBids.map((bid, i) => ({ pos: i + 1, soul_base_id: bid }));
      markSystemDirty(player, 'hero');
      pushRoleData(ctx.session);
      return `武将 id=${hid} 符文=${runeId} 符石=[${soulBids.join(',')}]`;
    }

    /**
     * ★★ **设命格**（`设命格 {武将id} {位置1-2} {等级0-50} [命格base_id]`）
     *
     * ⚠️ 2026-10-05 **修正两个口径错误**（原来这条命令造的数据客户端根本认不出）：
     *   1. `seal_list[].base_id` 必须是**7 位道具 id**（`item_data` group 22：
     *      `6001010`=功曹印(type1/pos1)、`6001020`=刀兵鼓(type2/pos2) …）。
     *      原来默认写 `60010105` —— 那是 `hero_seal_data#6` 的**记录键**
     *      （`seal_bid*10 + color`），`item_data` 里没这个道具 ⇒ 面板空白、图标丢失。
     *   2. 等级要写进 **`exattr`**（`sealStren=3` 强化 / `sealRefine=4` 精炼）**和**
     *      `dragon_seal_list`（客户端在没有 exattr 时会用它补强化等级）。
     */
    case '设命格': {
      const hid = Math.trunc(nums[0] ?? 0);
      if (!hid) return '用法: 设命格 {武将id} {位置1-2} {等级0-50} [命格base_id]';
      const wantPos = Math.max(1, Math.min(2, Math.trunc(nums[1] ?? 1)));
      const lev = Math.max(0, Math.min(100, Math.trunc(nums[2] ?? 0)));
      const sealBid = Math.trunc(nums[3] ?? 0) || (wantPos === 1 ? 6001010 : 6001020);
      const hs = getHeroes(player);
      const hero = hs.heroes.find((h) => Number(h.id) === hid);
      if (!hero) return `没找到武将 id=${hid}`;
      /** 位置由**道具的 type** 决定（客户端 `getHeroEquipType(gp22, type)` → seal1/seal2） */
      const row = ctx.world.deps.data.record<{ type?: number; color?: number; name?: string }>(
        'item_data',
        'get_data',
        sealBid
      );
      const pos = Math.max(1, Math.min(2, Math.trunc(Number(row?.type ?? wantPos))));
      const ex: Exattr[] = [];
      setExattr(ex, EquipAttrType.sealStren, lev);
      setExattr(ex, EquipAttrType.sealRefine, 0);
      hero.dragon_seal_list = (hero.dragon_seal_list ?? []).filter((e) => Number(e.pos) !== pos);
      hero.dragon_seal_list.push({ pos, dragon_seal_lev: lev, dragon_destiny_lev: lev });
      hero.seal_list = (hero.seal_list ?? []).filter((e) => Number(e.pos) !== pos);
      hero.seal_list.push({ id: pos * 1000 + 1, base_id: sealBid, pos, exattr: ex });
      markSystemDirty(player, 'hero');
      pushRoleData(ctx.session);
      return `武将 id=${hid} 位置 ${pos} 命格=${sealBid}（${row?.name ?? '?'} 品质${row?.color ?? '?'}） 等级=${lev}`;
    }

    /**
     * ★★ **发武将**（`发武将 {base_id} [星级] [等级]`）—— 2026-10-05 新增。
     *
     * 为什么需要它：初始武将是**曹休（`101010`，`max_star = 1`）**，星级永远到不了 6，
     * 而**锦囊孔位要求"武将 6 星"**（`hero_jinnang_data#pos[1].need_star = 6`）
     * ⇒ 没有这条指令就**根本没法验收锦囊/高阶玉石**（测试和玩家自己试都是）。
     * 星级按该卡的 `max_star` 夹紧。
     */
    case '发武将': {
      const baseId = Math.trunc(nums[0] ?? 0);
      if (!baseId) return '用法: 发武将 {base_id} [星级] [等级]';
      const row = ctx.world.deps.data.record<{ name?: string; max_star?: number }>('hero_data', 'heroBase', baseId);
      if (!row) return `hero_data.heroBase 里没有 ${baseId}`;
      const cap = Math.max(1, Math.min(15, Number(row.max_star) || 15));
      const star = Math.max(1, Math.min(cap, Math.trunc(nums[1] ?? 1)));
      const lev = Math.max(1, Math.trunc(nums[2] ?? 1));
      const hero = addHero(player, baseId, lev, star);
      if (!hero) return '武将已满，请先分解（`武将献祭`）或扩位';
      pushRoleData(ctx.session);
      return `已发武将 ${row.name ?? baseId} id=${hero.id} 星级=${star}/${cap} 等级=${lev}`;
    }

    case '设星级': {
        const hid = Math.trunc(nums[0] ?? 0);
        const star = Math.max(1, Math.trunc(nums[1] ?? 1));
        if (!hid) return '用法: 设星级 {武将id} {星级}';
        const hs = getHeroes(player);
        const hero = hs.heroes.find((h) => Number(h.id) === hid);
        if (!hero) return `没找到武将 id=${hid}`;
        const baseRow = ctx.world.deps.data.record<{ max_star?: unknown; name?: unknown }>(
          'hero_data',
          'heroBase',
          Number(hero.base_id)
        );
        const cap = Math.max(1, Math.min(15, Number(baseRow?.max_star) || 15));
        hero.star = Math.min(star, cap);
        markSystemDirty(player, 'hero');
        return `武将 ${hid}(${baseRow?.name ?? hero.base_id}) 星级设为 ${hero.star}（该卡上限 ${cap}）`;
      }
      /**
       * ★★ **设神器等级**（`设神器 {神器id} {等级} [位置1..4]`）—— 2026-10-04 新增。
       * 神器属性（`god_animal_data#3` 每级 attr）之前**完全没进战力**，
       * 升级协议还没做 ⇒ 先用 GM 口验收：装上+给等级，看 `R12011.fc` 涨多少。
       */
      case '设神器': {
        const artifactId = Math.trunc(nums[0] ?? 0);
        const lev = Math.max(0, Math.trunc(nums[1] ?? 0));
        const pos = Math.max(1, Math.min(4, Math.trunc(nums[2] ?? 1)));
        if (!artifactId) return '用法: 设神器 {神器id} {等级} [位置1..4]';
        const as = getArtifactSave(player);
        as.owned[String(artifactId)] = Math.max(1, Number(as.owned[String(artifactId)] ?? 0));
        as.equips ??= {};
        as.equips[String(pos)] = { id: artifactId, help_id: 0, lev } as never;
        markSystemDirty(player, 'artifact');
        /** 武将列表（每将 fc）与 R12011（主城战力）也要推 —— 否则要刷新页面才看到战力变化 */
        markSystemDirty(player, 'hero');
        pushRoleData(ctx.session);
        const fc = computeFightCapacity(player, ctx.world.deps.data);
        return `神器 ${artifactId} 装上位置 ${pos}、等级 +${lev}，神器属性 ${JSON.stringify(artifactAttrOf(ctx.world.deps.data, player))}，当前总战力 ${fc}`;
      }
      case '设等级': {
        if (!n0) return '用法: 设等级 {等级}';
        player.updateRole({ lev: Math.max(1, Math.trunc(n0)) });
        return `等级已设为 ${player.row.lev}`;
      }
      /**
       * ★★ **设神兵强化等级**（`设神兵 {武将id} {等级}`）—— 2026-10-04 新增。
       *
       * 用途：神兵强化属性是 fc 的大头（`hero_weapon_data#strengthen[lev].attr`，
       * +100 级 = 生命 224300 / 攻击 33645 / 双防 11215，实测单将 fc 8 倍），
       * 但**强化协议**（消耗 `loss` 里的材料）还没做 ⇒ 先用 GM 口让用户/测试直接看效果。
       *
       * - 神兵本体按 `hero_weapon_data#base_info[hero.base_id].weapon_id` 自动取
       *   （例：105010 司马懿 → 11105010 九幽墨羽扇），也可以在参数 3 里显式指定
       * - 会写进 `weapon_list`（`EquipEntry { id, base_id, pos, lev }`）并推 `R20000`
       */
      case '设神兵': {
        /** 参数用 `nums`（`execute` 里已经抽好）：`设神兵 {武将id} {强化等级} [神兵base_id]` */
        const hid = Math.trunc(nums[0] ?? 0);
        const lev = Math.max(0, Math.trunc(nums[1] ?? 0));
        const explicit = Math.trunc(nums[2] ?? 0);
        if (!hid) return '用法: 设神兵 {武将id} {强化等级} [神兵base_id]';
        const hs = getHeroes(player);
        const hero = hs.heroes.find((h) => Number(h.id) === hid);
        if (!hero) return `没找到武将 id=${hid}`;
        const baseRow = ctx.world.deps.data.record<{ weapon_id?: unknown; need_star?: unknown }>(
          'hero_weapon_data',
          'base_info',
          Number(hero.base_id)
        );
        const weaponId = explicit || Number(baseRow?.weapon_id ?? 0);
        if (!weaponId) return `武将 ${hero.base_id} 在 hero_weapon_data#base_info 里没有配神兵`;
        /**
         * ★★ **神兵要做成真背包道具**（2026-10-04）——
         * 客户端读强化等级的地方是背包（`R17001.items[].lev`），
         * `R20000.weapon_list` 里没有 `lev`。所以这里：
         * ① 背包里找一件同 base_id 的神兵，没有就发一件；② 写它的 `lev`；③ 武将 `weapon_list` 引用它的 `id`。
         */
        let stack = getBag(player).items.find((i) => Number(i.base_id) === weaponId);
        if (!stack) stack = addItem(player, weaponId, 1, 1);
        stack.lev = lev;
        hero.weapon_list = [{ id: stack.id, base_id: weaponId, pos: 0, lev }];
        notifyBagChange(player);
        markSystemDirty(player, 'hero');
        const fc = computeFightCapacity(player, ctx.world.deps.data);
        return `武将 ${hid}(base ${hero.base_id}) 神兵设为 ${weaponId} +${lev}（需 ${baseRow?.need_star ?? '?'} 星，背包道具 id=${stack.id}），当前总战力 ${fc}`;
      }
      /**
       * ★★ 设 VIP 等级 —— **GM 调试口，可以降级**（`forceVipLevel`）。
       *
       * ⚠️ 与玩法路径的区别（别混）：
       * - **玩法**（充值 `vipLevelOf` / 领完本档 4 个任务）走 `setVipLevel`，**只涨不降** ✓
       * - **GM** 走 `forceVipLevel`，**可升可降** —— 用户验收任意档位的面板/属性要靠它
       *
       * 原来这里是 `player.updateRole({ vip_lev: n })` **直接写**，绕过了口径检查：
       * 不夹 `vip_data#1` 的上限（13）→ 存档里出现过 `vip_lev = 15`
       * （`vip_data#1` 只有 0~13、客户端 `office/15.png` 也不存在），
       * 也不 `syncAchLev` → `R12401` 与大圈又不是一个数（用户报的"数字乱跳"）。
       */
      case '设VIP等级':
      case '设VIP官职': {
        const rSave = getRechargeSave(player);
        const want = Math.max(0, Math.trunc(n0));
        const lv = forceVipLevel(player, want);
        syncAchLev(player, rSave);
        player.markDirty('recharge');
        /** 顺带把这一档的属性念出来，方便验收「官职到底加不加属性」 */
        const attr = ctx.world.deps.data.record<{ attr?: Record<string, unknown> }>('vip_data', '1', lv)?.attr ?? {};
        const desc = Object.entries(attr)
          .map(([k, v]) => `attr${k}+${v}`)
          .join(' ');
        ctx.world.log.info(`GM 设VIP rid=${player.rid} → VIP${lv}（${desc || '无属性'}）`);
        return `VIP 等级 = ${lv}${desc ? `（${desc}）` : ''}${lv !== want ? `（请求 ${want}，已夹到 0~13）` : ''}`;
      }
      case '获得非绑元宝': {
        addRes(player, ResType.gold, Math.trunc(n0));
        return `元宝 +${Math.trunc(n0)}，当前 ${getRes(player, ResType.gold)}`;
      }
      case '获得非绑铜钱': {
        addRes(player, ResType.coin, Math.trunc(n0));
        return `铜钱 +${Math.trunc(n0)}，当前 ${getRes(player, ResType.coin)}`;
      }
      case '获得物品': {
        if (!n0) return '用法: 获得物品 {道具id} {数量}';
        const baseId = Math.trunc(n0);
        const num = Math.max(1, Math.trunc(n1));
        /**
         * ★★ **资源伪道具要走钱包**（2026-10-05 修）。
         *
         * `item_data.get_data[base_id].group === 17` 的那些（元宝 2 / 铜钱 4 / 武将经验 13 /
         * 马魂 74 / 战马青草 75 …）**不是真道具**：塞进背包玩家看不见、而且消耗时
         * `costByDesc` 会当成真道具去背包里找 ⇒ "发了却用不了"。
         * `grantByDesc()` 已经内置这层判断（`attrs.ts: resourceLabelOfItem`），直接复用它。
         */
        const resLabel = resourceLabelOfItem(baseId);
        if (resLabel) {
          grantByDesc(player, { 0: { type: 'gain', label: 'item', base_id: baseId, num } });
          return `已发放资源 ${resLabel}（伪道具 ${baseId}）x${num}`;
        }
        const item = addItem(player, baseId, num, 1);
        return `已发放道具 ${item.base_id} x${item.num}`;
      }
      /**
       * 按**资源 id**（`RES_ATTR` / `AttrNameConst`）发放，例如：
       *   `获得资源 13 500000` = 武将经验（hero_exp）
       *   `获得资源 14 5000`   = 游历值
       * 区别于「获得物品」——那个走背包（`item_data`），资源类的伪道具（group 17）不在背包里。
       */
      case '获得资源': {
        if (!n0) return '用法: 获得资源 {资源id} {数量}';
        const id = Math.trunc(n0);
        addRes(player, id, Math.trunc(n1));
        return `资源 ${id} +${Math.trunc(n1)}，当前 ${getRes(player, id)}`;
      }
      /**
       * ★★ **客户端充值按钮走的就是这条指令**！
       *
       *   `RechargeCtrl.rechargeMoney(t)`：
       *   ```js
       *   var i = PlatformMgr.gInst().isOutside();
       *   i ? PlatformMgr.gInst().pay(t)                       // 正式包 -> 原生支付
       *     : GmCtrl.gInst().send10110Msg("模拟后台充值 " + t)   // 非正式包 -> GM 指令
       *   ```
       *
       *   同理的还有「模拟后台充值」+ 商品 id 与直接给金额两种写法，都支持。
       *   每笔充值累计进 `total_yuan`（用于算 VIP 等级），并按 `charge_data` 找对应商品发元宝。
       */
      case '模拟后台充值': {
        const productId = Number(args);
        if (!Number.isSafeInteger(productId) || productId <= 0
          || !ctx.world.deps.data.record('charge_data', 'product', productId)) return '充值商品编号无效';
        // RechargeCtrl.rechargeMoney passes a product ID, not a yuan amount.
        let result: Record<string, unknown> | undefined;
        const session = Object.create(ctx.session);
        session.send = (cmd: number, payload: Record<string, unknown>) => {
          if (cmd === NProto.R12302) result = payload;
          ctx.session.send(cmd, payload);
        };
        new RechargeModule().register({ on: (cmd, handler) => {
          if (cmd === NProto.S12302) handler({ ...ctx, cmd, data: { type: 0, reward_id: productId }, session });
        } });
        const topup = Number(ctx.world.deps.data.record<Record<string, unknown>>('charge_data', 'product', productId)?.type) === 0;
        return result?.res === 1 ? `商品 ${productId} ${topup ? '充值发货' : '元宝购买'}成功` : String(result?.msg ?? '商品结算失败');
      }
      case '清空背包': {
        const bag = getBag(player);
        const count = bag.items.length;
        bag.items.length = 0;
        player.markDirty('bag');
        return `背包已清空（移除 ${count} 格）`;
      }
      /**
       * 重置每日次数（神器搜寻 / 擂台 / 副本等），方便反复测试：
       *   `重置每日次数`          —— 全部重置
       *   `重置每日次数 神器`      —— 只重置神器搜寻
       */
      case '重置每日次数': {
        const what = String(args || '').trim();
        const done: string[] = [];
        if (!what || what.includes('神器')) {
          const s = getArtifactSave(player);
          s.free_used = 0;
          s.buy_used = 0;
          s.day = '';
          player.markDirty('artifact');
          done.push('神器搜寻');
        }
        if (!what || what.includes('擂台')) {
          const s = getArenaSave(player);
          s.free_count = 5;
          s.buy_count = 0;
          player.markDirty('arena');
          done.push('擂台');
        }
        if (!what || what.includes('副本')) {
          const s = getDungeonSaveForReset(player);
          s.todayPass = {};
          s.buyCount = {};
          s.day = '';
          player.markDirty('dungeon');
          done.push('副本');
        }
        if (!what || what.includes('军团')) {
          /**
           * ★ 军团副本 / 军团 BOSS 的次数是**存在军团记录里**的（跨玩家共享），
           *   不在玩家存档里，所以要单独处理。
           *   `重置每日次数 军团` 会把已用次数、购买次数清零，并重算副本进度。
           */
          const g = findGuild(Number(player.row.guild_id ?? 0));
          if (!g) {
            done.push('军团(未加入，跳过)');
          } else {
            if (g.dungeon) {
              g.dungeon.used = 0;
              g.dungeon.buy = 0;
              const budget = g.dungeon.roleBudget?.[String(player.rid)];
              if (budget) { budget.used = 0; budget.buy = 0; }
            }
            const boss = player.get<any>('boss', () => ({}));
            boss.bossUsed = 0; boss.snatchUsed = 0; boss.buyUsed = 0;
            boss.lastBossAt = 0; boss.lastSnatchAt = 0;
            player.markDirty('boss');
            persistGuild(ctx, g);
            done.push('军团副本+BOSS次数');
          }
        }
        if (!what || what.includes('挂机') || what.includes('快速')) {
          /** ★ 挂机「快速作战」的次数（免费 + 购买） */
          const s = getHangup(player);
          s.free_used = 0;
          s.buy_used = 0;
          player.markDirty('hangup');
          done.push('挂机快速作战');
        }
        if (!what || what.includes('战法')) {
          /** ★ 清空战法进度（测试时会误激活一堆本不该激活的，重置回干净状态） */
          const s = getTacticsSave(player);
          s.activated = {};
          s.activeByColor = {};
          s.wear = {};
          s.bookTaken = {};
          player.markDirty('tactics');
          done.push('战法');
        }
        if (!what || what.includes('充值')) {
          const s = getRechargeSave(player);
          s.total_yuan = 0;
          s.six_time = 0;
          s.hundred_time = 0;
          s.privilege = {};
          s.gift_bought = [];
          s.task_taken = [];
          s.vip_gift_bought = [];
          player.markDirty('recharge');
          done.push('充值/VIP');
        }
        if (!what || what.includes('神器')) {
          const s = getArtifactSave(player);
          s.total_draws = 0;
          s.owned = {};
          player.markDirty('artifact');
          done.push('神器抽取记录');
        }
        return done.length ? `已重置: ${done.join('、')}` : '没有匹配的模块（可用: 神器 / 擂台 / 副本）';
      }
      case '一键全清元宝、铜钱': {
        addRes(player, ResType.gold, -getRes(player, ResType.gold));
        addRes(player, ResType.coin, -getRes(player, ResType.coin));
        return '元宝、铜钱已清零';
      }
      case '世界等级': {
        ctx.world.deps.config.worldLevel = Math.max(1, Math.trunc(n0));
        return `世界等级已设为 ${ctx.world.deps.config.worldLevel}`;
      }
      /**
       * ★★★ 新手保护（MIGRATE-1.3）—— 查看 / 开关 / 调整保护范围。
       *
       * ```
       * 新手保护                 → 查看当前配置与生效策略
       * 新手保护 开启|关闭        → 总开关（关闭 = 完全使用配置表真实数值）
       * 新手保护 范围 200         → 前 200 关启用保护（maxStageId）
       * 新手保护 等级 20          → 队伍均级 < 20 启用保护（maxPlayerLevel）
       * 新手保护 战力 100000      → 总战力 < 100000 启用保护（maxPlayerPower）
       * ```
       *
       * ★ 改的是运行中的 `config` 对象（与「世界等级」同套机制），**只对本次运行生效**；
       *   永久生效要改 `config.json` 的 `newbieProtection` 块。
       */
      case '新手保护': {
        const np = newbieProtectionOf(ctx);
        const arg = args.trim();
        const num = Math.max(0, Math.trunc(Number(arg.split(/\s+/)[1] ?? '')) || 0);
        if (!arg || arg === '状态') {
          return (
            `新手保护: ${np.enabled ? '开启' : '关闭'} | 生效条件: 关卡≤${np.maxStageId} 或 队伍均级<${np.maxPlayerLevel} 或 总战力<${np.maxPlayerPower}` +
            ` | 收敛: 血≤我方总血×${np.hpRatio}×n/(n+1), 攻≤×${np.atkRatio}, 防≤我方均攻×${np.defRatio}` +
            ' | 用法: 新手保护 开启|关闭|范围 N|等级 N|战力 N'
          );
        }
        if (arg === '开启' || arg === '关闭') {
          ctx.world.deps.config.newbieProtection.enabled = arg === '开启';
          return `新手保护已${arg === '开启' ? '开启' : '关闭'}（关闭 = 敌人完全用配置表真实数值；仅本次运行生效，永久生效请改 config.json）`;
        }
        if (arg.startsWith('范围')) {
          if (!num) return '用法: 新手保护 范围 {最大关卡号}，如 新手保护 范围 100';
          ctx.world.deps.config.newbieProtection.maxStageId = num;
          return `新手保护范围已设为前 ${num} 关`;
        }
        if (arg.startsWith('等级')) {
          if (!num) return '用法: 新手保护 等级 {最大均级}，如 新手保护 等级 10';
          ctx.world.deps.config.newbieProtection.maxPlayerLevel = num;
          return `新手保护等级条件已设为 队伍均级<${num}`;
        }
        if (arg.startsWith('战力')) {
          if (!num) return '用法: 新手保护 战力 {最大总战力}，如 新手保护 战力 50000';
          ctx.world.deps.config.newbieProtection.maxPlayerPower = num;
          return `新手保护战力条件已设为 总战力<${num}`;
        }
        return '用法: 新手保护 [状态|开启|关闭|范围 N|等级 N|战力 N]';
      }
      /**
       * ★★★ 敌人数值（MIGRATE-1.3）—— 查看某关敌人生成结果（`generateEnemyUnits`）。
       *
       * ```
       * 敌人数值 10        → 第 10 关敌方阵容（血/攻/防/等级）
       * 敌人数值 200       → 高级关（超出保护范围，应为配置表真实数值）
       * ```
       *
       * 展示用 hpTotal/atkAvg 取 0（不套收敛上限）⇒ 看到的就是**配置表真实数值**；
       * 同时报告「当前玩家打这关是否会被新手保护收敛」。
       */
      case '敌人数值': {
        const stageId = Math.max(1, Math.trunc(n0));
        if (!n0) return '用法: 敌人数值 {关卡号}，如 敌人数值 10';
        const foes = generateEnemyUnits(ctx, stageId, {
          count: 6, hpTotal: 0, atkAvg: 0, level: 0, power: 0, defaultCount: 6,
        });
        const myProfile = { count: 1, hpTotal: 0, atkAvg: 0, level: Number(player.row.lev ?? 0), power: 0 };
        const prot = shouldApplyNewbieProtection(ctx, stageId, myProfile);
        const list = foes
          .map((f) => `${f.name}#${f.pos} 血${f.hp_max} 攻${f.atk} 防${f.def} 等级${f.lev}`)
          .join(' | ');
        return `第 ${stageId} 关（共 ${foes.length} 敌）[配置真实数值] ${list}` +
          ` | 你（等级${myProfile.level}）打这关: ${prot ? '会套新手保护收敛' : '无保护，全真实数值'}`;
      }
      case '邮件发送测试': {
        /**
         * ★ 附件的 `assets.type` 必须是**资源 attr id（负数）**，不是正向属性 id。
         *   原来写成 `type: 1` → 那是 `hp_max`，`attrName(1)` 得不到 label
         *   → 「恭喜获得」弹窗算不出 base_id，什么都不显示。
         *   现在用 `-3`（元宝）和 `-2`（铜钱），并带一个真道具。
         */
        ctx.world.sendSystemMail(
          player.rid,
          '测试邮件',
          '这是一封来自 GM 的测试邮件（带附件，领取时会弹「恭喜获得」）',
          [
            { type: -3, val: 1000 }, // 元宝
            { type: -2, val: 50000 }, // 铜钱
            { base_id: 1000050, bind: 1, quantity: 10 }, // 进阶丹
          ]
        );
        this.onListPush(ctx);
        return '测试邮件已发送（元宝1000 + 铜钱5万 + 进阶丹×10）';
      }
      case '清空邮件': {
        const rows = ctx.world.deps.repo.listMails(player.rid, 999);
        for (const m of rows) ctx.world.deps.repo.deleteMail(m.id, player.rid);
        return `已清空 ${rows.length} 封邮件`;
      }
      case '强制断线': {
        setTimeout(() => ctx.session.close(), 100);
        return '连接即将断开';
      }
      case '当前服务器时间': {
        return `服务器时间 ${new Date(ctx.world.now() * 1000).toLocaleString('zh-CN')} (${ctx.world.now()})`;
      }
      case '设服务器时间': {
        if (!args) return '用法: 设服务器时间 {YYYY-MM-DD HH:mm:ss 或 unix秒}';
        const target = parseTimeArg(args);
        if (target === null) return '时间格式无法解析';
        ctx.world.timeOffset = target - Math.floor(Date.now() / 1000);
        return `服务器时间已设为 ${new Date(target * 1000).toLocaleString('zh-CN')}（偏移 ${ctx.world.timeOffset}s）`;
      }
      case '恢复服务器时间': {
        ctx.world.timeOffset = 0;
        return '服务器时间已恢复为真实时间';
      }
      case '设定开服时间': {
        const target = parseTimeArg(args) ?? Math.floor(Date.now() / 1000);
        ctx.world.deps.config.openTime = target;
        return `开服时间已设为 ${new Date(target * 1000).toLocaleString('zh-CN')}`;
      }
      /**
       * 重置军团副本进度（把章节和伤害清零），方便反复测副本：
       *   `重置军团副本`            —— 回到第 1 章
       *   `重置军团副本 30`         —— 跳到第 30 章
       */
      case '重置军团副本': {
        const g = findGuild(Number(player.row.guild_id ?? 0));
        if (!g) return '未加入军团';
        const ch = Math.max(1, Math.min(65, Number(args.trim()) || 1));
        g.dungeon ??= { chapter: 1, hurt: 0, deploy: {}, used: 0, finalReward: 0, day: '' };
        g.dungeon.chapter = ch;
        g.dungeon.hpModelVersion = 1;
        g.dungeon.hurt = 0;
        g.dungeon.used = 0;
        g.dungeon.buy = 0;
        g.dungeon.hurtBy = {}; g.dungeon.bestHurt = {}; g.dungeon.roleBudget = {};
        persistGuild(ctx, g);
        return `军团副本已重置到第 ${ch} 章`;
      }
      /**
       * 重置日常任务 / 成就的领取状态（`重置领取状态`），方便反复测「恭喜获得」弹窗。
       * 只把 `status` 退回 0/1，**不动进度**。
       */
      case '重置领取状态': {
        const what = String(args || '').trim();
        /**
         * ★★ **这条命令会破坏玩家的正常进度**（把「已领取」退回「可领取」）。
         *
         *   排查过一次「成就每次刷新都重置」的误报 —— 就是因为跑测试脚本时
         *   调用过它。所以现在：
         *     1. **必须显式给参数**（`重置领取状态 成就` / `日常`），空参数不再全量重置
         *     2. **每次都记 warn 日志**，事后能查出来是谁在什么时候重置的
         */
        if (!what) {
          return '用法: 重置领取状态 {日常|成就}（必须指定，避免误伤全部进度）';
        }
        const done: string[] = [];
        if (what.includes('日常')) {
          const s = getDailyTaskSave(player);
          let n = 0;
          for (const t of Object.values(s.tasks ?? {})) {
            if (t.status === 2) {
              t.status = 1;
              n++;
            }
          }
          s.boxes = [];
          player.markDirty('dailyTask');
          markSystemDirty(player, 'dailyTask');
          done.push(`日常任务(${n} 条)`);
        }
        if (what.includes('成就')) {
          const s = getAchieveSave(player);
          let n = 0;
          for (const e of Object.values(s.entries ?? {})) {
            if (e.status === 2) {
              e.status = 1;
              n++;
            }
          }
          player.markDirty('achieve');
          markSystemDirty(player, 'achieve');
          done.push(`成就(${n} 条)`);
        }
        /**
         * ★ 用 `warn` 级别 —— 这是**破坏性**操作，日志里要显眼，
         *   以后再有「进度被重置」的反馈可以直接搜这行定位。
         */
        ctx.world.log.warn(`[GM][破坏性] rid=${player.rid} ${player.name} 重置领取状态: ${done.join('+')}`);
        return `已重置领取状态: ${done.join('+')}（奖励可重新领取，用于测试弹窗）`;
      }
      /**
       * `标记已完成成就为已领取` —— 把进度已达标但状态还是「可领取」的成就打成「已领取」。
       *
       * 用途：误跑 `重置领取状态` 之后**恢复现场**。
       * （重置会把已领取退回可领取，界面上就出现一堆红点，看起来像"成就一直在刷新"）
       */
      case '标记已完成成就为已领取': {
        const s = getAchieveSave(player);
        const rows = ctx.world.deps.data.records<Record<string, unknown>>('achieve_data', 'achieve');
        let n = 0;
        for (const row of rows) {
          const id = Number(row.id);
          const cur = s.entries[String(id)];
          if (!cur || cur.status !== 1) continue;
          if (cur.progress >= Number(row.client_value ?? 0)) {
            cur.status = 2;
            n++;
          }
        }
        player.markDirty('achieve');
        markSystemDirty(player, 'achieve');
        return `已把 ${n} 条「进度达标但未领取」的成就标记为已领取`;
      }
      case '跳过引导': {
        /**
         * ★★ **这个命令原来写的是旧存档结构 `{step, finished}`，从来没生效过**
         *    （`GuideModule` 读的是 `{done: number[], last_report}`）—— 2026-10 修。
         *
         * 正确做法：把 `guide_data#1` 里**所有引导 id 都标记为已完成**，
         * 这样 `GuideModule.nextGuideId()` 找不到可做的 → 回 `id: 0` → 客户端不再引导。
         */
        const gs = getGuideSave(player);
        const all = ctx.world.deps.data
          .records<Record<string, unknown>>('guide_data', '1')
          .map((r) => Number(r.id ?? 0))
          .filter((n) => n > 0);
        gs.done = all;
        player.markDirty('guide');
        markSystemDirty(player, 'guide');
        /**
         * ★ 主动推 `R11201` —— **不让玩家自己去刷新**。
         *
         * 用户实测反馈：「跳过引导按了还是这样啊。还是说你这个每次都必须刷新了
         * gm 指令才有效，不能客户端和服务器同步？」
         *
         * 原因：GM 只改服务端存档，而引导浮层是**客户端自己画的**；
         * 客户端只在 `send11201()`（登录/命名/改名/重连）时才问服务端。
         * 所以这里**主动下发一次** `R11201 { id: 0 }`，
         * 客户端 `register(0)` → `clearGuide()` → 浮层立刻消失。
         */
        ctx.session.send(NProto.R11201, { id: 0 });
        return `已跳过新手引导（${all.length} 个引导全标记完成，并已下发 R11201{id:0}）`;
      }
      /**
       * 复位引导 —— 格式 `复位引导`。
       *
       * 清掉 `done`，让 `GuideModule` 从**第一个引导**（`100010 战将招募`）重新开始。
       * 用途：引导卡住（如招募结果面板与引导步骤不同步）时的逃生通道。
       */
      case '复位引导': {
        const gs2 = getGuideSave(player);
        gs2.done = [];
        gs2.last_report = 0;
        player.markDirty('guide');
        markSystemDirty(player, 'guide');
        /** 同样主动下发，让客户端立刻从头开始（`R11201{id:100010}`） */
        const first = ctx.world.deps.data
          .records<Record<string, unknown>>('guide_data', '1')
          .map((r) => ({ id: Number(r.id ?? 0), prev: Number(r.prev ?? 0), lev: Number(r.lev ?? 1) }))
          .filter((r) => r.id > 0 && r.prev === 0 && r.lev <= Number(player.row.lev ?? 1))
          .sort((a, b) => a.id - b.id)[0];
        ctx.session.send(NProto.R11201, { id: first?.id ?? 0 });
        return `已复位新手引导（并已下发 R11201{id:${first?.id ?? 0}}）`;
      }
      /**
       * 设挂机关卡 —— 格式 `设挂机关卡 {关卡id}`。
       *
       * 直接把 `hangup.cur_id` 设到第 N 关，并把 `passCount` 补成 `N-1`
       * （保持"通关数 = 当前关 −1"的一致性）。
       * 用来验证依赖通关数的系统，如 VIP 任务 `trigger_type=138`（通关主线 N 关）。
       */
      case '设挂机关卡': {
        const stage = Math.max(1, Number(args.trim()) || 1);
        const hang = player.get<{ cur_id?: number; passCount?: number }>('hangup', () => ({}));
        hang.cur_id = stage;
        hang.passCount = Math.max(Number(hang.passCount ?? 0), stage - 1);
        player.markDirty('hangup');
        return `已设挂机关卡 cur_id=${hang.cur_id} passCount=${hang.passCount}`;
      }
      /**
       * 获得特权 —— 格式 `获得特权 {giftId} [天数]`。
       * 用来验证「限次类系统只在持有特权时才加额外次数」
       * （秘境副本 type=7 的 +2、神器搜寻的 +3、快速战斗的 +3 都靠它）。
       */
      case '获得特权': {
        const parts = args.trim().split(/\s+/);
        const giftId = Number(parts[0] ?? 0);
        const day = Number(parts[1] ?? 30) || 30;
        if (!giftId) return '格式: 获得特权 {giftId} [天数]，如 获得特权 73 30';
        grantPrivilege(player, giftId, day);
        const exp = Math.floor(Date.now() / 1000) + day * 86400;
        return `已获得特权 ${giftId}，到期 ${new Date(exp * 1000).toLocaleString('zh-CN')}`;
      }
      /**
       * 战令进阶（霸业之证，Python systems/social.py:455 同名 GM）：
       * 客户端 `SiegeZlAdvUi` 没有独立协议（官服走充值 charge_id=1305），
       * 局域网服用本指令直接激活 `is_adv` 并直升 10 级。
       */
      case '战令进阶': {
        return SiegeModule.gmAdvanceOrder(player);
      }
      case '一键角色': {
        /**
         * ★★ `vip_lev: 15` 是**超表**的（`vip_data#1` 只有 0~13）——
         *    这正是用户看到"数字不对"的另一半原因：大圈按 15 取值
         *    （`office/15.png` 不存在、`vip_data#2` 的 `lev<=15` 行全叠加），
         *    面板却又是另一个体系。现在统一夹到表的真实上限 `vipMaxLev`（=13）。
         */
        const maxVip = 13;
        player.updateRole({ lev: 200 });
        setVipLevel(player, maxVip);
        syncAchLev(player, getRechargeSave(player));
        addRes(player, ResType.gold, 10_000_000);
        addRes(player, ResType.coin, 100_000_000);
        return `一键角色完成: 等级200 VIP${vipLevel(player)} 元宝+1000万 铜钱+1亿`;
      }
      /**
       * 设过关斩将进度（普通模式与副本 type=1 共享同一份 `his`）。
       *
       * ```
       * 设过关斩将 50        → 第 1~50 层标记为已通关（层数连续推进）
       * 设过关斩将 困难 10    → 困难模式 hard_pass = 10
       * ```
       *
       * ★ 用途：`dungeon` 模块以前**从没落过盘**（见 `dungeon.ts` 的 `getSave` 注释），
       *   老存档的进度找不回来了 —— 用这条指令把玩家打到过的层数补回去。
       */
      case '设过关斩将': {
        const parts = args.trim().split(/\s+/).filter(Boolean);
        const hard = parts[0] === '困难';
        const n = Math.max(0, Math.trunc(Number(hard ? parts[1] : parts[0]) || 0));
        if (n <= 0) return '格式: 设过关斩将 {层数} 或 设过关斩将 困难 {层数}';
        if (hard) {
          const save = player.get<{ hard_pass?: number; day?: string }>('rgman', () => ({}));
          save.hard_pass = Math.min(1200, n);
          player.markDirty('rgman');
          /** 困难榜（`type=25`）也读它 —— 缓存要一起失效 */
          ctx.world.invalidateRank();
          return `困难模式 hard_pass=${save.hard_pass}`;
        }
        const save = getDungeonSave(player);
        const cap = Math.min(1200, n);
        for (let stage = 1; stage <= cap; stage++) {
          const id = 1010000 + stage;
          const h = save.his[String(id)] ?? { dungeon_id: id, count: 0, first_time: 0, is_pass_award: 0 };
          if (h.count <= 0) {
            h.count = 1;
            h.first_time = Math.floor(Date.now() / 1000);
          }
          save.his[String(id)] = h;
        }
        player.markDirty('dungeon');
        ctx.world.invalidateRank();
        return `过关斩将（普通）已通关 ${cap} 层 —— 当前层 ${1010000 + Math.min(cap + 1, 1200)}`;
      }
      /**
       * 打开试练塔（过关斩将）面板。
       * ★ 客户端没有独立入口能走到 `ETCtrl.opLessUi()`（唯一会发 11030 的地方），
       *   而且等级 ≥ 100 时四国之路那张卡片会一直重开四国之路（见 docs/re/endless-entry.md）。
       *   这里主动推 `R11030 {sign:0}`，客户端 `rv11030` 收到就会 `opElessTUi()` 打开面板。
       */
      case '打开试练塔':
      case '打开过关斩将': {
        for (const m of ctx.world.modules) {
          const dm = m as unknown as { name?: string; pushEndlessPanel?: (c: GameContext, sign?: number) => void };
          if (dm.name === 'dungeon' && dm.pushEndlessPanel) dm.pushEndlessPanel(ctx, 0);
        }
        return '已推送试练塔面板（11030）';
      }
      default:
        return `服务端暂未实现该指令: ${name}（已记录日志）`;
    }
  }

  private onListPush(ctx: GameContext): void {
    const p = ctx.session.player;
    if (!p) return;
    const rows = ctx.world.deps.repo.listMails(p.rid, 50);
    ctx.session.send(NProto.R16003, { ids: rows.map((m) => BigInt(m.id)) });
  }
}

/** 指令形如 "设等级 10" / "获得物品 1000120 5" */
function splitCommand(raw: string): string[] {
  return raw
    .replace(/\u3000/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((s) => s.length > 0);
}

/** 支持 unix 秒 或 "YYYY-MM-DD HH:mm:ss" / "YYYY/MM/DD HH:mm" */
function parseTimeArg(arg: string): number | null {
  const s = arg.trim();
  if (/^\d{10}$/.test(s)) return Number(s);
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (!m) return null;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4] ?? 0),
    Number(m[5] ?? 0),
    Number(m[6] ?? 0)
  );
  return Math.floor(d.getTime() / 1000);
}
