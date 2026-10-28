/**
 * ★★★ **未实现协议的「止血」模块**（`stopgap.ts`）—— 2026-10-06 新增。
 *
 * ## 为什么需要它（这是本项目一个**隐蔽但严重**的坑）
 *
 * 网关对"客户端会发、服务端没注册"的协议有一个兜底：只要协议表里有它的 schema，
 * 就回一个**全默认值的包**（`gateway.ts:219`）。
 * 而 `codec.ts:413-429` 的 `defaultForField` 对 **`code` / `res` 字段返回 1（成功）**！
 *
 * ```
 * res:0 → 客户端弹错误提示（玩家知道"没开放"）
 * res:1 → 客户端以为成功，继续往下走 → **卡死或状态错乱**
 * ```
 *
 * 实证（`docs/MISSING-FEATURES.md` §3）：
 * - `S14030`（好友切磋）：回 `res=1` ⇒ 客户端**直接进战斗场景等数据** ⇒ **永远等不到**；
 * - `S31802`（龙战于野挑战）：回 `res=1` ⇒ 客户端等永远不来的 `R31803` ⇒ 卡住。
 *
 * ## 本模块做什么
 * 只把这几条**会卡住玩家**的协议**显式注册成"明确失败"**（`res:0` + 一句人话），
 * 让客户端弹提示而不是傻等。
 *
 * ⚠️ **这不是"实现"** —— 是**止血**。真正做完对应系统后，应当把这里的注册**删掉**，
 *    在各自的模块里实现（`register()` 是 Map，后加载的会覆盖，但**别依赖这个**——
 *    显式删掉更清楚）。
 *
 * ⚠️ **只放"回默认包会卡住玩家"的协议**。那些"默认包无害"（比如只是红点不消）的
 *    不往这里塞 —— 避免这个文件变成一个掩盖问题的垃圾桶。
 */
import { NProto } from '../../protocol/consts.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
/**
 * ★ `S15005`（今天已膜拜的榜单）要复用 `rank.ts` 的既有膜拜存档
 *   （`{day, types[]}`，它自己跨天清空），不在本模块另存一份。
 */
import { getWorshipSave } from './rank.ts';
import { previewPlayer } from '../services/previewPlayer.ts';

/** 统一的"暂未开放"文案（与其它模块风格一致） */
const NOT_OPEN = '该功能暂未开放';

export class StopgapModule implements GameModule {
  readonly name = 'stopgap';

  register(reg: ModuleRegistrar): void {
    /**
     * ⚠️ **`S14030`（好友切磋）已从本文件删除** —— 2026-10-28 反向迁移时。
     *
     * 本仓库**已有真实实现**：`playerDuel.ts` 注册了 `14030`。
     * 如果这里再注册一次，`reg.on` 是 **Map 覆盖语义** ⇒ 会用"暂未开放"的桩
     * **顶掉真实的对战逻辑** ✗
     *
     * ⇒ 按本文件头的规矩：**本仓库已实现的协议，一律不进止血模块** ✓
     */

    /**
     * ⚠️ **`S31802`（龙战于野挑战）已删除** —— 2026-10-10。
     *
     * 原来这里是「止血」：回 `res=0` + 文案，因为 `res=1` 时客户端会**等永远不来的 `R31803`**。
     * 现在 **`dzr.ts` 已完整实现 `31801~31821`**（战果 `R31803` 会真的推），
     * 所以按本文件头的规矩**把这条从止血里删掉**（`reg.on` 是 Map 覆盖，留着会互相顶掉）。
     *
     * 同理删掉的还有 `S31808`（战报已读）—— 它现在归 `dzr.ts`（要落 `log_read_st`）。
     */

    /* ============ 以下 7 条：小协议，出处明确、成本极低（2026-10-06 补） ============ */

    /**
     * ⚠️ **`S11101` / `S11102`（读/存设置）已从本文件删除** —— 2026-10-28 反向迁移时。
     *
     * 本仓库**已有真实实现**：`systemSettings.ts` 注册了 `11101` / `11102`。
     * 这里再注册会用桩顶掉它（`reg.on` = Map 覆盖）✗
     */

    /**
     * `S11203 {}` → `R11203 {type_list:[{type,msg}]}` —— **主城滚动提示**。
     * `S11204 {type}` → **无 R11204** —— 提示被点击的上报。
     *
     * 出处：客户端 `:5751`（拉列表）/ `:5763`（点击上报）；
     * 朋友那份 `misc.py` 的 `city_tips` 注释「局域网无私聊/传闻等提示, **回空**」、
     * `city_tips_click` 注释「协议表无 R11204, **静默吃掉**（避免落入自动空响应）」。
     *
     * ⚠️ `11204` 要**注册但不回包**：不注册的话网关会回默认包（`res` 默认 **1**），
     *   虽然客户端没人监听，但日志会一直刷「未知协议号」。
     */
    reg.on(NProto.S11203, (ctx: GameContext) => {
      ctx.session.send(NProto.R11203, { type_list: [] });
    });
    reg.on(NProto.S11204, () => {
      /* 点击上报：只落状态、**不回包**（协议表里没有 R11204） */
    });

    /**
     * `S15005 {}` → `R15005 {type_list:[{type}]}` —— **今天已膜拜过的榜单类型**。
     *
     * 出处：客户端 `:28309`；朋友那份 `rank.py` 的 `worship_list` 注释
     * 「今天已膜拜的榜单」。
     *
     * ★ **这就是"膜拜红点永远消不掉"的原因** —— 原来没实现，
     *   客户端拿不到"已膜拜"清单，红点自然不灭。
     *
     * 数据源直接用本仓库既有的膜拜存档（`rank.ts` 的 `getWorshipSave`，
     * `{day, types[]}`，跨天由它自己清空）。
     */
    reg.on(NProto.S15005, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      const w = getWorshipSave(previewPlayer(player));
      /** 存档里的 `day` 是 `YYYY-MM-DD`；不是今天 ⇒ 当没膜拜过 */
      const day = new Date((ctx.world.now() + 28800) * 1000).toISOString().slice(0, 10);
      const today = w.day === day ? w.types : [];
      ctx.session.send(NProto.R15005, { type_list: today.map((ty) => ({ type: ty })) });
    });

    /**
     * ⚠️ **`S14208`（竞技场战报已读）已从本文件删除** —— 2026-10-28 反向迁移时。
     *
     * 本仓库**已有真实实现**：`arena.ts` 注册了 `14208`。
     * 这里再注册会用空实现顶掉它（`reg.on` = Map 覆盖）✗
     */

    /**
     * ⚠️ **`S31808`（龙战于野 战报已读）已删除** —— 2026-10-10，移交 `dzr.ts`：
     * 它现在要真的把 `log_read_st` 落进 `dzr` 存档（消红点靠的就是它），
     * 这里的空实现会把真实注册顶掉（`reg.on` = Map 覆盖）。
     *
     * 出处：朋友那份 `pvp2.py` 的 `dzr_read_logs`：
     * 「战报已读（无 R31808, 客户端本地已消红点, 只落存档）」。
     */

    /**
     * `S14046 {}` → `R14046 {like_num}` —— **今日剩余点赞数**。
     *
     * 出处：朋友那份 `misc.py` 的 `video_like_num` 注释
     * 「局域网无录像生态, **回 0**（客户端不亮红点）」。
     */
    reg.on(NProto.S14046, (ctx: GameContext) => {
      ctx.session.send(NProto.R14046, { like_num: 0 });
    });
  }
}
