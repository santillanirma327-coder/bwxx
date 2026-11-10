/** artifactState: extracted domain helpers; protocol registration stays in modules/artifact.ts. */
import type { Player } from '../player.ts';
import type {GameData} from '../../data/configLoader.ts';
import type { GameContext } from '../types.ts';
import { countItem, getBag } from './item.ts';


/** 「搜寻神器礼包」特权每天额外送的免费搜寻次数（`privilege_data#1[74].desc`：每天增加 3 次） */
export const PRIVILEGE_ARTIFACT_FREE = 3;
/** GARsltSk._Image5=tubiao_2 plus language.chinese[10311]: 500 ingots per recycle. */
export const ARTIFACT_REBIRTH_GOLD = 500;

/**
 * 神器台子数量。
 *
 * god_animal_data#5 defines six positions unlocked at 80/80/100/120/140/160.
 * Send every position for rendering, and enforce unlocks on mutations.
 */
export const ARTIFACT_POS_MAX = 6;

export interface ArtifactProgress { lev?: number; star?: number; change_lev?: number }

export interface ArtifactSave {
  /** 今日已用免费次数 */
  free_used: number;
  /** 今日已用元宝次数 */
  buy_used: number;
  /** 免费次数下次回复时间（秒） */
  next_free_time: number;
  /** 特权是否激活（1 = 已激活） */
  active: number;
  /** 上次刷新的日期（YYYY-MM-DD，用于每日重置） */
  day: string;
  /** 已获得的神器（base_id -> 数量） */
  owned: Record<string, number>;
  /** 抽取次数统计 */
  total_draws: number;
  /**
   * ★★★ **上阵的神器**（`313xx` 那条链）—— 2026-10 补。
   *
   * 结构：`pos(1..6) -> { id: 神器 item_id, help_id: 助战神器 id }`。
   *
   * ## 为什么单独加这个字段
   *
   * 用户报「神器上阵不了」。查清后：**服务端从来没实现 `313xx`**（只定义了常量），
   * 而 `314xx`（神器搜寻抽奖）**已经会把神器发到 `owned`**
   * —— 也就是说"有神器，但客户端不知道"，`R31301.list` 恒为空 ⇒ 4 个台子全空。
   *
   * 客户端调用链（控制台实测抓到的协议号）：
   * ```
   * 打开面板 → send31301 → on31301: this.posLs = e.list        // [{pos,id,help_id}]
   * 点上阵   → send31307 {id, pos} → on31307                   // 把神器 id 放到 pos
   * ```
   */
  equips?: Record<string, { id: number; help_id: number } & ArtifactProgress>;
  /** Progress belongs to the artifact, including while it is unequipped. */
  progress?: Record<string, ArtifactProgress>;
  /** Explicitly activated collection entries, keyed by the configuration key. */
  handbook?: Record<string, boolean>;
}

export function todayKey(now = Date.now()): string {
  return new Date(now + 28800 * 1000).toISOString().slice(0, 10);
}

export function getArtifactSave(player: Player): ArtifactSave {
  const s = player.get<ArtifactSave>('artifact', () => ({
    free_used: 0,
    buy_used: 0,
    next_free_time: 0,
    active: 0,
    // Clockless combat read models have no daily actions; real Players always carry World.now.
    day: todayKey((player.now?.() ?? Math.floor(Date.now() / 1000)) * 1000),
    owned: {},
    total_draws: 0,
  }));
  /** ★ 老存档没有 `equips`（上阵的神器），必须兜底 */
  s.equips ??= {};
  s.progress ??= {};
  s.handbook ??= {};
  return s;
}

export function artifactProgressOf(save: ArtifactSave, id: number): ArtifactProgress {
  const out = { ...save.progress?.[String(id)] };
  for (const eq of Object.values(save.equips ?? {})) if (eq.id === id) {
    for (const key of ['lev', 'star', 'change_lev'] as const) {
      const value = Number(eq[key]);
      if (Number.isSafeInteger(value) && value >= 0) out[key] = Math.max(out[key] ?? 0, value);
    }
  }
  return out;
}

/** Legacy draws wrote both stores; those are mirrors, not two separate rewards. */
export function artifactCountOf(player: Player, id: number): number {
  const save = getArtifactSave(player);
  return Math.max(Number(save.owned[String(id)] ?? 0), countItem(player, id),
    Object.values(save.equips ?? {}).some(eq => eq.id === id) ? 1 : 0);
}

