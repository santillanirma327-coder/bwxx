/**
 * 军团战 / 攻城战（`S18125~18135`，11 个协议）单元测试
 * —— 2026-10-24 随模块从 DSH 分支移植（本仓库原先这段未实现）
 *
 * ## 协议（实测字段）
 * ```
 * S18125 {}          → R18125 { is_cls, status, challenge_stime, challenge_etime, challenge_times, box_etime }
 * S18126 {}          → R18126 { city_occupy[] }
 * S18127/18128/18129/18130 {} → 军团榜 / 个人榜 / 全军团榜 / 全个人榜
 * S18131 {}          → R18131 { all_num, type, award_list[] }
 * S18132 { pos }     → R18132 { code, msg, pos, role_id, role_name, award_id }
 * S18133 { city_id } → R18133 { code, msg, damage }
 * S18134 {}          → R18134 { has_box, is_before }
 * S18135 {}          → R18135 { my_zone_id, zone_list[] }
 * ```
 * ⚠️ **`18132`/`18133` 用 `code` 不用 `res`** —— 跟 `R16002`（邮件）一个路数，
 *    断言时别找 `res`（会一直是 `undefined`）。
 *
 * 运行（在 `server/` 下，**不要用 `node --test`**）：
 * ```
 * node tests/guildWar.test.ts
 * ```
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { GuildWarModule } from '../src/game/modules/guildWar.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config');

function fixture(opts: { lev?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'guildwar-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'GwUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: 5_000_000,
  } as never);
  const player = new Player(repo, row);
  addRes(player, RES_ATTR.gold, 5_000_000);
  const BASES = [105090, 105100, 105110, 105120, 105060, 105070];
  player.set('hero', {
    heroes: BASES.map((b, i) => createHero(b, i + 1, 220, 9)),
    next_id: 7,
    max_num: 200,
    buy_count: 0,
  });
  player.set('formation', { pos: { '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 } });

  const packets: { cmd: number; data: any }[] = [];
  const handlers = new Map<number, (ctx: any) => void>();
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => 1795000000,
    log: { info(): void {}, warn(): void {}, error(): void {}, debug(): void {} },
    invalidateRank(): void {},
    rankEntries: () => [{ player }],
  };
  const session: any = {
    player,
    world,
    send(cmd: number, value: any): void {
      packets.push({ cmd, data: structuredClone(value ?? {}) });
    },
  };
  new GuildWarModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

  const call = (cmd: number, args: Record<string, unknown> = {}) => {
    packets.length = 0;
    const h = handlers.get(cmd);
    assert.ok(h, `协议 ${cmd} 没有注册 handler`);
    h!({ cmd, data: args, world, session });
    return packets.slice();
  };
  const last = (cmd: number): any => packets.findLast((p) => p.cmd === cmd)?.data;
  return { db, repo, player, call, last, handlers };
}

test('11 个协议 18125~18135 全部注册', () => {
  const f = fixture();
  try {
    for (let cmd = 18125; cmd <= 18135; cmd++) {
      assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
    }
  } finally {
    f.db.close();
  }
});

test('S18125 基础信息：状态与三个时间戳字段齐全', () => {
  const f = fixture();
  try {
    f.call(18125);
    const r = f.last(18125);
    assert.ok(r, 'S18125 必须有回包');
    for (const k of ['is_cls', 'status', 'challenge_stime', 'challenge_etime', 'challenge_times', 'box_etime']) {
      assert.equal(typeof r[k], 'number', `缺字段 ${k}`);
    }
    /** 时间戳必须是**绝对时刻**，不能是 0（否则客户端倒计时显示不出）*/
    assert.ok(Number(r.challenge_etime) > 0, '挑战结束时间必须 > 0');
    assert.ok(Number(r.box_etime) > 0, '宝箱结束时间必须 > 0');
    /** 铁律：`periodEndTs` 不能写成 `now + 时长` 那种相对值 —— 这里用区间粗验 */
    assert.ok(
      Number(r.challenge_stime) <= Number(r.challenge_etime),
      `开始时间不应晚于结束时间（${r.challenge_stime} vs ${r.challenge_etime}）`
    );
  } finally {
    f.db.close();
  }
});

test('S18126 城池：city_occupy 是数组（空也要给 []）', () => {
  const f = fixture();
  try {
    f.call(18126);
    const r = f.last(18126);
    assert.ok(r, 'S18126 必须有回包');
    assert.ok(Array.isArray(r.city_occupy), 'city_occupy 必须是数组（客户端直接遍历，undefined 会抛异常）');
  } finally {
    f.db.close();
  }
});

test('S18131 宝箱列表：all_num/type/award_list 结构正确', () => {
  const f = fixture();
  try {
    f.call(18131);
    const r = f.last(18131);
    assert.ok(r, 'S18131 必须有回包');
    assert.equal(typeof r.all_num, 'number', '缺 all_num');
    assert.equal(typeof r.type, 'number', '缺 type');
    assert.ok(Array.isArray(r.award_list), 'award_list 必须是数组');
    for (const a of r.award_list) {
      assert.ok(Number(a.pos) >= 0, '每个宝箱要有 pos');
    }
  } finally {
    f.db.close();
  }
});

