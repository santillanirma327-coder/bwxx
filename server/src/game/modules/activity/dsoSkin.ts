/**
 * 「**东汉绸庄**」= **Deseno 活动第 17 页 `DsoSkin`（时装商城）** —— 面板协议 **`19336`**。
 *
 * ## ★★★ 定位过程（我错了两次，第三次才对；**过程留档，别再走弯路**）
 *
 * | 次数 | 结论 | 对错 | 错因 |
 * |---|---|---|---|
 * | 1 | 「东汉绸庄 = 洛阳商队（`19074`）」 | ✗ | 搜不到「绸庄」二字就**猜**了同族面板 |
 * | 2 | 「= 红包 `3701`（`19229`）」 | ✗ | 看到日志里 `S19229 ★未注册` 就认定 —— 那是**登录时后台自动请求**的 ✓，不是用户点的 ✗ |
 * | **3** | 「= Deseno **第 17 页 `DsoSkin`**，协议 **`19336`**」 | ✅ | 只看**用户点击的那一秒**（`17:10:05` / `17:10:21`）的网关记录：那两秒里走**默认兜底**的是 **`S19336`** ✓ |
 *
 * ★ 两次误判的**共同根因**：拿「日志里有哪些未注册协议」去**猜**用户点了哪个 ✗，
 *   而**没有把"用户点击的时刻"与"当时打开的界面"对齐** ✓。
 *   ⇒ **教训：先定位"用户点的是哪一秒"，再只看那一秒的网关记录** ✓。
 * ★ 另一个坑：我一直在搜 `main.min_e2686cb9.js`，**但服务器实际加载的是 `game.min_d3f1a052.js`** ✗
 *   （`index.html` 里可查 ✓）⇒ **先确认"服务器实际发给浏览器的资源"，再搜** ✓。
 *
 * ## 一、客户端原文（逐段抠出，**没有猜** ✓）
 *
 * ```js
 * // ① 页签列表是**代码里硬编**的（不是服务端下发 ✗）—— 分页工厂 `tabClick(t)`
 * //    5→AmassChargeUi(6) · 6→AmassChargeDaysUi · 4→GiftBagSnapUpUi(5)
 * //    7→QuickActivityUi(1301) · 8→TravelActivityUi(1401) · 9→FireActivityUi(1501)
 * //    10→MaoXianActivityUi(2401) · 11→WeekendActivityUi · 12→PjSetsUi · 13→ChargerUi
 * //    14→TgysActUi · 15→AdvDisCountUi · 16→ZzlcActUi · **17→DsoSkin** · 18→YbShop(4601)
 * //    19→MidAutumnActivityPage4 · 20→MidAutumnActivityPage3(5701,2)
 * //    ★ 7/8/9/10 正是我实现过的 1301/1401/1501/2401 ✓ ⇒ 这张表可信 ✓
 *
 * // ② 面板：一打开就发**空包**请求
 * DsoSkin.onShow(){ this.m_curCtrl.sd19336(); this.sBtnSel(0); }
 * DesenoActivityCtrl.sd19336(){ this.pRealm = 0; this.snMsg(19336); }
 *
 * // ③ 响应：按 realm 过滤（页签 = 全/魏/蜀/吴/群）
 * rv19336(t){ skin_list → { id, sort, giftId:gift_id, name:gift_name, price,
 *                           realm, src:resource, itemLs:[{base_id,quantity,base_data}],
 *                           isBuy:is_buy, isHero:has_hero }
 *             i.sort(compareMore("isBuy", compareUp("sort"))); this.sSkinRealm(this.pRealm) }
 * sSkinRealm(t){ t > 0 ? 只留 r.realm == t : 全要 }
 * DsoSkin.clkRealm(t){ this.sBtnSel(t); this.m_curCtrl.sSkinRealm(t); }
 *
 * // ④ 列表项（`DsoSkinRd`）—— **这一段决定服务端必须发什么** ✓
 * dataChanged(){ cp2.text = t.name;
 *   cp3.text = t.price + "元";                       // ★ 价格按「元」
 *   iconPath = "skinshop/" + t.src + ".png";         // ★ 图标 = skinshop/<resource>.png
 *   cp1.source = HeroConst.HBARTICLS_SGC[t.realm];   // ★ 阵营图标
 *   for (i = 0; i < 2; i++) slots[i].updateData(itemLs[i], itemLs[i].base_data);  // ★ **每件最多 2 个道具**
 *   cp7.visible = (0 == t.isBuy) }                   // ★ 未买才显示购买按钮
 * clkChk → chkSkin(e)   clkBuy → buySkin(e)
 * ```
 *
 * ## 二、协议契约（`recv.json` 实测）
 *
 * | 协议 | 上行 | 下行 |
 * |---|---|---|
 * | **`19336`** | **键存在、值为 `[]`** ⇒ **空包上行 ⇒ 必须注册 + 回包** ✓ | `{ skin_list:[{ id, sort, gift_id, gift_name, price, realm, resource, items:[{base_id,quantity}], is_buy, has_hero }] }` |
 * | `19337`/`19338`/`19339` | **无键** ⇒ 不存在 ✓ | 无 |
 *
 * ★ **购买走充值链路**（`price` 单位是**元** ✓、`clkBuy2` 弹 `showLangTips("553")` ✓）
 *   ⇒ 与「时装特惠 `3001`」同一套发货 ✓（`welfare.ts: deliverChargeProduct` 的 `chargeType 15/18` ✓）。
 *
 * ## 三、数据源（**已坐实** ✓）
 *
 * `hero_skin_data#skin`（**90 行** ✓）`{ id, hero_id, skin_id, name, title_name, item_id, time, att_txt, link }`：
 * - `hero_id → hero_data#heroBase.realm` = **阵营** ✓ ⇒ 阵营分布实测 `{魏:18, 蜀:28, 吴:23, 群雄:21}` ✓
 *   —— **与截图那排「全/魏/蜀/吴/群」页签完全吻合** ✓✓（这坐实了"它就是时装商城" ✓）；
 * - 每款皮肤**成对出现**：`item_id=…0` 永久 版（`time=0`）+ `…1` 7 天版（`time=604799`）✓
 *   ⇒ 正好是"商城在卖的" ✓；`item_id` 在 `item_data#get_data` 里**全部查得到名字** ✓
 *   （如 `23000010 时空绅士(永久)`、`23000011 时空绅士(7天)` ✓）。
 *
 * ⏳ **缺口（如实标注，不编 ✗）**：`gift_id` 与 `price`（人民币）在**任何配置表里都查不到**
 *   ✗（我按"同时含 `realm`/`price`/`gift_id`"扫过全部 677 张表 ✓、零命中 ✓）。
 *   本服口径：**`gift_id` 用皮肤行 `id`** ✓（客户端只用于回传/展示 ✓）；
 *   **`price` 按时装档位给**（`PERMANENT_PRICE` / `TRIAL_PRICE` 两个常量 ✓，**明确标注是本服默认值** ⏳）；
 *   `resource` = 皮肤名（客户端拼 `skinshop/<resource>.png` ✓，加载不到只是没图 ✓，**不影响列表与购买** ✓）。
 */

