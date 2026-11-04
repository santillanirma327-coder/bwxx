/**
 * 幻境探索（ElrCtrl / 奇门八卦）+ 四国之路补漏（MIGRATE-3.3）。
 *
 * ## 幻境探索（Python `systems/misc.py` ElrCtrl，17 个处理器）
 *
 * 无专用配置表（内容服务端驱动），25 格翻牌：事件 EEtype 1/5=战斗（翻开后 status=3 待战，
 * 战斗结算 S20605 op=2），2=卦象 3=天眼 4=卦币（翻开直接得），6=传送门（status=2 可见，
 * 点击走 op=3 进下一层）。状态 EGtype: 1未翻 2已透视 3已翻待战 4完成。
 * 卦币（trigrams_money, 伪道具 80）是探索商店货币；S20607 天眼透视；S20609 重置
 * （1难度 2回第一层消耗 item 79 3刷新本层）；S20612/20613 探索商店；S20610/20611 排行
 * （局域网只有自己，奖励档位借 `kf_arena_data.rank`）；S20614 卦象属性（空态）。
 *
 * ## 副本辅助查询（实际四国挑战11020由dungeon.ts结算）
 *
 * | 协议 | 功能 | Python |
 * |---|---|---|
 * | 11008 | 实际九州特权状态 | `dungeon_active` |
 * | 11015/11022 | 真实最低战力及本人通关录像 | `dungeon_record/2` |
 *
 * 存档 `role_module['elr']`（与 Python `role['elr']` 同形）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import { NProto } from '../../../protocol/consts.ts';
import type { Player } from '../../../player.ts';
import { enemySnapshot, grantPairsCtx, itemCount, newGrantAcc, npcHeroes, popupPairs, removeItems, seededRandom, seededShuffle, selfFc } from './util.ts';
import { getHeroes } from '../hero.ts';
import { clearInfo } from '../../services/dungeonRecords.ts';
import { hasPrivilege, PRIVILEGE } from '../recharge.ts';
import {assertElrShopState} from '../../services/elrShopStateValidation.ts';
import {assertBagProgressState} from '../../services/welfareValidation.ts';
import {previewPlayer} from '../../services/previewPlayer.ts';
import {ActivityRequestRejected} from '../../services/activityCommonState.ts';

const ELR_CELLS = 25; // 5×5 翻格盘
const ELR_GATE = 6; // EEtype.eType6 传送门
const ELR_FIGHT_TYPES = [1, 5] as const; // 普通怪/精英怪（翻开后待战）
const ELR_RESET_BID = 79; // 重置层数消耗道具（客户端 sLessTips 用 79）
const ELR_MONEY_BID = 80; // 卦币伪道具（PropsConst.BASE_ID_ELRS）

/** 通关奖励三选一（award_type）与宝箱预览, 本服固定（Python `ELR_AWARD_TYPES`） */
const ELR_AWARD_TYPES = [
  { type: 0, base_id: 1000050, num: 10 }, // 进阶丹
  { type: 1, base_id: 1000420, num: 50 }, // 龙魂
  { type: 2, base_id: 2000064, num: 5 }, // 小武将经验包
];
const ELR_NEXT_AWARDS = [{ base_id: 1000050, num: 10 }];
/** 探索商店货架（卦币计价, Python `ELR_SHOP`） */
const ELR_SHOP = [
  { shop_id: 1, cost_num: 100, gain_bid: 1000050, gain_num: 10, min_lev: 50, buy_layer: 1, limit_num: 5 },
  { shop_id: 2, cost_num: 200, gain_bid: 1000420, gain_num: 20, min_lev: 50, buy_layer: 2, limit_num: 5 },
  { shop_id: 3, cost_num: 500, gain_bid: 2000065, gain_num: 2, min_lev: 50, buy_layer: 3, limit_num: 3 },
];

interface ElrCell {
  event_type: number;
  status: number;
}

