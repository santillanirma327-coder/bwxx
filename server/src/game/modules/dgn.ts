/**
 * ★★★ **龙脉（地宫龙脉驻留 / `DgnCtrl`）** —— 2026-10-06 新增。
 *
 * ## 用户实测
 * > 「把龙脉修一下」（截图：龙脉面板 —— **龙脉等级: 0**、龙魂 0、
 * >   「龙脉共享效果详情 0/0」+ **一整片锁着的槽位**）
 *
 * ## 原来为什么是空的
 * `S12601 / S12604 / S12605 / S12606 / S12607 / S12608 / S12609` **协议表里全都存在**
 * （`server/data/protocol/send.json`），但服务端**一个都没注册** ⇒
 * 客户端 `DgnCtrl`（`main.beautified.js:8729`）收不到 `R12601` ⇒ 面板用默认值渲染
 * （等级 0、槽位全锁）✗
 *
 * ## 客户端协议（`recv.json` / `send.json` 逐字段抄下来的）
 * | 协议 | 方向 | 载荷 |
 * |---|---|---|
 * | `12601` | S 空 / **R `R12601`** | `dragon_level, max_dragon_level, active_status, slot_num, player_unlock_num, envoy_list[{index,hero_id}], slot_hero_list[{index,hero_id,cd,put_lev}], share_weapon_status, …, reason4` |
 * | `12602` | R | `envoy_list[{index,hero_id}]` |
 * | `12603` | R | `slot_hero_list[{index,hero_id,cd,put_lev}]` |
 * | `12604` | S 空 / R `{res,msg}` | **激活龙脉** |
 * | `12605` | S 空 / R `{res,msg,dragon_level}` | **升级龙脉** |
 * | `12606` | S `{index,hero_id}` / R `{res,msg,index,hero_id,share_*…}` | **驻留武将** |
 * | `12607` | S `{index}` / R `{res,msg,index}` | **下将**（进入冷却）|
 * | `12608` | S `{index}` / R `{res,msg,index}` | **解锁槽位** |
 * | `12609` | S `{index}` / R `{res,msg,index}` | **清除冷却** |
 *
 * ## 配置（`dragon_vein_data`）
 * | 分表 | 内容 |
 * |---|---|
 * | `base` | `open_lev=30`（系统开启）、**`active_lev=100`（激活所需等级）**、`active_envoy_lev=330`、`init_slot_num=1`、**`active_slot_add_num=6`**（激活送 6 个使者槽）、`max_unlock_num=40`、`max_slot_num=46`、`cancel_cd=86400`、`envoy_num=6`、`active_envoy_init_lev_limit=330`（**等级上限基数**）|
 * | `update` | 270 行 `lev 330~599`，每行 `upgrade_loss{hero_exp,coin}` —— **升级龙脉的消耗** |
 * | `slotExtend` | 39 行：解锁第 N 个槽要 `dragon_loss{龙魂 1000420 ×100,150,…}` 或（不够时）`gold_loss{元宝 ×200,300,…}` |
 * | `cdLoss` | 20 行：按剩余冷却秒数分档扣元宝（1~4320 秒 → 10 元宝 … 82081~86400 → 200） |
 * | `levelLimit` | 6 行，`wake_lev=1 / add_lev=5` ⇒ **每觉醒 1 个武将 +5 级上限** |
 *
 * ## 存档
 * ```ts
 * player.get('dgn') = { status: 1=未激活 / 2=已激活, level, unlock, slots: { '7': {hero_id, cd, put_lev} } }
 * ```
 * 前 6 个槽（激活后）是**使者**：**等级最高的 6 名武将自动上阵**、**共享龙脉等级**，玩家不能动；
 * 第 7 个往后才是玩家手动驻留的槽。
 */