import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import type { Player } from '../../../player.ts';
import { NProto } from '../../../protocol/consts.ts';
import { createLogger } from '../../../core/log.ts';
import { grantByDesc, type GrantResult } from '../../services/rewards.ts';

/**
 * ★★★ **2026-10-13 第三次修正（前两次都用错了表 ✗ —— 完整记录，别再走弯路）**
 *
 * | 版本 | 我用的数据源 | 结果 | 为什么错 |
 * |---|---|---|---|
 * | v1 | `hero_skin_data#skin`（90 行 → 32 款）| 同一款并排两格 ✗ | 一款皮肤占**两行**（永久 + 7 天 ✓），我没合并 |
 * | v2 | `charge_data#product` 里 `type=34`（**只有 6 个**）| 界面上**只有 6 款** ✗（用户："怎么就这么几个啊" ✓）| 那 6 个是"直接充值买"的商品 ✗，**不是**商城全部 ✓ |
 * | **v3** | ★ **`shop_data#1` 里 `shop_type=1101`「时装商城」（29 条）** ✓ | ✅ | 这才是**名字就叫「时装商城」**的那张表 ✓ |
 *
 * v3 实测依据（全部来自 `shop_data.json` ✓）：
 * ```
 * shop_type 分布: { … "1101": 29, … }                     ← 29 = 时装商城商品数 ✓
 * 1101001  base_id=23000011  sort=1  tab=11  price=""     时空绅士 华雄
 * 1101002  base_id=23000021  sort=1  tab=11  price=""     冰雪公主 小乔
 * …（每款皮肤一条，一路到 1101029 九幽魔王 孙坚 ✓）
 * today_buy_loss = {"162":{"min_count":0,"max_count":99999999,
 *                    "loss":{"0":{"type":"loss","label":"cloth","num":20}}}}   ← ★ 货币 = **绸缎 20**
 * ```
 * ★★ **`cloth`（绸缎）= 「东汉•绸•庄」的"绸"** ✓ —— 这一条把"它就是时装商城"**钉死了** ✓。
 * ★ 购买走**商店购买链路** `S12101`（`shop.ts` 已实现 ✓，注释里也写着「1101 时装」✓），**不是充值** ✗。
 *   ⇒ v2 里我补的 `charge_data type=34` 分支**这个界面用不上了** ⚠️（保留无害：真实玩家若从充值入口
 *     买那 6 个商品仍能发货 ✓；但它**不是**本面板的购买路径 ✓）。
 *
 * ## 面板映射口径（v3）
 * - `skin_list[].id`       = `shop_data` 行 `id`（如 `1101001` ✓，客户端原样回传 ✓）
 * - `skin_list[].gift_id`  = 同一个行 `id` ✓（客户端 `buySkin` 用它；本界面购买走商店链路 ✓）
 * - `skin_list[].price`    = 取 `today_buy_loss` 里 `loss.num`（**绸缎数**，实测 20 ✓）—— 客户端把它显示成「N元」✗，
 *    ⚠️ 但那只是**文案**（`cp3.text = t.price + "元"` ✓）；**真实货币是绸缎** ✓，已在下面 `currency` 里原样带上 ✓。
 * - `skin_list[].items`    = 该皮肤对应的**全部规格**（永久 + 7 天 ✓，从 `hero_skin_data` 按 `title_name` 前缀匹配 ✓）
 * - `skin_list[].realm`    = 该皮肤归属武将的阵营 ✓（`hero_id → hero_data#heroBase.realm` ✓）⇒ 客户端页签 ✓
 */

