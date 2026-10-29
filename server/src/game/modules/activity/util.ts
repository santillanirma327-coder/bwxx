/**
 * 活动系统共享工具（MIGRATE-3.3）—— Python `misc.py`/`activity.py` 顶部辅助函数的 TS 等价。
 *
 * | Python | 这里 |
 * |---|---|
 * | `_npc_heroes(seed, n, lev)` | `npcHeroes`（确定性生成，不落玩家存档） |
 * | `_enemy_snapshot(h)` | `enemySnapshot`（R20206/R20608 的 `enemy_hero_list` 行） |
 * | `_gain_display(cluster)` | `gainDisplay`（gain 描述符 → `{base_id,num}`，货币映射伪道具图标） |
 * | `_grant/_push_all` | `grantPairs` + `pushAll`（武将走 addHero→R20000，道具入包→R17001，奖励汇总 R17021 notice_type=5） |
 * | `_roll_weighted` / `_pct` | `rollWeighted` / `pctOf` |
 * | `_remove_items` / `_item_count` | `countItem` / `removeItem`（item.ts 同名） |
 */
import type { GameContext } from '../../types.ts';
import type { Player } from '../../player.ts';
import type { GameData } from '../../../data/configLoader.ts';
import { addItem, countItem, removeItem } from '../../services/item.ts';
import { resourceLabelOfItem, RES_ITEM_BASE_ID } from '../../services/attrs.ts';
import { addByLabel, getByLabel } from '../../services/wallet.ts';
import { addHero, createHero, getHeroes, HeroModule, type HeroEntity, heroCapacity} from '../hero.ts';
import { heroAttrs, heroFightCapacity } from '../../services/fighting.ts';
import { pushGainPopup, costByDesc } from '../../services/rewards.ts';

/** label -> 资源伪道具 base_id（Python `bag.RES_ITEM_ID`；TS 端 `resourceLabelOfItem` 反向表） */
function labelToResItem(label: string): number {
  for (const [bid, l] of Object.entries(RES_ITEM_BASE_ID)) {
    if (l === label) return Number(bid);
  }
  return 0;
}

/** '8.87%' -> 8.87（Python `_pct`） */
export function pctOf(prob: unknown): number {
  const n = Number(String(prob ?? '').replace('%', ''));
  return Number.isFinite(n) ? n : 0;
}

/** gain 描述符簇 -> [{base_id,num}] 展示列表（货币映射成伪道具图标，Python `_gain_display`） */
export function gainDisplay(raw: unknown): { base_id: number; num: number }[] {
  const out: { base_id: number; num: number }[] = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const d of Object.values(raw as Record<string, unknown>)) {
    if (d === null || typeof d !== 'object') continue;
    const o = d as Record<string, unknown>;
    if (o.type !== undefined && o.type !== 'gain') continue;
    const label = String(o.label ?? '');
    const num = Math.trunc(Number(o.num ?? 0));
    if (!label || num <= 0) continue;
    if (label === 'item') {
      const bid = Math.trunc(Number(o.base_id ?? 0));
      if (bid) out.push({ base_id: bid, num });
    } else {
      const bid = labelToResItem(label);
      if (bid) out.push({ base_id: bid, num });
    }
  }
  return out;
}

/** loss 描述符取 (base_id, num)（Python `_loss_num`） */
export function lossNum(raw: unknown, key: string): { bid: number; num: number } {
  const cluster = (raw as Record<string, unknown> | undefined)?.[key];
  if (cluster !== null && typeof cluster === 'object' && !Array.isArray(cluster)) {
    for (const d of Object.values(cluster as Record<string, unknown>)) {
      if (d !== null && typeof d === 'object' && (d as Record<string, unknown>).type === 'loss') {
        const o = d as Record<string, unknown>;
        return { bid: Math.trunc(Number(o.base_id ?? 0)), num: Math.trunc(Number(o.num ?? 0)) };
      }
    }
  }
  return { bid: 0, num: 0 };
}

/** 按权重抽一行（Python `_roll_weighted`） */
export function rollWeighted<T>(rows: T[], weightOf: (r: T) => number): T | undefined {
  let total = 0;
  for (const r of rows) total += weightOf(r);
  if (total <= 0) return undefined;
  let roll = Math.random() * total;
  for (const r of rows) {
    roll -= weightOf(r);
    if (roll <= 0) return r;
  }
  return rows[rows.length - 1];
}

