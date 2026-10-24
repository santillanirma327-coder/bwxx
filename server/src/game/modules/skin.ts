/**
 * 时装 / 皮肤（武将外观）—— 协议段 2004x。
 *
 * | 协议 | 客户端入口 | 说明 |
 * |---|---|---|
 * | `S20045 {hero_base_id}` | `send20045`（`main.beautified.js:21007`） | **该武将拥有的皮肤** → `R20045 {hero_base_id, active_skin_list[{skin_id, expire}]}` |
 * | `S20046 {hero_base_id, skin_id}` | `send20046`（@21011） | **穿戴** → `R20046 {res, msg}`（成功再推 `R20047`） |
 * | `R20047 {hero_base_id, skin_id, active_skin_list}` | `on20047`（@21036） | 服务端**主动推**：当前穿戴 + 拥有列表 |
 * | `R20049 {op_type, base_id}` | `on20049`（@21058） | 通知客户端（`op_type=1` → 弹"获得时装"面板） |
 *
 * ## 数据模型（★ 全是逐字段核对的）
 *
 * - 皮肤配置 **`hero_skin_data#skin`**（90 行）：`{id, hero_id(=武将 base_id), skin_id, name,
 *   title_name, item_id, time, att_txt}`；`skin_id = 0` 是**默认外观**，`>= 1` 才是皮肤；
 * - **激活皮肤 = 使用对应道具**：`item_id`（如 `23000010` =「时空绅士(永久)」）在
 *   `item_data` 里是 **group 24**、`use_type = 1`、`attr = {51:200,53:200,79:200}`
 *   （= 属性加成 生命+2% / 攻击+2% / 闪避+2%，与配置的 `att_txt` 完全一致）；
 *   `time = 0` 永久、`time = 604799` 是 7 天（到期时间戳 = 使用时 + time）；
 * - **穿戴是"按卡"不是"按实例"**：`S20046` 传的是 `hero_base_id` ⇒ 同一张卡的所有实例一起换皮肤
 *   （`R20000.list[].skin_id` 是每个武将实例各自的显示值，服务端要同步写）。
 *
 * ## 与其它系统的关系
 *
 * - 客户端 `exeSkinUi` 里的 `weaSkinList` 来自 **`R20000`**（每将的 `base_id`+`skin_id`）⇒ 服务端已下发 ✓；
 * - 皮肤属性：`item_data[item_id].attr`（51/53 走万分比放大、其余绝对值），见
 *   `services/fighting.ts: skinAttrOf()`。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { getHeroes } from './hero.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { pushRoleData } from './role.ts';

export interface SkinSave {
  /** `hero_base_id` → `skin_id` → **绝对到期时间戳（0 = 永久）** */
  owned: Record<string, Record<string, number>>;
}

export function getSkinSave(player: Player): SkinSave {
  return player.get<SkinSave>('skin', () => ({ owned: {} }));
}

/** `hero_skin_data#skin` 的一行 */
interface SkinRow {
  id?: number;
  hero_id?: number;
  skin_id?: number;
  name?: string;
  item_id?: unknown;
  time?: number;
}

export class SkinModule implements GameModule {
  readonly name = 'skin';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20045, (ctx) => this.onList(ctx));
    reg.on(NProto.S20046, (ctx) => this.onWear(ctx));
  }

  /** `S20045 {hero_base_id}` → `R20045 {hero_base_id, active_skin_list[{skin_id, expire}]}` */
  private onList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroBaseId = toNum(ctx.data.hero_base_id);
    ctx.session.send(NProto.R20045, {
      hero_base_id: heroBaseId,
      active_skin_list: ownedList(player, ctx.world.now(), heroBaseId),
    });
  }

  /**
   * `S20046 {hero_base_id, skin_id}` → `R20046 {res, msg}`
   *
   * `skin_id = 0` 是**默认外观**（永远可用）；其余必须**已拥有且未过期**。
   * 成功后：把所有该 `base_id` 的武将实例的 `skin_id` 一起改（并按卡推送 `R20047`）。
   */
  private onWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroBaseId = toNum(ctx.data.hero_base_id);
    const skinId = toNum(ctx.data.skin_id);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20046, { res, msg });
    if (heroBaseId <= 0) return reply(0, '武将不存在');
    /** 配置里必须真有这张卡的这套皮肤（`skin_id = 0` 是默认外观，一定允许） */
    if (skinId !== 0 && !skinRowOf(data, heroBaseId, skinId)) return reply(0, '该皮肤不存在');
    if (!isOwned(player, ctx.world.now(), heroBaseId, skinId)) return reply(0, '还没有这套时装');

    let changed = 0;
    for (const hero of getHeroes(player).heroes) {
      if (Number(hero.base_id) !== heroBaseId) continue;
      hero.skin_id = skinId;
      changed += 1;
    }
    if (changed === 0) return reply(0, '武将不存在');
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R20047, {
      hero_base_id: heroBaseId,
      skin_id: skinId,
      active_skin_list: ownedList(player, ctx.world.now(), heroBaseId),
    });
    ctx.world.log.info(`时装穿戴 rid=${player.rid} heroBase=${heroBaseId} skin=${skinId}（${changed} 个实例）`);
    reply(1, '');
  }
}

