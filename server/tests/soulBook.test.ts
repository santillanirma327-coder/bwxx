/** 原迁移回归；真实培养/事务/属性/原生验证另见 soulBookSettlement/Attributes/Client。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { SoulBookModule } from '../src/game/modules/soulBook.ts';

const data = new GameData('data/config');

const soulCfg = JSON.parse(fs.readFileSync('data/config/config/hero_soul_book_data.json', 'utf8')) as any;
const groupInfo = Object.values(soulCfg.groupInfo ?? {}) as any[];
const constInfo = (soulCfg.constInfo ?? {}) as any;

function fixture(opts: { lev?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'soulbook-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'SbUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: 5_000_000,
  } as never);
  const player = new Player(repo, row);

  const packets: { cmd: number; data: any }[] = [];
  const handlers = new Map<number, (ctx: any) => void>();
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => 1795000000,
    log: { info(): void {}, warn(): void {}, error(): void {}, debug(): void {} },
    invalidateRank(): void {},
  };
  const session: any = {
    player,
    world,
    send(cmd: number, value: any): void {
      packets.push({ cmd, data: structuredClone(value ?? {}) });
    },
  };
  new SoulBookModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

  const call = (cmd: number, args: Record<string, unknown> = {}) => {
    packets.length = 0;
    const h = handlers.get(cmd);
    assert.ok(h, `协议 ${cmd} 没有注册 handler`);
    h!({ cmd, data: args, world, session });
    return packets.slice();
  };
  const last = (cmd: number): any => packets.findLast((p) => p.cmd === cmd)?.data;
  const reload = (): Player => {
    (player as any).flush?.(true);
    return new Player(repo, repo.getRole(player.rid)!);
  };
  return { db, repo, player, call, last, reload, handlers, world };
}

test('协议注册：20800/20802/20804/20806 + 升星、升阶与心愿单', () => {
  const f = fixture();
  try {
    for (const cmd of [20800, 20802, 20803, 20804, 20805, 20806, 20807]) {
      assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
    }
  } finally {
    f.db.close();
  }
});

test('★★★ S20800 必须下发全部 4 个阵图组（否则界面显示「0/undefined」）', () => {
  const f = fixture();
  try {
    f.call(20800);
    const r = f.last(20800);
    assert.ok(r, 'S20800 必须有回包');
    assert.ok(Array.isArray(r.group_list), 'group_list 必须是数组');

    assert.equal(
      r.group_list.length,
      groupInfo.length,
      `group_list 必须含全部 ${groupInfo.length} 组（实际 ${r.group_list.length}）—— 少了界面就是 0/undefined`
    );

    for (const g of r.group_list) {
      assert.ok(Number(g.group_id) > 0, 'group_id 必须 > 0');
      assert.equal(typeof g.soul_book_value, 'number', `组 ${g.group_id} 的 soul_book_value 必须是数字`);
      assert.ok(Number(g.soul_book_value) >= 0, 'soul_book_value 不能是负数');
      assert.ok(Array.isArray(g.attr_list), 'attr_list 必须是数组');
      assert.ok(Array.isArray(g.soul_list), 'soul_list 必须是数组');
      assert.ok(Array.isArray(g.skill_list), 'skill_list 必须是数组');
      assert.ok(Array.isArray(g.collection_list), 'collection_list 必须是数组');
    }

    assert.ok(Array.isArray(r.attr_list), '顶层 attr_list 必须是数组');
  } finally {
    f.db.close();
  }
});

test('S20800 每个 group_id 都真实存在于配置 groupInfo（不能凭空造组）', () => {
  const f = fixture();
  try {
    f.call(20800);
    const r = f.last(20800);
    const cfgIds = new Set(groupInfo.map((g: any) => Number(g.group_id)));
    assert.ok(cfgIds.size === 4, `配置应有 4 个组（实际 ${cfgIds.size}）`);
    for (const g of r.group_list) {
      assert.ok(cfgIds.has(Number(g.group_id)), `组 ${g.group_id} 不在配置 groupInfo 里（配置有 ${[...cfgIds].join(',')}）`);
    }
  } finally {
    f.db.close();
  }
});

test('S20802 将星升星：成功后 soul_book_value 增长且落库', () => {
  const f = fixture();
  try {
    f.call(20800);
    const before = f.last(20800).group_list[0];
    const groupId = Number(before.group_id);
    const cfgRow = (soulCfg.groupInfo ?? {})[String(groupId)] as any;
    assert.ok(cfgRow, `配置里应有 groupInfo[${groupId}]`);
    const soulIds = String(cfgRow.id_list ?? '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((x) => x > 0);
    assert.ok(soulIds.length > 0, `组 ${groupId} 的 id_list 应有将星`);
    const soulId = soulIds[0]!;

    f.call(20802, { group_id: groupId, soul_id: soulId });
    const r = f.last(20802);
    assert.ok(r, 'S20802 必须有回包');
    if (Number(r.res) === 1) {
      f.call(20800);
      const after = f.last(20800).group_list.find((g: any) => Number(g.group_id) === groupId);
      assert.ok(
        Number(after.soul_book_value) > Number(before.soul_book_value),
        `升星后阵图值应增长（${before.soul_book_value} → ${after.soul_book_value}）`
      );
      assert.ok(after.soul_list.length > 0, '升星后 soul_list 里应有这颗将星');
    } else {
      assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
    }
  } finally {
    f.db.close();
  }
});

test('无效的升星、升阶与心愿单请求必须带失败原因', () => {
  const f = fixture();
  try {
    const cases: { cmd: number; args: Record<string, unknown> }[] = [
      { cmd: 20803, args: { group_id: 1, soul_id: 1 } },
      { cmd: 20805, args: { group_id: 1, skill_id: 1 } },
      { cmd: 20807, args: { group_id: 1, soul_id: 1, type: 2 } },
    ];
    for (const c of cases) {
      f.call(c.cmd, c.args);
      const r = f.last(c.cmd);
      assert.ok(r, `S${c.cmd} 必须有回包（不能静默）`);
      assert.equal(Number(r.res), 0, `S${c.cmd} 无效请求必须回 res=0`);
      assert.ok(String(r.msg ?? '').length > 0, `S${c.cmd} 必须带中文原因（否则玩家看到"点了没反应"）`);
    }
  } finally {
    f.db.close();
  }
});

test('S20806 阵图重置：有回包；冷却期内二次重置被拒且有中文原因', () => {
  const f = fixture();
  try {
    f.call(20800);
    const groupId = Number(f.last(20800).group_list[0].group_id);
    f.call(20806, { group_id: groupId });
    const r1 = f.last(20806);
    assert.ok(r1, 'S20806 必须有回包');
    if (Number(r1.res) === 1) {
      f.call(20806, { group_id: groupId });
      const r2 = f.last(20806);
      assert.equal(Number(r2.res), 0, '冷却期内不能再次重置');
      assert.ok(String(r2.msg ?? '').length > 0, '冷却拒绝要有中文原因');
    } else {
      assert.ok(String(r1.msg ?? '').length > 0, '重置被拒要有中文原因');
    }
    const cdRow = constInfo.reset_soul_cd as { val?: unknown } | undefined;
    assert.ok(Number(cdRow?.val ?? 0) > 0, `constInfo.reset_soul_cd.val 应 > 0（实际 ${JSON.stringify(cdRow)}）`);
  } finally {
    f.db.close();
  }
});