export interface ElrSave {
  layer: number;
  diff: number;
  set_mod: number;
  set_award: number;
  award_sel: number;
  tri: number; // 当前卦象数
  had: number; // 累计卦象数
  eyes: number; // 天眼数
  money: number; // 卦币
  gualing: number; // 卦灵
  shop: Record<string, number>;
  total: number; // 累计通关层数（排行口径）
  cells: ElrCell[];
}

/** 下周一 0 点（Python `_elr_end_time`） */
function elrEndTime(): number {
  const d = new Date();
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  const wday = d.getDay() === 0 ? 7 : d.getDay();
  return Math.trunc(dayStart + (7 - wday) * 86400);
}

/** 存档访问 + 初始生成（Python `_elr`） */
export function getElr(ctx: GameContext, player: Player): ElrSave {
  assertElrShopState(player);
  const elr = player.get<ElrSave>('elr', () => ({ layer: 1, cells: [] }) as unknown as ElrSave);
  elr.layer ??= 1;
  elr.diff ??= 0;
  elr.set_mod ??= 0;
  elr.set_award ??= 0;
  elr.award_sel ??= 0;
  elr.tri ??= 0;
  elr.had ??= 0;
  elr.eyes ??= 2;
  elr.money ??= 0;
  elr.gualing ??= 0;
  elr.shop ??= {};
  elr.total ??= 0;
  if (!elr.cells || elr.cells.length === 0) {
    genCells(elr);
    player.markDirty('elr');
  }
  return elr;
}

/** 生成一层格子: 1 传送门(可见) + 4 普通怪 + 2 精英 + 6 卦象 + 4 天眼 + 8 卦币（Python `_elr_gen`） */
function genCells(elr: ElrSave): void {
  const types = [ELR_GATE, ...Array(4).fill(1), ...Array(2).fill(5), ...Array(6).fill(2), ...Array(4).fill(3), ...Array(8).fill(4)];
  const rnd = seededRandom(elr.layer * 131 + elr.diff * 17);
  const shuffled = seededShuffle(types, rnd);
  elr.cells = shuffled.map((t) => ({ event_type: t, status: t === ELR_GATE ? 2 : 1 }));
}

function numsProto(elr: ElrSave): Record<string, unknown> {
  return {
    trigrams_num: elr.tri,
    eyes_num: elr.eyes,
    gualing_num: elr.gualing,
    trigrams_money: elr.money,
    had_trigrams_num: elr.had,
  };
}

function cellsProto(elr: ElrSave): Record<string, unknown>[] {
  return elr.cells.map((c, i) => ({ index: i + 1, event_type: c.event_type, status: c.status }));
}

export class ElrModule implements GameModule {
  readonly name = 'elr';

  register(reg: ModuleRegistrar): void {
    const base = reg;
    reg = {on: (cmd, handler) => base.on(cmd, ctx => {
      const player = ctx.session.player;
      if (![NProto.S20603, NProto.S20604, NProto.S20605, NProto.S20607].includes(cmd) || !player) return handler(ctx);
      const session = Object.create(ctx.session);
      session.send = (response: number, payload: Record<string, unknown>) => {
        const saved = structuredClone(payload);
        if (response === cmd && saved.res === 0) throw new ActivityRequestRejected(saved);
        player.afterCommit(() => ctx.session.send(response, saved));
      };
      try {
        assertElrShopState(player);
        assertBagProgressState(player,ctx.world.deps.data);
        player.commitMutation(() => handler({...ctx, session, reply: session.send}));
      } catch (error) {
        ctx.world.log.error('幻境格子结算保留原档: ' + String(error));
        ctx.session.send(cmd, error instanceof ActivityRequestRejected ? error.payload : {
          res: 0, msg: '幻境进度或保存异常，请重试或联系管理员修复',
          index: Number(ctx.data.index ?? 0), op_type: Number(ctx.data.op_type ?? 0),
        });
      }
    })};
    // 幻境探索
    reg.on(NProto.S20601, (ctx) => this.onBase(ctx));
    reg.on(NProto.S20603, (ctx) => this.onSetDiff(ctx));
    reg.on(NProto.S20604, (ctx) => this.onSelectAward(ctx));
    reg.on(NProto.S20605, (ctx) => this.onGridOp(ctx));
    reg.on(NProto.S20607, (ctx) => this.onUseEye(ctx));
    reg.on(NProto.S20608, (ctx) => this.onEnemyInfo(ctx));
    reg.on(NProto.S20609, (ctx) => this.onReset(ctx));
    reg.on(NProto.S20610, (ctx) => this.onRank(ctx));
    reg.on(NProto.S20611, (ctx) => this.onRankAwards(ctx));
    reg.on(NProto.S20612, (ctx) => this.onShop(ctx));
    reg.on(NProto.S20613, (ctx) => this.onShopBuy(ctx));
    reg.on(NProto.S20614, (ctx) => this.onAttr(ctx));
    reg.on(NProto.S20615, (ctx) => this.onFinishView(ctx));
    // 副本辅助查询；11020只有DungeonModule注册。
    reg.on(NProto.S11008, (ctx) => this.onDungeonActive(ctx));
    reg.on(NProto.S11015, (ctx) => this.onMinFcRecord(ctx, NProto.R11015));
    reg.on(NProto.S11022, (ctx) => this.onMinFcRecord(ctx, NProto.R11022));
  }