/* ------------------------------------------------------------------ */
/* 配置 / 存档小工具（bag 激活时装、fighting 算属性都用）                    */
/* ------------------------------------------------------------------ */

/** 按 `(武将base_id, skin_id)` 找皮肤配置行（同一皮肤可能有"永久/7天"两行，取第一行即可） */
export function skinRowOf(data: GameData, heroBaseId: number, skinId: number): SkinRow | undefined {
  return data
    .records<SkinRow>('hero_skin_data', 'skin')
    .find((r) => Number(r.hero_id) === heroBaseId && Number(r.skin_id) === skinId);
}

/** 按**道具 base_id** 反查皮肤行（`S17008` 使用时装道具时用） */
export function skinRowByItem(data: GameData, itemBaseId: number): SkinRow | undefined {
  return data.records<SkinRow>('hero_skin_data', 'skin').find((r) => Number(r.item_id) === itemBaseId);
}

/**
 * **激活时装**（使用道具时调用）。
 *
 * @returns 成功返回 `{heroBaseId, skinId, expire}`；该道具不是时装返回 `null`
 * @param expireAt 使用时算好的**绝对到期时间戳**（`time = 0` ⇒ 传 0 = 永久）
 */
export function activateSkin(
  player: Player,
  data: GameData,
  itemBaseId: number,
  expireAt: number
): { heroBaseId: number; skinId: number; expire: number } | null {
  const row = skinRowByItem(data, itemBaseId);
  if (!row) return null;
  const heroBaseId = Number(row.hero_id ?? 0);
  const skinId = Number(row.skin_id ?? 0);
  if (heroBaseId <= 0 || skinId <= 0) return null;
  const save = getSkinSave(player);
  save.owned[String(heroBaseId)] ??= {};
  const rec = save.owned[String(heroBaseId)];
  const key = String(skinId);
  /**
   * 三种情况（★ 第一版把条件写反了，导致"第一次激活什么都没写进去" —— 测试直接抓到）：
   *   ① 还没有这套皮肤 → 写入（`expireAt = 0` 表示永久）
   *   ② 已经有**永久**（0）→ 不再降级成限时
   *   ③ 已有限时 → 取两者较晚（`expireAt = 0` 则升级成永久）
   */
  if (rec[key] === undefined) rec[key] = expireAt;
  else if (Number(rec[key]) !== 0) rec[key] = expireAt === 0 ? 0 : Math.max(Number(rec[key]), expireAt);
  player.markDirty('skin');
  return { heroBaseId, skinId, expire: Number(rec[key] ?? 0) };
}

function isOwned(player: Player, now: number, heroBaseId: number, skinId: number): boolean {
  if (skinId === 0) return true;
  const rec = getSkinSave(player).owned[String(heroBaseId)] ?? {};
  const expire = rec[String(skinId)];
  if (expire === undefined) return false;
  return expire === 0 || expire > now;
}

/** 拥有的皮肤列表（过滤已过期；`expire` 原样下发：0 = 永久） */
function ownedList(player: Player, now: number, heroBaseId: number): { skin_id: number; expire: number }[] {
  const rec = getSkinSave(player).owned[String(heroBaseId)] ?? {};
  const out: { skin_id: number; expire: number }[] = [];
  for (const [skinId, expire] of Object.entries(rec)) {
    if (expire !== 0 && expire <= now) continue;
    out.push({ skin_id: Number(skinId), expire: Number(expire) });
  }
  return out.sort((a, b) => a.skin_id - b.skin_id);
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}