/** The native client stores relics in storage 4 and reads progress from exattr 5/6/13. */
export function artifactWarehouseItems(player: Player) {
  const save = getArtifactSave(player);
  const ids = new Set([...Object.keys(save.owned).map(Number), ...Object.values(save.equips ?? {}).map(eq => eq.id),
    ...getBag(player).items.map(it => it.base_id)]);
  return [...ids].filter(id => /^130[234]00[1-7]0$/.test(String(id)) && artifactCountOf(player, id) > 0).sort((a, b) => a - b).flatMap((id, pos) => {
    const progress = artifactProgressOf(save, id); const lev = Math.max(1, progress.lev ?? 1);
    const item = { id, old_id: 0, pos, base_id: id, bind: 1, quantity: 1, lev, color: Number(String(id)[3]),
      exattr: [[5, lev], [6, progress.star ?? 0], [13, progress.change_lev ?? 0]].map(([type, value]) => ({ type, target: 0, value, desc: '' })) };
    const spare = artifactCountOf(player, id) - 1;
    return [item, ...(spare > 0 ? [{ ...item, id: 500000000 + id, quantity: spare, lev: 1,
      exattr: [[5, 1], [6, 0], [13, 0]].map(([type, value]) => ({ type, target: 0, value, desc: '' })) }] : [])];
  });
}

export function rememberProgress(save: ArtifactSave, id: number): ArtifactProgress {
  return (save.progress ??= {})[String(id)] = artifactProgressOf(save, id);
}

/**
 * 全部神器的 id 集合。
 *
 * ## ★ 神器 id 是 `god_animal_data#1` 的 **key**（不是 `modelId`）
 *
 * 实测配置（11 行）：
 * ```
 * key=13020010 翠竹杖   modelId=1302001001
 * key=13020020 玄机伞   modelId=1302002001
 * key=13030010 焚海珠   key=13030020 芭蕉扇
 * key=13040010 炼妖壶 … key=13040070 盘古斧
 * ```
 * `god_animal_data#2`（羁绊图鉴）里的 `god_animal_id1/id2` 引用的**正是这些 key**
 * （如 `13020010 + 13020020 → 青竹碧伞`）—— 所以 key 才是神器 id，
 * `modelId` 只是**战斗模型资源号**。（我第一版误收 `modelId`，测试时才发现。）
 */
export function artifactIds(ctx: GameContext): Set<number> {
  const out = new Set<number>();
  const sheet = ctx.world.deps.data.sheet('god_animal_data', '1') as Record<string, unknown>;
  for (const k of Object.keys(sheet)) {
    const id = Number(k);
    if (id > 0) out.add(id);
  }
  return out;
}

/** 确定性伪随机（同一 seed 序列可重放，方便排查） */
export function rnd(seed: number): number {
  return ((seed * 1103515245 + 12345) >>> 0) / 4294967296;
}

export interface SearchRow {
  id: number;
  free_times: number;
  gold_times: number;
  god_animal_id: number;
  lev_min: number;
  lev_max: number;
  single_award?: unknown;
  multi_award?: unknown;
}

interface PoolRow {
  id: number;
  unique_id: number;
  award_type: number;
  award_title: string;
  item_id: number;
  number: number;
  prob: string;
}

/**
 * `item_data.get_data` 里神器碎片的 `group`。
 *
 * 实测：11 个碎片（翠竹杖碎片 `14020010` … 盘古斧碎片 `14040070`）的 `group` 都是 **14**。
 */
export const ARTIFACT_FRAGMENT_GROUP = 14;

/**
 * ★★★ **神器属性**（2026-10-04，战力 fc 目标）—— 之前 `artifact` 模块只有
 * "抽取 / 列表 / 穿戴 / 助战" 这套 UI 状态，**神器属性一点都没进 `heroAttrs()`/fc**
 * （grep 整个文件：没有 attrList / heroAttrs / attr_per）。这正是用户泛游面板里
 * 「算了神器等各方面的」那部分。
 *
 * ## 配置口径（`god_animal_data`）
 * - `#1`（11 行，键 = 神器 id）：`{name, modelId, max_lev: 200, …}`
 * - `#3`（900 行，**键 = `color * 1000 + lev`**）：每级属性 `attr`
 *   （`2001` = color2/lev1；高等级单条可到 **1,023,200 生命** —— "百万级"来源之一）
 * - `#2`（16 行，羁绊图鉴）：激活后持久加成，集齐只开放激活入口
 * - `#4` / `#10`：升星/协阵attr_per万分比与固定属性已接入
 *
 * ## 神器 color 从哪来
 * 神器 id 形如 `13020010`（`130` + **color** + 序号），第 4 位就是 color：
 * `13020010 → 2`、`13030010 → 3`，与 `#3` 的键前缀（`2xxx` / `3xxx`）一致。
 */