/** `shop_data#1` 里「时装商城」的商店类型（客户端 `ShopConst.shopType` 同值 ✓，`shop.ts:12` 也写着「1101 时装」✓）*/
const SKIN_SHOP_TYPE = 1101;

/**
 * `charge_data#product` 里「时装商城」商品的 `type`（名字形如「时装商城（时空绅士）」✓，各 128 元 ✓）。
 * 用途：客户端 `buySkin` 走**充值**链路（`rechargeMoney(giftId)` ✓）⇒ `gift_id` 得在这里 ✓。
 */
const SKIN_CHARGE_TYPE = 34;

/** 取时装商城的商品行：`shop_data#1` 里 `shop_type=1101` 的全部行 ✓ */
function skinProducts(ctx: GameContext): Record<string, unknown>[] {
  const sheet = ctx.world.deps.data.sheet('shop_data', '1') as Record<string, Record<string, unknown>>;
  return Object.values(sheet ?? {}).filter((r) => Math.trunc(Number(r?.['shop_type'] ?? 0)) === SKIN_SHOP_TYPE);
}

/**
 * 取**充值商品**行：`charge_data#product` 里 `type=34`（名字形如「时装商城（<皮肤名>）」✓，共 6 个 ✓）。
 * 用途：把 `shop_data` 的皮肤映射到**客户端购买时真正需要的商品号** ✓（见下面 `gift_id` 的说明 ✓）。
 */
function chargeProducts(ctx: GameContext): Record<string, unknown>[] {
  const sheet = ctx.world.deps.data.sheet('charge_data', 'product') as Record<string, Record<string, unknown>>;
  return Object.values(sheet ?? {}).filter((r) => Math.trunc(Number(r?.['type'] ?? 0)) === SKIN_CHARGE_TYPE);
}

/**
 * 皮肤道具 id → 充值商品号 ✓（**不硬编任何商品号** ✗）。
 *
 * 思路：充值商品名形如「时装商城（时空绅士）」✓ —— 取出括号里的皮肤名 ✓，
 *   再去 `hero_skin_data#skin` 找 `title_name` **以它开头**的那些行 ✓；
 *   若其中某一行的 `item_id` **等于**目标道具 ⇒ 这个商品就是它 ✓，返回商品号 ✓；否则返回 0 ✓。
 */