import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { costRes, getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { costByDesc } from '../services/rewards.ts';
import { countItem, removeItem } from '../services/item.ts';
import { getHeroes } from './hero.ts';

/** 龙魂（`dragon_vein_data` 里 `slotExtend` / 矿场都用它） */
const ITEM_DRAGON_SOUL = 1000420;

interface DgnSlot {
  hero_id: number;
  cd: number;
  put_lev: number;
}

interface DgnSave {
  /** 1 = 未激活，2 = 已激活（`DgnConst.SGC0` 的 sec0/sec1） */
  status: number;
  level: number;
  /** 玩家手动解锁的次数（第 N 次解锁读 `slotExtend[N]`） */
  unlock: number;
  slots: Record<string, DgnSlot>;
}

interface DvBaseRow {
  val?: unknown;
  desc?: unknown;
}
interface DvUpdateRow {
  lev?: unknown;
  upgrade_loss?: unknown;
}
interface DvSlotRow {
  times?: unknown;
  dragon_loss?: unknown;
  gold_loss?: unknown;
}
interface DvCdRow {
  id?: unknown;
  left_low?: unknown;
  left_up?: unknown;
  loss?: unknown;
}

export function getDgn(player: Player): DgnSave {
  return player.get<DgnSave>('dgn', () => ({
    status: 1,
    /**
     * ⚠️ 初始等级就用 `active_envoy_init_lev_limit`（**330**）—— 因为 `update` 表的键是 `330~599`，
     * 等级要是从 0 开始，`update['0']` 根本不存在、第一次升级就无表可查。
     * （面板上"未激活时显示 0"是客户端自己的默认值，见 `dgn_level()` 的注释。）
     */
    level: 330,
    unlock: 0,
    slots: {},
  }));
}

export class DgnModule implements GameModule {
  readonly name = 'dgn';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S12601, (ctx) => this.pushBase(ctx));
    reg.on(NProto.S12604, (ctx) => this.onActive(ctx));
    reg.on(NProto.S12605, (ctx) => this.onUpgrade(ctx));
    reg.on(NProto.S12606, (ctx) => this.onPut(ctx));
    reg.on(NProto.S12607, (ctx) => this.onRemove(ctx));
    reg.on(NProto.S12608, (ctx) => this.onUnlock(ctx));
    reg.on(NProto.S12609, (ctx) => this.onClearCd(ctx));
  }

  onEnter(ctx: GameContext): void {
    this.pushBase(ctx);
  }

  /* ------------------------- 配置小工具 ------------------------- */

  /**
   * ⚠️ **必须显式传 sheetKey**！
   *
   * `configLoader.sheet(name, sheetKey?)` 在**不传 sheetKey 时只返回第一个 sheet**
   * （`const key = sheetKey === undefined ? keys[0] : String(sheetKey)`）——
   * `dragon_vein_data` 的第一个 sheet 是 `base`，所以 `sheet('dragon_vein_data')['slotExtend']`
   * 永远是 `undefined` ⇒ 解锁槽位直接报「配置缺失」
   * （这个坑真踩过一次，写在这里防复发）。
   */
  private sheetOf(ctx: GameContext, sheetKey: string): Record<string, Record<string, unknown>> {
    return ctx.world.deps.data.sheet<Record<string, unknown>>('dragon_vein_data', sheetKey);
  }

  private baseNum(ctx: GameContext, key: string, fallback = 0): number {
    const row = this.sheetOf(ctx, 'base')[key] as DvBaseRow | undefined;
    const n = Number(row?.val ?? NaN);
    return Number.isFinite(n) ? n : fallback;
  }

  private updateRow(ctx: GameContext, lev: number): DvUpdateRow | undefined {
    return this.sheetOf(ctx, 'update')[String(lev)] as DvUpdateRow | undefined;
  }

  /* ------------------------- 计算 ------------------------- */

  /** 使者 = **等级最高的 `envoy_num`(6) 名武将**（仅激活后存在） */
  private envoys(ctx: GameContext, player: Player): { index: number; hero_id: number }[] {
    const save = getDgn(player);
    if (save.status !== 2) return [];
    const n = this.baseNum(ctx, 'envoy_num', 6);
    return getHeroes(player)
      .heroes.slice()
      .sort((a, b) => Number(b.lev ?? 1) - Number(a.lev ?? 1))
      .slice(0, n)
      .map((h, i) => ({ index: i + 1, hero_id: Number(h.id) }));
  }

  /** 槽位总数 = `init_slot_num` + 手动解锁数 + （激活后）`active_slot_add_num` */
  private slotNum(ctx: GameContext, save: DgnSave): number {
    const n = this.baseNum(ctx, 'init_slot_num', 1) + save.unlock;
    return save.status === 2 ? n + this.baseNum(ctx, 'active_slot_add_num', 6) : n;
  }

  /** 等级上限 = `active_envoy_init_lev_limit`(330) + 5 × 觉醒武将数，封顶 `update` 表最大键 */
  private maxLevel(ctx: GameContext, player: Player): number {
    const wake = getHeroes(player).heroes.filter((h) => Number(h.wake_lev ?? 0) >= 1).length;
    const cap = this.baseNum(ctx, 'active_envoy_init_lev_limit', 330) + 5 * wake;
    const keys = Object.keys(this.sheetOf(ctx, 'update'))
      .map((k) => Number(k))
      .filter((n) => Number.isFinite(n));
    return keys.length > 0 ? Math.min(cap, Math.max(...keys)) : cap;
  }

  /** `slot_hero_list`：**使者在前**（`cd=0`、`put_lev`=龙脉等级），后面是玩家手动驻留的槽 */
  private slotList(ctx: GameContext, player: Player): Record<string, unknown>[] {
    const save = getDgn(player);
    const out: Record<string, unknown>[] = this.envoys(ctx, player).map((e) => ({
      index: e.index,
      hero_id: e.hero_id,
      cd: 0,
      put_lev: save.level,
    }));
    for (const k of Object.keys(save.slots).sort((a, b) => Number(a) - Number(b))) {
      const v = save.slots[k]!;
      out.push({ index: Number(k), hero_id: Number(v.hero_id ?? 0), cd: Number(v.cd ?? 0), put_lev: Number(v.put_lev ?? 0) });
    }
    return out;
  }

  /* ------------------------- 下发 ------------------------- */

  /** `R12601` 龙脉面板（用户截图那个界面） */
  pushBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    ctx.session.send(NProto.R12601, {
      dragon_level: save.status === 2 ? save.level : 0,
      max_dragon_level: this.maxLevel(ctx, player),
      active_status: save.status,
      slot_num: this.slotNum(ctx, save),
      player_unlock_num: save.unlock,
      envoy_list: this.envoys(ctx, player),
      slot_hero_list: this.slotList(ctx, player),
      /**
       * 下面这一串「共享效果」是**神兵/装备/命格/锦囊的共享状态**。
       * 观星/玉石那些系统本服的口径还没对齐，先全 0（= 未共享、无红点），
       * 客户端只拿它们画"共享效果详情"里的图标，不影响龙脉主流程。
       */
      share_weapon_status: 0,
      weapon_hero_id: 0,
      share_eqm_status: 0,
      eqm_hero_id: 0,
      eqm_color: 0,
      eqm_star: 0,
      reason: 0,
      reason2: 0,
      share_seal_lev_status: 0,
      seal_hero_id: 0,
      seal_lev: 0,
      reason3: 0,
      share_destiny_status: 0,
      destiny_hero_id: 0,
      destiny_lev_list: [],
      reason4: 0,
    });
  }

  /** `R12603` 槽位列表（`12606/12607/12608/12609` 成功后客户端只弹提示，靠这个包刷新列表） */
  private pushSlots(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R12603, { slot_hero_list: this.slotList(ctx, player) });
  }

  /* ------------------------- 12604 激活 ------------------------- */

  private onActive(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    if (save.status === 2) {
      ctx.session.send(NProto.R12604, { res: 0, msg: '龙脉已激活' });
      return;
    }
    /**
     * ⚠️ 用 **`active_lev`（=100）**，不是 `open_lev`（=30）——
     * 配置里写得很清楚：`open_lev` 是「系统开启等级」（面板 30 级能点开），
     * `active_lev` 才是「**激活**龙脉所需玩家等级」。
     * （朋友的参考实现用的是 `open_lev`，这里按配置文案纠回来。）
     */
    const need = this.baseNum(ctx, 'active_lev', 100);
    if (player.lev < need) {
      ctx.session.send(NProto.R12604, { res: 0, msg: `需要 ${need} 级才能激活龙脉` });
      return;
    }
    save.status = 2;
    /** 激活后龙脉等级从上限基数（330）起算，`update` 表就是从 330 开始的 ✓ */
    if (save.level < this.baseNum(ctx, 'active_envoy_init_lev_limit', 330)) {
      save.level = this.baseNum(ctx, 'active_envoy_init_lev_limit', 330);
    }
    player.markDirty('dgn');
    ctx.session.send(NProto.R12604, { res: 1, msg: '' });
    this.pushBase(ctx);
    ctx.world.log.info(`龙脉激活 rid=${player.rid} 等级=${save.level} 槽位=${this.slotNum(ctx, save)}`);
  }

  /* ------------------------- 12605 升级 ------------------------- */

  private onUpgrade(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    if (save.status !== 2) {
      ctx.session.send(NProto.R12605, { res: 0, msg: '请先激活龙脉', dragon_level: 0 });
      return;
    }
    const max = this.maxLevel(ctx, player);
    if (save.level >= max) {
      ctx.session.send(NProto.R12605, { res: 0, msg: '觉醒更多武将可提高上限', dragon_level: save.level });
      return;
    }
    const row = this.updateRow(ctx, save.level);
    if (!row?.upgrade_loss) {
      ctx.session.send(NProto.R12605, { res: 0, msg: '配置缺失', dragon_level: save.level });
      return;
    }
    const paid = costByDesc(player, row.upgrade_loss);
    if (!paid) {
      ctx.session.send(NProto.R12605, { res: 0, msg: '武将经验或铜钱不足', dragon_level: save.level });
      return;
    }
    save.level += 1;
    player.markDirty('dgn');
    ctx.session.send(NProto.R12605, { res: 1, msg: '', dragon_level: save.level });
    /** 使者共享的是龙脉等级 ⇒ 等级变了要刷槽位列表（`put_lev`） */
    this.pushSlots(ctx);
    this.pushBase(ctx);
    ctx.world.log.info(`龙脉升级 rid=${player.rid} → ${save.level}（上限 ${max}）`);
  }

  /* ------------------------- 12606 驻留 ------------------------- */

  private onPut(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    const idx = Number(ctx.data.index) || 0;
    const hid = Number(ctx.data.hero_id) || 0;
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R12606, {
        res: 0,
        msg,
        index: idx,
        hero_id: hid,
        share_weapon_status: 0,
        weapon_lev: 0,
        all_weapon_lev: 0,
        share_eqm_status: 0,
        eqm_color: 0,
        eqm_star: 0,
        share_seal_lev_status: 0,
        seal_lev: 0,
        share_destiny_status: 0,
        destiny_lev_list: [],
      });
    };
    /** 前 N 个槽是"使者槽"，玩家不能手动驻留 */
    const envoyFirst = save.status === 2 ? this.baseNum(ctx, 'active_slot_add_num', 6) : 0;
    if (idx <= envoyFirst) return fail('使者槽位无需驻留');
    if (idx > this.slotNum(ctx, save)) return fail('槽位未解锁');
    const heroes = getHeroes(player).heroes;
    if (!heroes.some((h) => Number(h.id) === hid)) return fail('武将不存在');
    if (this.envoys(ctx, player).some((e) => e.hero_id === hid)) return fail('龙脉使者无需驻留');
    for (const [k, v] of Object.entries(save.slots)) {
      if (Number(v.hero_id) === hid) return fail('该武将已在驻留');
      if (Number(k) === idx && Number(v.hero_id) > 0) return fail('槽位已有武将');
    }
    const cur = save.slots[String(idx)];
    const now = ctx.world.now();
    if (cur && Number(cur.cd ?? 0) > now) return fail('槽位冷却中');
    save.slots[String(idx)] = { hero_id: hid, cd: 0, put_lev: save.level };
    player.markDirty('dgn');
    ctx.session.send(NProto.R12606, {
      res: 1,
      msg: '',
      index: idx,
      hero_id: hid,
      share_weapon_status: 0,
      weapon_lev: 0,
      all_weapon_lev: 0,
      share_eqm_status: 0,
      eqm_color: 0,
      eqm_star: 0,
      share_seal_lev_status: 0,
      seal_lev: 0,
      share_destiny_status: 0,
      destiny_lev_list: [],
    });
    this.pushSlots(ctx);
  }

  /* ------------------------- 12607 下将 ------------------------- */

  private onRemove(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    const idx = Number(ctx.data.index) || 0;
    const cur = save.slots[String(idx)];
    if (!cur || Number(cur.hero_id) <= 0) {
      ctx.session.send(NProto.R12607, { res: 0, msg: '槽位没有驻留武将', index: idx });
      return;
    }
    cur.hero_id = 0;
    /** 下将后该槽进入 `cancel_cd`（配置 86400 秒 = 24 小时）冷却 */
    cur.cd = ctx.world.now() + this.baseNum(ctx, 'cancel_cd', 86400);
    player.markDirty('dgn');
    ctx.session.send(NProto.R12607, { res: 1, msg: '', index: idx });
    this.pushSlots(ctx);
  }

  /* ------------------------- 12608 解锁槽位 ------------------------- */

  private onUnlock(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    const idx = Number(ctx.data.index) || 0;
    const nxt = save.unlock + 1;
    const maxUnlock = this.baseNum(ctx, 'max_unlock_num', 40);
    if (nxt > maxUnlock) {
      ctx.session.send(NProto.R12608, { res: 0, msg: '槽位已全部解锁', index: idx });
      return;
    }
    const row = this.sheetOf(ctx, 'slotExtend')[String(nxt)] as DvSlotRow | undefined;
    if (!row) {
      ctx.session.send(NProto.R12608, { res: 0, msg: '配置缺失', index: idx });
      return;
    }
    let soulNeed = 0;
    for (const d of Object.values((row.dragon_loss ?? {}) as Record<string, { num?: unknown }>)) {
      soulNeed += Number(d?.num ?? 0);
    }
    let goldNeed = 0;
    for (const d of Object.values((row.gold_loss ?? {}) as Record<string, { num?: unknown }>)) {
      goldNeed += Number(d?.num ?? 0);
    }
    /**
     * **优先扣龙魂，不够再用元宝**（客户端两条文案 8509/8510 对应的就是这两种情况）。
     */
    if (soulNeed > 0 && countItem(player, ITEM_DRAGON_SOUL) >= soulNeed) {
      if (!removeItem(player, ITEM_DRAGON_SOUL, soulNeed)) {
        ctx.session.send(NProto.R12608, { res: 0, msg: '龙魂不足', index: idx });
        return;
      }
    } else if (goldNeed > 0 && getRes(player, RES_ATTR.gold) >= goldNeed) {
      if (!costRes(player, RES_ATTR.gold, goldNeed)) {
        ctx.session.send(NProto.R12608, { res: 0, msg: '元宝不足', index: idx });
        return;
      }
    } else {
      ctx.session.send(NProto.R12608, { res: 0, msg: '龙魂不足', index: idx });
      return;
    }
    save.unlock = nxt;
    player.markDirty('dgn');
    ctx.session.send(NProto.R12608, { res: 1, msg: '', index: idx });
    this.pushSlots(ctx);
    this.pushBase(ctx);
    ctx.world.log.info(`龙脉解锁槽位 rid=${player.rid} 第 ${nxt} 次（龙魂${soulNeed}/元宝${goldNeed}）`);
  }

  /* ------------------------- 12609 清除冷却 ------------------------- */

  private onClearCd(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getDgn(player);
    const idx = Number(ctx.data.index) || 0;
    const cur = save.slots[String(idx)];
    const left = cur ? Number(cur.cd ?? 0) - ctx.world.now() : 0;
    if (!cur || Number(cur.hero_id) > 0 || left <= 0) {
      ctx.session.send(NProto.R12609, { res: 0, msg: '槽位不在冷却中', index: idx });
      return;
    }
    let cost = 0;
    for (const row of Object.values(this.sheetOf(ctx, 'cdLoss')) as DvCdRow[]) {
      const lo = Number(row?.left_low ?? 0);
      const hi = Number(row?.left_up ?? 0);
      if (lo <= left && left <= hi) {
        for (const d of Object.values((row?.loss ?? {}) as Record<string, { num?: unknown }>)) {
          cost += Number(d?.num ?? 0);
        }
        break;
      }
    }
    if (cost > 0 && getRes(player, RES_ATTR.gold) < cost) {
      ctx.session.send(NProto.R12609, { res: 0, msg: '元宝不足', index: idx });
      return;
    }
    if (cost > 0) costRes(player, RES_ATTR.gold, cost);
    delete save.slots[String(idx)];
    player.markDirty('dgn');
    ctx.session.send(NProto.R12609, { res: 1, msg: '', index: idx });
    this.pushSlots(ctx);
  }
}