test('★ S18132 领宝箱用 `code`（不是 `res`）；没资格必须给中文 msg', () => {
  const f = fixture();
  try {
    f.call(18132, { pos: 1 });
    const r = f.last(18132);
    assert.ok(r, 'S18132 必须有回包');
    /**
     * ⚠️ 这个协议的回包字段是 **`code`**，没有 `res`：
     *   客户端 `on18132` 判的是 `1 == code` 成功 / 否则弹 `msg`。
     *   写测试时找 `res` 会一直拿到 `undefined` ✗
     */
    assert.ok('code' in r, '必须回 code 字段');
    assert.equal(r.res, undefined, '这个协议**不应该**有 res 字段（字段名是 code）');
    assert.equal(Number(r.pos), 1, 'pos 要回显');
    if (Number(r.code) !== 1) {
      assert.ok(String(r.msg ?? '').length > 0, '领不了要有中文原因（没资格/没军团/已领）');
    }
  } finally {
    f.db.close();
  }
});

test('★ S18133 挑战用 `code`；没军团/没资格必须给中文 msg', () => {
  const f = fixture();
  try {
    f.call(18133, { city_id: 1 });
    const r = f.last(18133);
    assert.ok(r, 'S18133 必须有回包');
    assert.ok('code' in r, '必须回 code 字段');
    assert.equal(r.res, undefined, '这个协议**不应该**有 res 字段');
    if (Number(r.code) !== 1) {
      assert.ok(String(r.msg ?? '').length > 0, '打不了要有中文原因');
      assert.equal(Number(r.damage ?? 0), 0, '没打成时 damage 应为 0');
    } else {
      assert.ok(Number(r.damage) >= 0, 'damage 不能是负数');
    }
  } finally {
    f.db.close();
  }
});

test('S18134 红点：has_box / is_before 只能是 0/1', () => {
  const f = fixture();
  try {
    f.call(18134);
    const r = f.last(18134);
    assert.ok(r, 'S18134 必须有回包');
    assert.ok([0, 1].includes(Number(r.has_box)), `has_box 应为 0/1（实际 ${r.has_box}）`);
    assert.ok([0, 1].includes(Number(r.is_before)), `is_before 应为 0/1（实际 ${r.is_before}）`);
  } finally {
    f.db.close();
  }
});

test('S18135 战区：my_zone_id 与 zone_list 结构正确', () => {
  const f = fixture();
  try {
    f.call(18135);
    const r = f.last(18135);
    assert.ok(r, 'S18135 必须有回包');
    assert.equal(typeof r.my_zone_id, 'number', '缺 my_zone_id');
    assert.ok(Array.isArray(r.zone_list), 'zone_list 必须是数组');
    /** 自己的区服必须在列表里（客户端用它高亮"我的战区"）*/
    if (r.zone_list.length > 0) {
      const ids = r.zone_list.map((z: any) => Number(z.zone_id ?? z.id ?? 0));
      assert.ok(
        ids.includes(Number(r.my_zone_id)) || ids.includes(1),
        `zone_list 应包含自己的战区（my_zone_id=${r.my_zone_id}, 列表=${ids.join(',')}）`
      );
    }
  } finally {
    f.db.close();
  }
});

test('四个榜单：字段名各不相同，前两个要传 city_id', () => {
  const f = fixture();
  try {
    /**
     * ★ 四个榜单的**列表字段名都不一样**（实测 recv.json）：
     * ```
     * S18127 {city_id} → R18127 { city_guild_rank[], my_rank, my_gmb_num, my_gdamage, my_zone_id }
     * S18128 {city_id} → R18128 { city_role_rank[],  my_rank, my_damage, my_zone_id }
     * S18129 {}        → R18129 { guild_rank[],      my_rank, my_gmb_num, my_city_num, my_gdamage, my_zone_id }
     * S18130 {}        → R18130 { role_rank[],       my_rank, my_damage, my_zone_id }
     * ```
     * 我原来猜 `rank_list`/`list` ⇒ 全部落空 ✗（必须对着 recv.json 抄字段名）
     */
    const cases: { cmd: number; args: Record<string, unknown>; listKey: string }[] = [
      { cmd: 18127, args: { city_id: 1 }, listKey: 'city_guild_rank' },
      { cmd: 18128, args: { city_id: 1 }, listKey: 'city_role_rank' },
      { cmd: 18129, args: {}, listKey: 'guild_rank' },
      { cmd: 18130, args: {}, listKey: 'role_rank' },
    ];
    for (const c of cases) {
      f.call(c.cmd, c.args);
      const r = f.last(c.cmd);
      assert.ok(r, `S${c.cmd} 必须有回包`);
      assert.ok(Array.isArray(r[c.listKey]), `S${c.cmd} 的 ${c.listKey} 必须是数组（实际字段：${Object.keys(r).join(',')}）`);
      assert.equal(typeof r.my_rank, 'number', `S${c.cmd} 缺 my_rank`);
      assert.equal(typeof r.my_zone_id, 'number', `S${c.cmd} 缺 my_zone_id`);
    }
    /** 两个带 city_id 的协议要把 city_id 回显 */
    f.call(18127, { city_id: 3 });
    assert.equal(Number(f.last(18127).city_id), 3, 'S18127 的 city_id 要回显');
    f.call(18128, { city_id: 3 });
    assert.equal(Number(f.last(18128).city_id), 3, 'S18128 的 city_id 要回显');
  } finally {
    f.db.close();
  }
});
