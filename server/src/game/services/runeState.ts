/**
 * ★★★ **魂石 / 兵符 的存档形状与访问器** —— 2026-10-05 新增。
 *
 * ## 为什么要单独一个 service 文件
 * `modules/rune.ts` 需要 `hero.ts` 的 `getHeroes/findHero`；
 * 而 `hero.ts: playerLevelHeroBonus()` 又需要读**兵符图鉴的激活列表**
 * （图鉴是**玩家级**加成，见 `fighting.ts: runeHandbookOf`）。
 * 两边互相 import 就成环了 ⇒ 把"存档形状 + 访问器"抽到这里，两边都只依赖它。
 *
 * ## 存档内容（`player.get('rune')`）
 * | 字段 | 含义 | 配置依据 |
 * |---|---|---|
 * | `runes` | **已合成**的兵符 `rune_id` | `hero_rune_data#2` 的 24 个 `rune_id` |
 * | `books` | **已激活**的兵符图鉴 id（`#4` 的键 1~9） | `hero_rune_data#4` |
 *
 * ⚠️ 兵符**穿在谁身上**不在这里 —— 那是**武将级**的 `hero.rune_id`（`hero.ts` 已定义），
 *    与 `hero.soul_list[{pos, soul_base_id}]`（魂石）一起下发（`R20000`）。
 *
 * 客户端依据（`main.beautified.js`）：
 * - `HeroCtrl._nRuneAct[base_id] = hero_id`（`rv20901`，`:24441`）→ 兵符 + 穿戴者
 * - `HeroCtrl._nRuneHb[base_id] = base_id`（`rv20902`，`:24454`）→ 图鉴激活列表
 */
import type { Player } from '../player.ts';

export interface RuneSave {
  /** 已合成的兵符 `rune_id` 集合（顺序无意义） */
  runes: number[];
  /** 已激活的兵符图鉴 id 集合（`hero_rune_data#4` 的键） */
  books: number[];
}

/** 存档 key（历史名，别改 —— 改了老存档会丢兵符） */
export const RUNE_SAVE_KEY = 'rune';

/**
 * 读（并按需初始化）魂石/兵符存档。
 *
 * ⚠️ 老存档里这个 key 可能是 `undefined` / 缺字段（本模块 2026-10-05 才加），
 *    所以这里**顺手补全数组**，避免调用方到处判空。
 */
export function getRuneSave(player: Player): RuneSave {
  const s = player.get<RuneSave>(RUNE_SAVE_KEY, () => ({ runes: [], books: [] }));
  if (!Array.isArray(s.runes)) s.runes = [];
  if (!Array.isArray(s.books)) s.books = [];
  return s;
}