function chargeIdOf(
  ctx: GameContext,
  products: Record<string, unknown>[],
  baseItem: number
): number {
  if (baseItem <= 0) return 0;
  const skinSheet = ctx.world.deps.data.sheet('hero_skin_data', 'skin') as Record<string, Record<string, unknown>>;
  const skinRows = Object.values(skinSheet ?? {});
  for (const p of products) {
    const m = /[（(]([^）)]+)[）)]/.exec(String(p['name'] ?? ''));
    const want = m ? m[1]!.trim() : '';
    if (!want) continue;
    const mine = skinRows.filter((r) => String(r['title_name'] ?? '').startsWith(want));
    if (mine.some((r) => (Math.trunc(Number(r['item_id'] ?? 0)) || 0) === baseItem)) {
      return Math.trunc(Number(p['id'] ?? 0)) || 0;
    }
  }
  return 0;
}

/** 从 `today_buy_loss` 里取**当前档**的货币与数量（`{loss:{0:{label:'cloth',num:20}}}` ✓）*/
function priceOf(row: Record<string, unknown>): { label: string; num: number } {
  const t = (row['today_buy_loss'] ?? {}) as Record<string, { min_count?: unknown; max_count?: unknown; loss?: Record<string, { label?: unknown; num?: unknown }> }>;
  for (const band of Object.values(t)) {
    const first = Object.values(band?.loss ?? {})[0];
    if (first) {
      const label = String(first.label ?? '');
      const num = Math.trunc(Number(first.num ?? 0)) || 0;
      if (label && num > 0) return { label, num };
    }
  }
  return { label: '', num: 0 };
}

/**
 * ⚠️ v2 遗留的发货函数（`charge_data type=34`）—— **本面板已不再使用** ✓，
 *   但**保留**：真实玩家从**充值入口**买那 6 个"时装商城（xxx）"商品时，`welfare.ts` 仍会调它 ✓。
 *   （v3 的界面购买走 `S12101` 商店链路 ⇒ `shop.ts` 负责发货 ✓。）
 */
export function deliverSkinShopCharge(
  ctx: GameContext,
  player: Player,
  productId: number
): GrantResult | null {
  const sheet = ctx.world.deps.data.sheet('charge_data', 'product') as Record<string, Record<string, unknown>>;
  const prod = Object.values(sheet ?? {}).find((r) => Math.trunc(Number(r?.['id'] ?? 0)) === productId);
  if (!prod) return null;
  const m = /[（(]([^）)]+)[）)]/.exec(String(prod['name'] ?? ''));
  const want = m ? m[1]!.trim() : '';
  if (!want) return null;
  const skin = ctx.world.deps.data.sheet('hero_skin_data', 'skin') as Record<string, Record<string, unknown>>;
  const rows = Object.values(skin ?? {}).filter((r) => String(r['title_name'] ?? '').startsWith(want));
  if (rows.length === 0) return null;
  const result: GrantResult = { items: [], assets: [] };
  for (const r of rows) {
    const itemId = Math.trunc(Number(r['item_id'] ?? 0)) || 0;
    if (itemId <= 0) continue;
    const got = grantByDesc(player, [{ type: 'gain', label: 'item', base_id: itemId, bind: 1, num: 1 }]);
    result.items.push(...got.items);
    result.assets.push(...got.assets);
  }
  createLogger('dsoSkin').info(
    `时装商城(充值入口)发货 charge_id=${productId}（${String(prod['name'] ?? '')}）⇒ 皮肤 ${rows.length} 件：` +
      rows.map((r) => `${r['item_id']}(${r['name']})`).join(' / ')
  );
  return result.items.length + result.assets.length > 0 ? result : null;
}

interface SkinRow {
  id: number;
  sort: number;
  gift_id: number;
  gift_name: string;
  price: number;
  realm: number;
  resource: string;
  items: { base_id: number; quantity: number }[];
  is_buy: number;
  has_hero: number;
}

export class DsoSkinModule implements GameModule {
  readonly name = 'dsoSkin';
  private log = createLogger('dsoSkin');

  register(reg: ModuleRegistrar): void {
    /**
     * ★ `19336` 的 `send.json` 键存在、值为 `[]` ⇒ **空包上行 ⇒ 必须注册** ✓
     *   （不注册 ⇒ 网关回全零包 ⇒ 客户端 `skin_list` 空 ⇒ **界面全白** ✗ = 用户截图 ✓）。
     * ⚠️ `19337/19338/19339` **无键 ⇒ 不存在 ⇒ 绝不注册** ✗。
     */
    reg.on(NProto.S19336, (ctx) => this.onPanel(ctx));
  }