/** Matches GACtrl.getLvAttrLs: base + level, then star bonus, then help bonus. */
export function artifactStatsOf(data: GameData, save: ArtifactSave, id: number, helpId = 0): Record<string, number> {
  const base = data.record<{ base_attr?: Record<string, unknown>; max_lev: number; change_max_lev: number; can_change: number }>('god_animal_data', '1', id);
  if (!base) return {};
  const progress = artifactProgressOf(save, id);
  const transformed = !!(progress.change_lev && base.can_change);
  const color = Number(String(id)[3]);
  const lev = Math.max(1, Math.min(transformed ? base.change_max_lev : base.max_lev, progress.lev ?? 1));
  const star = Math.max(0, Math.min(transformed ? 7 : 5, progress.star ?? 0));
  const level = data.record<{ attr?: Record<string, unknown> }>('god_animal_data', '3', color * 1000 + lev);
  const starPct = Number(data.record<{ attr_per?: number }>('god_animal_data', '4', color * 100 + star)?.attr_per ?? 0);
  const changePct = transformed ? Number(data.record<{ attr_per: number }>('god_animal_data', '9', 1)?.attr_per ?? 0) : 0;
  const helpStar = Math.min(7, Math.max(0, artifactProgressOf(save, helpId).star ?? 0));
  const helpPct = helpId && helpId !== id && (Number(save.owned[String(helpId)]) > 0 || Object.values(save.equips ?? {}).some(eq => eq.id === helpId))
    ? Number(data.record<{ attr_per?: number }>('god_animal_data', '10', Number(String(helpId)[3]) * 100 + helpStar)?.attr_per ?? 0) : 0;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(base.base_attr ?? {})) {
    const raw = Number(value) + Number(level?.attr?.[key] ?? 0);
    const starred = raw + Math.floor(raw * starPct / 10000) + Math.floor(raw * changePct / 10000);
    out[key] = Math.floor(starred + starred * helpPct / 10000);
  }
  return out;
}

export function equippedArtifactsOf(data: GameData, player: Player) {
  const save = getArtifactSave(player); const used = new Set<number>();
  return Object.entries(save.equips ?? {}).sort(([a], [b]) => Number(a) - Number(b)).flatMap(([key, eq]) => {
    const pos = Number(key); const base = data.record<{ name?: string; can_change: number }>('god_animal_data', '1', eq.id);
    const unlock = data.record<{ role_lv?: number }>('god_animal_data', '5', pos);
    if (!Number.isInteger(pos) || !base || !unlock || player.row.lev < Number(unlock.role_lv) || used.has(eq.id)) return [];
    used.add(eq.id); const progress = artifactProgressOf(save, eq.id);
    const transformed = !!(progress.change_lev && base.can_change);
    const star = Math.min(transformed ? 7 : 5, Math.max(0, progress.star ?? 0));
    const skill = data.record<{ skill_id?: number }>('god_animal_data', '6', eq.id * 100 + star);
    return [{ id: pos, base_id: eq.id, name: base.name ?? '', lev: Math.max(1, progress.lev ?? 1), star,
      color: Number(String(eq.id)[3]), change_lev: transformed ? 1 : 0, skill_id: Number(skill?.skill_id ?? 0),
      attrs: artifactStatsOf(data, save, eq.id, eq.help_id) }];
  });
}

export function artifactAttrOf(data: GameData, player: Player): Record<string, number> {
  const out: Record<string, number> = {};
  const merge = (raw: unknown): void => {
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const val = Number(v);
      if (!Number.isFinite(val) || val === 0) continue;
      out[k] = (out[k] ?? 0) + val;
    }
  };
  const save = getArtifactSave(player);
  /** Native showGAAdtnUi: heroes each receive floor(20% of the aggregate / 6).
   * Artifact actors retain their full own attack; collection bonuses are separate. */
  const aggregate: Record<string, number> = {};
  const accumulate = (raw: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(raw)) if (Number.isFinite(Number(value)))
      aggregate[key] = (aggregate[key] ?? 0) + Number(value);
  };
  for (const artifact of equippedArtifactsOf(data, player)) {
    accumulate(artifact.attrs);
    const helpId = save.equips?.[String(artifact.id)]?.help_id ?? 0;
    if (helpId && artifactCountOf(player, helpId) > 0) {
      const star = Math.max(0, Math.min(7, artifactProgressOf(save, helpId).star ?? 0));
      const help = data.record<{ attr?: Record<string, unknown> }>('god_animal_data', '10', Number(String(helpId)[3]) * 100 + star);
      if (help?.attr && typeof help.attr === 'object') accumulate(help.attr);
    }
  }
  for (const [key, value] of Object.entries(aggregate)) out[key] = Math.floor(.2 * value / 6);
  /** Activated collection bonuses persist independently of later inventory consumption. */
  const rows = data.sheet('god_animal_data', '2') as Record<string, Record<string, unknown>>;
  for (const [key, row] of Object.entries(rows)) if (save.handbook?.[key] === true) merge(row.attr);
  return out;
}