/** 确定性伪随机（Python `random.Random(seed)` 的替代：同一 seed 稳定） */
export function seededRandom(seed: number): () => number {
  let s = Math.trunc(seed) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** 洗牌（Fisher-Yates，确定性） */
export function seededShuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ------------------------- NPC 武将（Python `_npc_heroes`/`_enemy_snapshot`） ------------------------- */

const NPC_ID_BASE = 500000000;

/** 非隐藏、阵营 1~4 的武将池（确定性取池） */
function npcPool(data: GameData): number[] {
  const out: number[] = [];
  for (const [bid, b] of Object.entries(data.sheet<Record<string, Record<string, unknown>>>('hero_data', 'heroBase'))) {
    if (!b || b.is_hidden) continue;
    const realm = Math.trunc(Number(b.realm ?? 0));
    if (realm >= 1 && realm <= 4) out.push(Number(bid));
  }
  return out.sort((a, b) => a - b);
}

export interface NpcHero extends HeroEntity {
  npcName: string;
  npcRealm: number;
  npcCareer: number;
}

/** 确定性生成 n 个 NPC 武将实体（不落玩家存档，Python `_npc_heroes`） */
export function npcHeroes(data: GameData, seed: number, n: number, lev: number): NpcHero[] {
  const pool = npcPool(data);
  if (pool.length === 0) return [];
  const rnd = seededRandom(seed);
  // 确定性取 n 个不重复的
  const idx = new Set<number>();
  while (idx.size < Math.min(n, pool.length)) idx.add(Math.floor(rnd() * pool.length));
  const out: NpcHero[] = [];
  let i = 0;
  for (const k of [...idx].sort((a, b) => a - b)) {
    const bid = pool[k % pool.length];
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', bid) ?? {};
    const h = createHero(bid, NPC_ID_BASE + (Math.abs(Math.trunc(seed)) % 1000) * 10 + i, Math.max(1, Math.trunc(lev)), 5);
    out.push({
      ...h,
      npcName: String(base.name ?? ''),
      npcRealm: Math.trunc(Number(base.realm ?? 0)),
      npcCareer: Math.trunc(Number(base.career ?? 0)),
    });
    i++;
  }
  return out;
}

/** R20206/R20608 `enemy_hero_list` 快照（Python `_enemy_snapshot`） */
export function enemySnapshot(data: GameData, h: NpcHero): Record<string, unknown> {
  const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', h.base_id) ?? {};
  const attrs = heroAttrs(data, { ...h }, base);
  let hp = 10000;
  for (const [k, v] of attrs) if (k === 11) hp = Math.trunc(v);
  if (hp <= 0) hp = 10000;
  return {
    id: h.id,
    base_id: h.base_id,
    realm: h.npcRealm,
    career: h.npcCareer,
    name: h.npcName,
    lev: h.lev,
    stage: h.stage,
    star: h.star,
    fc: heroFightCapacity(data, { ...h }, base),
    hp,
    hp_max: hp,
    skin_id: h.skin_id,
    wake_lev: h.wake_lev,
  };
}

/** 玩家最高武将战力（Python `_self_fc`） */
export function selfFc(data: GameData, player: Player): number {
  let fc = 0;
  for (const h of getHeroes(player).heroes) {
    fc = Math.max(fc, heroFightCapacity(data, { ...h }, data.record('hero_data', 'heroBase', Number(h.base_id))));
  }
  return fc;
}

/* ------------------------- 发奖（Python `_grant`/`_push_all`） ------------------------- */

export interface GrantAcc {
  /** 新武将（发完走 `new HeroModule().pushList`） */
  heroes: number;
  /** 背包/钱包是否变动 */
  changed: boolean;
  /** R17021 汇总 base_id -> num（武将记 1） */
  rewards: Map<number, number>;
}

export function newGrantAcc(): GrantAcc {
  return { heroes: 0, changed: false, rewards: new Map() };
}

/** 发放 [(base_id,num)]：资源伪道具进钱包、heroBase 里的 id 发整将、其余入包（Python `_grant`） */
export function grantPairs(player: Player, pairs: readonly { base_id: number; num: number }[], acc: GrantAcc): void {
  for (const p of pairs ?? []) {
    const bid = Math.trunc(Number(p?.base_id ?? 0));
    const num = Math.trunc(Number(p?.num ?? 0));
    if (!bid || num <= 0) continue;
    if (resourceLabelOfItem(bid)) {
      addByLabel(player, resourceLabelOfItem(bid)!, num);
      acc.changed = true;
      acc.rewards.set(bid, (acc.rewards.get(bid) ?? 0) + num);
      continue;
    }
    // heroBase 里的 id = 武将
    if (playerHasHeroBase(player, bid)) {
      if (addHero(player, bid, 1, 5)) acc.heroes += 1;
      acc.rewards.set(bid, 1);
      continue;
    }
    addItem(player, bid, num);
    acc.changed = true;
    acc.rewards.set(bid, (acc.rewards.get(bid) ?? 0) + num);
  }
}

function playerHasHeroBase(player: Player, bid: number): boolean {
  // 这里没有 data 引用，用「非资源 + 数值在 heroBase 常见区间」不可靠 —— 改为由调用方传 data 判定。
  // 简化：活动发将的 base_id 一定在 heroBase 表里，用 bag/hero 表区分交给 grantPairsCtx。
  void player;
  void bid;
  return false;
}

/** 带配置表的发奖（能识别武将）—— 活动模块统一走这个 */
export function grantPairsCtx(ctx: GameContext, player: Player, pairs: readonly { base_id: number; num: number }[], acc: GrantAcc): void {
  for (const p of pairs ?? []) {
    const bid = Math.trunc(Number(p?.base_id ?? 0));
    const num = Math.trunc(Number(p?.num ?? 0));
    if (!bid || num <= 0) continue;
    const label = resourceLabelOfItem(bid);
    if (label) {
      addByLabel(player, label, num);
      acc.changed = true;
      acc.rewards.set(bid, (acc.rewards.get(bid) ?? 0) + num);
      continue;
    }
    // Item IDs overlap heroBase IDs: configured item_data rewards are fragments, never implicit full heroes.
    const isHero = ctx.world.deps.data.record('item_data', 'get_data', bid) === undefined
      && ctx.world.deps.data.record('hero_data', 'heroBase', bid) !== undefined;
    if (isHero) {
      const heroes = getHeroes(player);
      if (heroes.heroes.length + num > heroCapacity(player)) throw new Error('武将背包空间不足');
      for (let i = 0; i < num; i++) {
        if (!addHero(player, bid, 1, 5)) throw new Error('武将奖励生成失败');
        acc.heroes += 1;
      }
      acc.rewards.set(bid, (acc.rewards.get(bid) ?? 0) + num);
      continue;
    }
    addItem(player, bid, num);
    acc.changed = true;
    acc.rewards.set(bid, (acc.rewards.get(bid) ?? 0) + num);
  }
}

/** 变动推送：新武将 R20000 / 货币 R12001(自动) / 奖励汇总 R17021 notice_type=5（Python `_push_all`） */
export function pushAll(ctx: GameContext, acc: GrantAcc): void {
  if (acc.heroes > 0) {
    try {
      new HeroModule().pushList(ctx.session);
    } catch {
      /* 推送失败不影响结果 */
    }
  }
  if (acc.rewards.size > 0) {
    ctx.session.send(17021, {
      notice_type: 5,
      list: [...acc.rewards.entries()].map(([base_id, num]) => ({ base_id, num })),
    });
  } else if (acc.changed) {
    // 只有资源/道具变动也弹一次汇总（钱包变更已由 wallet 监听推 R12011，这里只负责 17021）
    pushGainPopup(ctx.session, { items: [], assets: [] });
  }
}

/** 领奖类成功后的标准弹窗（Python `push_gain_popup(s, [...])`） */
export function popupPairs(ctx: GameContext, pairs: readonly { base_id: number; num: number }[]): void {
  pushGainPopup(ctx.session, {
    items: pairs.map((p) => ({ base_id: Number(p.base_id), num: Number(p.num) })),
    assets: [],
  });
}

/** 数道具（含背包，供活动扣道具） */
export function itemCount(player: Player, bid: number): number {
  const label = resourceLabelOfItem(bid);
  if (label) return getByLabel(player, label);
  return countItem(player, bid);
}

/** 扣道具（Python `_remove_items`） */
export function removeItems(player: Player, bid: number, num: number): boolean {
  if (resourceLabelOfItem(bid)) return costByDesc(player, { type: 'loss', label: 'item', base_id: bid, num });
  if (countItem(player, bid) < num) return false;
  return removeItem(player, bid, num);
}
