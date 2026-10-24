# 大汉皇陵「每次登录都自动弹出」

## 现象

用户反馈：**每次登录都会跳转到大汉皇陵界面**。

## 根因：`sign` 字段被硬编码

客户端 `scmd11060Handler`（`R11060` 的处理）：

```js
prototype.scmd11060Handler = function(t) {
  var e = t.netData;
  if (e) {
    if (0 == e.hero_list.length) {          // 没组队时
      if (2 != e.sign) this.openHeroMainUi();   // ← 不是 2 就自动弹「选武将」界面
      else { …只是把界面关掉… }
      return …
    }
    …正常填充 mainUiDt…
  }
}
```

而 `sign` 的两种取值对应**两种不同场景**：

```js
// ① 进场自动拉数据（每个模块的 reqDataBeforeEnter 都会调）
reqDataBeforeEnter = function() {
  …
  this.send11060(2)      // ← sign=2：只是拿数据，不要弹界面
}

// ② 玩家主动点「古迹冒险」按钮
clkAdv = function() {
  …
  this.mainUiDt && 0 != this.mainUiDt.heroLs.length
    ? (this.openMainUi(), this.send11060(2))    // 已有队伍 → 自己开界面 + 拉数据
    : this.send11060(1)                          // 没队伍 → sign=1，让服务端"触发"选武将界面
}
```

**服务端原来在 `snapshot()` 里把 `sign` 写死成 `1`**：

```ts
// ❌ 修前
return {
  sign: 1,          // ← 不管客户端请求的是几，都回 1
  end_time: endTime,
  …
}
```

于是客户端进场那次自动拉数据（`sign=2`）收到 `sign:1` →
`2 != 1` 成立 → **每次都自动弹出大汉皇陵**。

## 修法

**原样回传客户端请求里的 `sign`**：

```ts
// ✅ 修后
private onEnterAdv(ctx: GameContext): void {
  …
  /**
   * ★★ 必须把客户端传来的 `sign` 原样回包，不能固定成 1。
   *   客户端进场自动拉数据用 sign=2，只有玩家主动点按钮才是 sign=1。
   */
  const sign = Number(ctx.data.sign ?? 2) || 2;
  ctx.session.send(NProto.R11060, this.snapshot(ctx, save, sign));
  …
}

private snapshot(ctx: GameContext, save: AdvSave, sign = 1) {
  return { sign, end_time: endTime, … }
}
```

> `snapshot()` 里还有一个调用点（`onExplore` 探索完刷新，第 606 行）
> **保持默认 1 是对的** —— 那时玩家已经在界面里了。

## 实测（`server/tools/advAutoOpenTest.ts`）

```
① 模拟进场自动拉数据 send11060(sign=2)
   回包 sign=2  hero_list=5 人  cur_layer=1
   ✅ 进场拉数据不会弹界面  sign=2, 队伍=5
   ✅ sign 回传正确(=2)

② 模拟玩家主动点按钮 send11060(sign=1)
   回包 sign=1  hero_list=5 人
   ✅ sign 回传正确(=1)
   ✅ 有队伍（界面能正常显示）  队伍 5 人

③ 网格数据完整性
   grid_list=64 格  kill_num=0  status=1
   ✅ 网格非空

===== 5 通过 / 0 失败 =====
```

## 教训

**客户端的「请求参数」如果是用来区分场景的，服务端必须原样回传。**
写死一个值会让「自动拉数据」和「用户主动打开」两种场景混在一起。

同类问题还有一处值得警惕：`R18051` 的 `hp/hp_max`（军团副本血条）
—— 那个是**服务端主动造**的数据，不涉及回传，没有这个问题。