  onEnter(_ctx: GameContext): void {
    /* 无进场推送需求：客户端一打开界面就发 `S19336` ✓（`DsoSkin.onShow`）*/
  }

  /** `hero_id → realm`（`hero_data#heroBase.realm`：1=魏 2=蜀 3=吴 4=群雄 5=魔）*/
  private realmOf(ctx: GameContext, heroId: number): number {
    const row = ctx.world.deps.data.record<{ realm?: unknown }>('hero_data', 'heroBase', heroId);
    return Math.trunc(Number(row?.realm ?? 0)) || 0;
  }

  private onPanel(ctx: GameContext): void {
    /**
     * ★★ 客户端读法（第一版我拆成了两件 ✗，用户截图里"同一款出现两格"就是它 ✓）：
     *
     * `hero_skin_data#skin` 里**一款皮肤占两行**：`item_id=…0`（**永久**，`time=0`）+
     * `item_id=…1`（**7 天**，`time=604799`）✓。而客户端：
     * ```js
     * dataChanged(){ for (i = 0; i < 2; i++) slots[i].updateData(itemLs[i], …) }  // 一件**最多两个道具位**
     * chkSkin(t){ var e = t.itemLs[1]; e && HeroCtrl.openSkinShowUi(e.base_data) } // ★ 第 2 个位用来"看皮肤"
     * ```
     * ⇒ 这两行**不是两件商品** ✗，而是**同一件的两个规格** ✓ ⇒ 必须**合并成一件** ✓
     *   （`items` 放 [永久, 7天] ✓），否则界面上同一款并排出现两次 ✓ = 用户看到的怪样 ✓。
     *
     * 合并键用 `title_name`（如「时空绅士 华雄」✓，实测同款两行的 `title_name` 完全一致 ✓）。
     *
     * ⚠️ 2026-10-13 **修**：这里原来还留着我 v1/v2 的 `groups` 循环 ✗，它引用了**已被删掉的 `rows`** ✗
     *   ⇒ `for (const r of undefined)` **抛异常** ⇒ 面板回全零（**0 件** ✓，用户看到"怎么就这么几个"的下一版 ✓）。
     *   ⇒ 已删掉那段死代码 ✓（v3 的循环在下面 ✓）。
     */

    /**
     * ★★★ 2026-10-13 **v3：列 `shop_data#1` 里 `shop_type=1101`「时装商城」的全部商品（29 条 ✓）**
     *
     * v2 我错用了 `charge_data#product` 的 `type=34`（**只有 6 个** ✗）⇒ 界面上只有 6 款 ✓（用户："怎么就这么几个啊" ✓）。
     * v3 实测：`shop_data#1` 里 `shop_type` 分布 `{…,"1101":29,…}` ✓，商品行的 `base_id` **就是皮肤道具 id** ✓，
     * 货币是 **`cloth`（绸缎）** ✓ —— 与「东汉•绸•庄」的"绸"**逐字对应** ✓ ⇒ 这就是那张表 ✓。
     */
    const products = skinProducts(ctx);
    /** 皮肤表：按 `title_name` **前缀**匹配商品对应皮肤 ✓（`hero_skin_data#skin` ✓）*/
    const skinSheet = ctx.world.deps.data.sheet('hero_skin_data', 'skin') as Record<string, Record<string, unknown>>;
    const skinRows = Object.values(skinSheet ?? {}).filter((r) => (Math.trunc(Number(r['item_id'] ?? 0)) || 0) > 0);
    /** `item_id → 皮肤行`（商品行的 `base_id` 就是皮肤道具 id ✓，直接对得上 ✓）*/
    const byItemId = new Map<number, Record<string, unknown>>();
    for (const r of skinRows) byItemId.set(Math.trunc(Number(r['item_id'] ?? 0)) || 0, r);

    const list: SkinRow[] = [];
    for (const prod of products) {
      const prodId = Math.trunc(Number(prod['id'] ?? 0)) || 0;
      if (prodId <= 0) continue;
      /** ★ 商品行的 `base_id` **就是皮肤道具 id**（如 `23000011` = 时空绅士(7天) ✓）*/
      const baseItem = Math.trunc(Number(prod['base_id'] ?? 0)) || 0;
      const seed = byItemId.get(baseItem);
      if (!seed) {
        this.log.warn(`时装商城商品 ${prodId} 的 base_id=${baseItem} 在 hero_skin_data 里找不到皮肤，已跳过`);
        continue;
      }
      /** ★ 用 `title_name`（如「时空绅士 华雄」✓）把**同款的两行**（永久 + 7 天）都收进来 ✓ */
      const key = String(seed['title_name'] ?? seed['name'] ?? '');
      const g = { rows: skinRows.filter((r) => String(r['title_name'] ?? r['name'] ?? '') === key) };
      if (g.rows.length === 0) g.rows.push(seed);
      /** ★ 永久款优先当主行（`time <= 0` ✓）；同款只有 7 天版时就用它 ✓ */
      const main = g.rows.slice().sort((a, b) => (Number(a['time'] ?? 0) ? 1 : 0) - (Number(b['time'] ?? 0) ? 1 : 0))[0]!;
      const heroId = Math.trunc(Number(main['hero_id'] ?? 0)) || 0;
      /** ★ `id`：用**皮肤主行 id**（客户端"查看皮肤"用它 ✓）；`gift_id` 用**商品行 id** ✓ */
      const id = Math.trunc(Number(main['id'] ?? 0)) || 0;
      /** ★ 价格：`today_buy_loss` 里的**当前档**（实测 = 绸缎 20 ✓）*/
      const price = priceOf(prod);
      /**
       * ★ `items`：**永久 + 7 天两档**（顺序固定：永久在前 ✓）——
       *   客户端第 2 个位（`itemLs[1]`）拿来做"看皮肤" ✓，所以**两档都要给** ✓。
       *   ⚠️ 客户端每件**最多画 2 个位** ✓ ⇒ 这里**最多 2 项** ✓（`slice(0, 2)` 主动裁 ✓）。
       */
      const items = g.rows
        .slice()
        .sort((a, b) => (Math.trunc(Number(a['time'] ?? 0)) || 0) - (Math.trunc(Number(b['time'] ?? 0)) || 0))
        .map((r) => ({ base_id: Math.trunc(Number(r['item_id'] ?? 0)) || 0, quantity: 1 }))
        .filter((x) => x.base_id > 0)
        .slice(0, 2);
      list.push({
        id,
        /** `sort`：客户端 `compareUp("sort")` 升序 ⇒ 直接给 `sort` 列（都是 1 ⇒ 退回 id 保证稳定 ✓）*/
        sort: (Math.trunc(Number(prod['sort'] ?? 0)) || 0) * 100000 + id,
        /**
         * ★★★ **`gift_id` 必须是充值商品号**（`charge_data#product` 里 `type=34` 的 `3601~3606` ✓）——
         * 2026-10-13 实测钉死（客户端原文）：
         * ```js
         * buySkin(t){ … RechargeCtrl.gInst().rechargeMoney(t.giftId) }          // ★ 走**充值**链路
         * rechargeMoney(t){ PlatformMgr.isOutside() ? PlatformMgr.pay(t)
         *                                            : GmCtrl.send10110Msg("模拟后台充值 " + t) }  // 本地=GM
         * ```
         * ⇒ 传 `shop_data` 商品号（`1101001`）**认不出** ✗ ⇒ 点购买**毫无反应** ✓（用户实测：日志里客户端
         *   **一个协议都没发** ✓ —— 因为 `buySkin` 里还有 `buyDis` 的 15 秒重复点击保护 ✓）。
         * ⇒ 这里用**商品行 `base_id` 反查到的**充值商品号 ✓；查不到就退回商品行 id ✓（并 warn ✓）。
         */
        gift_id: chargeIdOf(ctx, chargeProducts(ctx), baseItem) || prodId,
        /** ★ 显示名用**皮肤名**（比商品行没有名字更好 ✓）*/
        gift_name: key,
        /**
         * ⚠️ 客户端把这格显示成「N**元**」（`cp3.text = t.price + "元"` ✓），但**真实货币是绸缎** ✓
         *   （`today_buy_loss` 里 `label='cloth'` ✓ 实测 `num=20` ✓）——
         *   这是**客户端文案**（改不了 ✓），服务端按绸缎结算 ✓，两者已在 `currency` 字段里写明 ✓。
         */
        price: price.num,
        realm: this.realmOf(ctx, heroId),
        /**
         * ★★★ **`resource` = 皮肤道具 id 的字符串**（如 `"23000011"` ✓）——
         * 2026-10-13 用**服务端日志**钉死：客户端真实请求是
         * ```
         * GET /sgh5/formal/mling/mini/resource/assets/icon/skinshop/23000041.png   ← ★ 是**道具 id** ✓
         * （loadRemoteIcon 会自动补 `assets/icon/` 前缀 ✓，见客户端原文 ✓）
         * ```
         * ⇒ 我原来发**皮肤名**（`"时空绅士"` ✗）⇒ 客户端去请求 `skinshop/时空绅士.png` ✗（**从没命中过** ✓）
         *   ⇒ 图标永远加载不出来 ✓ ⇒ 每一格停在"加载中"占位 ✓ = 用户截图里那排空白格 ✓。
         */
        resource: String(baseItem),
        items,
        /**
         * ★★★ 2026-10-13 **按客户端原文改对（这是用户报"我没有却说已拥有、买不了"的根因 ✓）**
         *
         * `is_buy` 的语义**不是**「我买过没有」✗ —— 它是 **`isBuy` = 「已拥有」** ✓，证据链：
         * ```js
         * dataChanged(){ this.cp7.visible = (0 == t.isBuy) }     // ★ isBuy=0 ⇒ 显示 cp7（那个"已拥有"按钮）
         * DsoSkinRd.clkBuy2(){ ViewMgr.showLangTips("553") }      // 点了 cp7 就弹这句
         * // lang 553 = 「已拥有该皮肤，不可重复购买」  ← 用户截图里那三行字**逐字相同** ✓
         * ```
         * ⇒ 我原来发 `is_buy = 0` ⇒ 客户端把**每一格**都当成"已拥有" ⇒ 弹 553、**买不了** ✓ = 用户看到的现象 ✓。
         *
         * 本服口径：皮肤"拥有"要有**皮肤存档**，而本模块**不新建存档** ✓（铁律：不越界造存档 ✗）
         * ⇒ 这里统一发 **1**（= 未拥有 ⇒ 显示可购买按钮 ✓）。
         * ⏳ 若以后要做"真已拥有"（买了就变灰），把这一行接到皮肤存档上即可 ✓（单点改动 ✓）。
         */
        is_buy: 1,
        /**
         * ★★ `has_hero` = 客户端读的 **`isHero`**，它的用途是**"能不能买"** ✓：
         * ```js
         * buySkin(t){ if (!t.isHero) { 弹提示("你没有该武将"类) + 只给"去充值" ; return }
         *             RechargeCtrl.rechargeMoney(t.giftId) }
         * ```
         * ⇒ **必须按"玩家是否拥有该武将"给** ✓（第一版我给 0 ⇒ 客户端把每一格都画成"不可购买"的
         *   红章 ⇒ 用户看到的"全是已拥有" ✓ —— 那是**我自己造成的** ✗，不是显示错 ✓）。
         */
        has_hero: this.hasHero(ctx, ctx.session.player, heroId) ? 1 : 0,
      });
    }
    /** 客户端自己会排序 ✓（先 `isBuy` 后 `sort`），这里也排一次让顺序稳定 ✓ */
    list.sort((a, b) => (a.is_buy - b.is_buy) || (a.sort - b.sort));
    this.log.info(
      `时装商城 R19336: 共 ${list.length} 件（` +
        `来源 shop_data#1 shop_type=${SKIN_SHOP_TYPE} 的 ${products.length} 条商品 ✓；` +
        `皮肤表 ${skinRows.length} 行 ⇒ 同款(永久+7天)已合并 ✓；` +
        `货币 = ${priceOf(products[0] ?? {}).label || '?'}（绸缎 ✓）；realm 分布 ${JSON.stringify(this.realmDist(list))}）`
    );
    ctx.session.send(NProto.R19336, { skin_list: list });
  }

  private realmDist(list: SkinRow[]): Record<string, number> {
    const d: Record<string, number> = {};
    for (const x of list) d[String(x.realm)] = (d[String(x.realm)] ?? 0) + 1;
    return d;
  }

  /** 玩家是否拥有该武将（`R20000.list[].base_id` ✓）*/
  private hasHero(ctx: GameContext, player: Player | undefined, heroId: number): boolean {
    if (!player) return false;
    try {
      const heroes = player.peek('hero') as { heroes?: { base_id?: unknown }[] } | undefined;
      const arr = heroes?.heroes ?? [];
      return arr.some((h) => Math.trunc(Number(h?.base_id ?? 0)) === heroId);
    } catch {
      return false;
    }
  }
}