  /* ============================ 幻境探索 ============================ */

  private onBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    ctx.session.send(NProto.R20601, {
      max_galing_num: 10,
      gualing_num: elr.gualing,
      end_time: elrEndTime(),
      layer: elr.layer,
      is_activity_open: 1,
      is_set_mod: elr.set_mod,
      is_set_award: elr.set_award,
      diff: elr.diff,
      event_list: cellsProto(elr),
      trigrams_num: elr.tri,
      eyes_num: elr.eyes,
      trigrams_money: elr.money,
      reset_diff_cost: 50,
      reset_layer_bid: ELR_RESET_BID,
      reset_layer_num: itemCount(player, ELR_RESET_BID),
      award_type: ELR_AWARD_TYPES,
      next_layer: Math.min(elr.layer + 1, 255),
      cur_box_award: elr.had,
      next_box_award: elr.had + 20,
      next_award_list: ELR_NEXT_AWARDS,
      had_trigrams_num: elr.had,
      layer_trigrams_num: 6,
    });
  }

  /** 局部格子刷新（R20606）+ 数值同步（R20602）（Python `_elr_push_cells`） */
  private pushCells(ctx: GameContext, elr: ElrSave, changed?: Set<number>): void {
    const eventList = elr.cells
      .map((c, i) => ({ index: i + 1, event_type: c.event_type, status: c.status }))
      .filter((c) => changed === undefined || changed.has(c.index));
    ctx.session.send(NProto.R20602, { gualing_num: elr.gualing, max_galing_num: 10, ...numsProto(elr) });
    // The original grid renderer reads these counters from the preceding resource update.
    ctx.session.send(NProto.R20606, { layer: elr.layer, event_list: eventList });
  }

  /** 选择难度 (0 普通 / 1 困难) */
  private onSetDiff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const diff = Math.trunc(Number(ctx.data.diff ?? 0)) ? 1 : 0;
    elr.diff = diff;
    elr.set_mod = 1;
    genCells(elr);
    player.markDirty('elr');
    ctx.session.send(NProto.R20603, { res: 1, msg: '', diff });
    this.pushCells(ctx, elr);
    this.onBase(ctx);
  }

  /** 选择通关奖励类型 (award_type 三选一) */
  private onSelectAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const sel = Math.trunc(Number(ctx.data.select_award ?? 0));
    if (!ELR_AWARD_TYPES.some((a) => a.type === sel)) {
      ctx.session.send(NProto.R20604, { res: 0, msg: '奖励类型不存在', select_award: sel });
      return;
    }
    elr.award_sel = sel;
    elr.set_award = 1;
    player.markDirty('elr');
    ctx.session.send(NProto.R20604, { res: 1, msg: '', select_award: sel });
    this.onBase(ctx);
  }

  /**
   * 格子操作 (EOtype): 1翻开 2战斗结算 3进下一层。
   * 奖励格翻开直接发（卦象+1/天眼+1/卦币+20）；战斗格翻开转 status=3 待战；
   * 传送门 op=3 无条件进下一层（每层通关发所选奖励）。
   */
  private onGridOp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const op = Math.trunc(Number(ctx.data.op_type ?? 0));
    let res = 1;
    let msg = '';
    const changed = new Set<number>();
    if (op === 3) {
      const gate = elr.cells.find((c) => c.event_type === ELR_GATE);
      if (!gate) {
        res = 0;
        msg = '本层没有传送门';
      } else {
        if (elr.total >= 0x7fffffff) throw Error('幻境累计通层已达协议上限');
        gate.status = 4;
        elr.layer = Math.min(elr.layer + 1, 255);
        elr.total += 1;
        if (elr.set_award) {
          const aw = ELR_AWARD_TYPES.find((a) => a.type === elr.award_sel)!;
          const acc = newGrantAcc();
          grantPairsCtx(ctx, player, [{ base_id: aw.base_id, num: aw.num }], acc);
          if (acc.rewards.size > 0) {
            ctx.session.send(17021, { notice_type: 5, list: [...acc.rewards.entries()].map(([base_id, num]) => ({ base_id, num })) });
          }
        }
        genCells(elr);
        player.markDirty('elr');
        ctx.session.send(NProto.R20605, { res, msg, index: idx, op_type: op });
        this.pushCells(ctx, elr);
        this.onBase(ctx);
        return;
      }
    } else if (idx < 1 || idx > elr.cells.length) {
      res = 0;
      msg = '格子不存在';
    } else {
      const cell = elr.cells[idx - 1];
      const et = cell.event_type;
      if (op === 1) {
        if ((cell.status !== 1 && cell.status !== 2) || et === ELR_GATE) {
          res = 0;
          msg = '格子不可翻开';
        } else if ((ELR_FIGHT_TYPES as readonly number[]).includes(et)) {
          cell.status = 3; // 已翻待战
          changed.add(idx);
        } else {
          // 奖励格: 卦象+1 / 天眼+1 / 卦币+20
          if (et === 2) {
            elr.tri += 1;
            elr.had += 1;
          } else if (et === 3) {
            elr.eyes += 1;
          } else {
            elr.money += 20;
          }
          cell.status = 4;
          changed.add(idx);
        }
      } else if (op === 2) {
        if (cell.status !== 3 || !(ELR_FIGHT_TYPES as readonly number[]).includes(et)) {
          res = 0;
          msg = '战斗事件状态错误';
        } else {
          // 简化判胜: 卦币+30 卦灵+1
          elr.money += 30;
          elr.gualing += 1;
          cell.status = 4;
          changed.add(idx);
        }
      } else {
        res = 0;
        msg = '未知操作';
      }
    }
    if (res) player.markDirty('elr');
    ctx.session.send(NProto.R20605, { res, msg, index: idx, op_type: op });
    if (changed.size > 0) {
      this.pushCells(ctx, elr, changed);
      // Current/next box labels come only from the original full-page packet.
      if (op === 1 && elr.cells[idx - 1].event_type === 2) this.onBase(ctx);
    }
  }

  /** 天眼: 随机透视一个未翻格子 (status 1→2) */
  private onUseEye(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    if (elr.eyes <= 0) {
      ctx.session.send(NProto.R20607, { res: 0, msg: '天眼数量不足' });
      return;
    }
    const covered = elr.cells.map((c, i) => (c.status === 1 ? i + 1 : 0)).filter((x) => x > 0);
    if (covered.length === 0) {
      ctx.session.send(NProto.R20607, { res: 0, msg: '没有可透视的格子' });
      return;
    }
    const pick = covered[Math.floor(Math.random() * covered.length)];
    elr.eyes -= 1;
    elr.cells[pick - 1].status = 2;
    player.markDirty('elr');
    ctx.session.send(NProto.R20607, { res: 1, msg: '' });
    this.pushCells(ctx, elr, new Set([pick]));
  }

  /** 战斗格敌方信息 + 击杀奖励预览 */
  private onEnemyInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const lev = 50 + 10 * elr.layer + (elr.diff ? 20 : 0);
    const isElite = idx >= 1 && idx <= elr.cells.length && elr.cells[idx - 1].event_type === 5;
    const n = isElite ? 3 : 2;
    const enemies = npcHeroes(ctx.world.deps.data, elr.layer * 100 + idx + elr.diff, n, lev);
    const snaps = enemies.map((h) => enemySnapshot(ctx.world.deps.data, h));
    ctx.session.send(NProto.R20608, {
      index: idx,
      role_id: 0,
      role_name: '幻境守卫',
      role_fc: snaps.reduce((a, x) => a + Number(x.fc ?? 0), 0),
      role_lev: lev,
      role_looks: [],
      enemy_hero_list: snaps,
      award_list: [{ base_id: ELR_MONEY_BID, num: 30 }],
    });
  }

  /** 重置 (ERtype): 1重选难度 2回第一层 (消耗 item 79) 3刷新本层 */
  private onReset(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const rt = Math.trunc(Number(ctx.data.reset_type ?? 0));
    let res = 1;
    let msg = '';
    if (rt === 1) {
      elr.set_mod = 0;
      elr.diff = 0;
      genCells(elr);
    } else if (rt === 2) {
      if (!removeItems(player, ELR_RESET_BID, 1)) {
        res = 0;
        msg = '重置道具不足';
      } else {
        elr.layer = 1;
        genCells(elr);
      }
    } else if (rt === 3) {
      genCells(elr);
    } else {
      res = 0;
      msg = '未知重置类型';
    }
    if (res) {
      player.markDirty('elr');
      this.onBase(ctx);
    }
    ctx.session.send(NProto.R20609, { res, msg });
  }

  /** 探索排行: 局域网只有自己 */
  private onRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const fc = selfFc(ctx.world.deps.data, player);
    ctx.session.send(NProto.R20610, {
      my_rank: elr.total > 0 ? 1 : 0,
      my_fc: fc,
      my_layer: elr.total,
      my_name: player.name,
      my_lev: player.lev,
      my_looks: [],
      rank_list:
        elr.total > 0
          ? [{ rank: 1, id: player.rid, name: player.name, lev: player.lev, zone_id: 1, fc, layer: elr.total, looks: [] }]
          : [],
    });
  }

  /** 排行奖励预览: 借 kf_arena_data.rank 档位展示（Python 同款借用） */
  private onRankAwards(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    const rows = Object.values(ctx.world.deps.data.sheet<{ low?: unknown; up?: unknown; award?: unknown }>('kf_arena_data', 'rank')).sort((a, b) => Number(a.low ?? 0) - Number(b.low ?? 0));
    const awardOf = (raw: unknown): { base_id: number; num: number }[] => {
      const out: { base_id: number; num: number }[] = [];
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
      for (const d of Object.values(raw as Record<string, unknown>)) {
        if (d === null || typeof d !== 'object') continue;
        const o = d as Record<string, unknown>;
        if (o.type !== undefined && o.type !== 'gain') continue;
        const num = Math.trunc(Number(o.num ?? 0));
        if (num <= 0) continue;
        out.push({ base_id: Math.trunc(Number(o.base_id ?? 0)), num });
      }
      return out;
    };
    ctx.session.send(NProto.R20611, {
      my_rank: elr.total > 0 ? 1 : 0,
      rank_list: rows.slice(0, 10).map((r) => ({
        rank_min: Number(r.low ?? 0),
        rank_max: Number(r.up ?? 0),
        award_list: awardOf(r.award),
      })),
    });
  }

  /** 探索商店货架: 卦币计价, limit_num 为本轮限购 */
  private onShop(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try {
    assertElrShopState(player);
      const elr = getElr(ctx, previewPlayer(player));
      ctx.session.send(NProto.R20612, {
        end_time: elrEndTime(),
        status: 1,
        buy_list: ELR_SHOP.map((e) => ({
          shop_id: e.shop_id,
          cost_bid: ELR_MONEY_BID,
          cost_num: e.cost_num,
          gain_bid: e.gain_bid,
          gain_num: e.gain_num,
          min_lev: e.min_lev,
          buy_layer: e.buy_layer,
          limit_num: e.limit_num,
          limit_type: 0,
          had_num: elr.shop[String(e.shop_id)] ?? 0,
        })),
      });
    } catch (error) {
      ctx.world.log.error('幻境商店查询保留异常存档: '+String(error));
      ctx.session.send(NProto.R20612,{end_time:0,status:0,buy_list:[]});
    }
  }

  /** 购买探索商店商品: 扣卦币, R20613.num 回已购总数 */
  private onShopBuy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const sid = Number(ctx.data.shop_id ?? 0);
    const num = Number(ctx.data.num ?? 1);
    const reply = (res: number,msg: string,had = 0) => ctx.session.send(NProto.R20613,{res,msg,shop_id:Number.isSafeInteger(sid)&&sid>0&&sid<=0x7fffffff?sid:0,num:had});
    if (!Number.isSafeInteger(sid) || sid <= 0 || sid > 0x7fffffff || !Number.isSafeInteger(num) || num <= 0 || num > 0x7fffffff) return reply(0,'购买参数无效');
    try {
    assertElrShopState(player);
      const elr = getElr(ctx,previewPlayer(player));
      const ent = ELR_SHOP.find((e) => e.shop_id === sid);
      const had = elr.shop[String(sid)] ?? 0;
      if (!ent) return reply(0,'商品不存在',had);
      if (player.lev < ent.min_lev) return reply(0,`角色${ent.min_lev}级可购买`,had);
      if (elr.layer < ent.buy_layer) return reply(0,`探索到第${ent.buy_layer}层可购买`,had);
      if (had + num > ent.limit_num) return reply(0,'购买数量已达上限',had);
      if (elr.money < ent.cost_num * num) return reply(0,'卦币不足',had);
      assertBagProgressState(player,ctx.world.deps.data);
      player.commitMutation(()=>{
        const current=getElr(ctx,player);
        current.money -= ent.cost_num * num;
        current.shop[String(sid)] = had + num;
        const acc = newGrantAcc();
        grantPairsCtx(ctx, player, [{ base_id: ent.gain_bid, num: ent.gain_num * num }], acc);
        if (acc.rewards.size > 0) {
          const payload={notice_type:5,list:[...acc.rewards.entries()].map(([base_id,num2])=>({base_id,num:num2}))};
          player.afterCommit(()=>ctx.session.send(17021,payload));
        }
        player.markDirty('elr');
        player.afterCommit(()=>this.pushCells(ctx,current,new Set()));
        player.afterCommit(()=>reply(1,'',had+num));
      });
    } catch (error) {
      ctx.world.log.error('幻境商店购买保存失败: '+String(error));
      reply(0,'幻境商店存档或保存异常，请重试或联系管理员修复');
    }
  }

  /** 卦象属性: 卦象加成未实现, 回空描述 */
  private onAttr(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const elr = getElr(ctx, player);
    ctx.session.send(NProto.R20614, { trigrams_num: elr.tri, base_attr: [], ext_attr: [] });
  }

  /** 打开结算预览界面: 客户端只负责弹窗, 回空包即可 */
  private onFinishView(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R20615, {});
  }

  /* ============================ 四国之路补漏（dungeon.ts 未覆盖） ============================ */

  /** 原生用这个开关决定是否显示额外两次，必须与实际拥有的特权一致。 */
  private onDungeonActive(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R11008, { is_active: hasPrivilege(player, PRIVILEGE.jiuzhou) ? 1 : 0 });
  }

  /** Actual successful battle snapshots; unplayed stages have no record or fighting capacity. */
  private onMinFcRecord(ctx: GameContext, cmd: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Math.trunc(Number(ctx.data.dungeon_id ?? 0));
    ctx.session.send(cmd, { dungeon_id: id, ...clearInfo(ctx, 'dungeon', id) });
  }

}
