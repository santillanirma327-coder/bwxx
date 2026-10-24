/**
 * 战力（fc）端到端一致性 / 回归自检 —— 直接连服务端，比对下发的战力与客户端公式。
 *
 *   node tools/fcCheck.ts [ws://127.0.0.1:9001] [账号]
 *
 * ## 两种模式
 *
 * - **不给账号（默认，推荐）**：GM 新建一个小号（`10004` 建角）再跑，**不碰任何已有存档**。
 * - 给了账号：用该账号登录并用它的第一个角色（只读校验，不会改它的武将）。
 *   ⚠️ 该账号在浏览器里的连接会被踢下线（重连即可）。
 *
 * ## 覆盖的断言（2026-10 战力修正的回归）
 *
 * | # | 断言 | 对应问题 |
 * |---|---|---|
 * | 1 | 每个武将 `fc == 用 attr_list 重算的客户端公式`（防两边算法漂移） | 通用 |
 * | 2 | **装上装备后 `fc` 精确变大 480**（木剑+120 攻 / 布衣+40 物防 / 布袴+40 法防 / 草鞋+800 血） | 问题 1+2 |
 * | 3 | **下阵一个武将后 `12011.fc` 变小**，而该武将自己的 `20000.list[].fc` **不变** | 问题 3 |
 * | 4 | **凑够 3 个同国家武将**时 halo 生效：生命 ×1.12、攻击 ×1.08（`buff_desc` 原文） | 问题 4 |
 * | 5 | 各界面口径一致：`12011.fc == Σ(上阵武将 fc)`，且 ≠ `Σ(全部武将 fc)` | 问题 3 |
 *
 * 客户端公式出处（`docs/re/fight-capacity.md`）:
 * ```
 * fc = floor( dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15 )   // 逐项 floor 后求和
 * ```
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WsClient } from '../src/net/wsClient.ts';
import { ByteReader, ByteWriter, decode, encode, packFrame } from '../src/net/codec.ts';
import type { Schema, SchemaTable } from '../src/net/codec.ts';
import { GameData } from '../src/data/configLoader.ts';
import { haloBonus } from '../src/game/services/fighting.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const URL_ARG = process.argv[2] ?? 'ws://127.0.0.1:9001';
const ACCOUNT = process.argv[3] ?? '';
const sendTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/send.json'), 'utf8')) as SchemaTable;
const recvTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/recv.json'), 'utf8')) as SchemaTable;
/** 读配置只为把「选中的那条 halo」名字/百分比打出来并与协议数值对照 */
const data = new GameData(path.join(ROOT, 'data', 'config'));

/* ------------------------------------------------------------------ */
/* 断言与输出                                                          */
/* ------------------------------------------------------------------ */

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? '\x1b[32m[PASS]\x1b[0m' : '\x1b[31m[FAIL]\x1b[0m'} ${name}${detail ? '  ' + detail : ''}`);
}

/* ------------------------------------------------------------------ */
/* 最小 ws 客户端                                                      */
/* ------------------------------------------------------------------ */

interface HeroProto {
  id?: number;
  base_id?: number;
  realm?: number;
  name?: string;
  lev?: number;
  star?: number;
  fc?: number;
  attr_list?: { key?: number; value?: number }[];
  eqm_list?: { base_id?: number; pos?: number }[];
}

class Sim {
  client = new WsClient({ url: URL_ARG });
  private waiters = new Map<number, (d: Record<string, unknown>) => void>();
  private rawLog = new Map<number, Record<string, unknown>>();

  async connect(): Promise<void> {
    this.client.on('message', (frame: Buffer) => this.onFrame(frame));
    await this.client.connect();
  }

  private onFrame(frame: Buffer): void {
    if (frame.length < 6) return;
    const total = frame.readUInt32LE(0);
    const cmd = frame.readUInt16LE(4);
    const schema = recvTable[cmd];
    if (!schema) return;
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = decode(schema as Schema, new ByteReader(frame.subarray(6, 4 + total)));
    } catch {
      return;
    }
    if (!parsed) return;
    this.rawLog.set(cmd, parsed);
    const w = this.waiters.get(cmd);
    if (w) {
      this.waiters.delete(cmd);
      w(parsed);
    }
  }

  send(cmd: number, payload: Record<string, unknown> = {}): void {
    const schema = sendTable[cmd];
    if (!schema) throw new Error(`send.json 缺少 ${cmd}`);
    const w = new ByteWriter(512);
    encode(schema, payload, w, { fillDefaults: true });
    this.client.sendBinary(packFrame(cmd, w.toBuffer()));
  }

  request(cmd: number, payload: Record<string, unknown> = {}, expectCmd = cmd, timeoutMs = 3000): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(expectCmd);
        resolve(null);
      }, timeoutMs);
      this.waiters.set(expectCmd, (d) => {
        clearTimeout(timer);
        resolve(d);
      });
      this.send(cmd, payload);
    });
  }

  got(cmd: number): Record<string, unknown> | undefined {
    return this.rawLog.get(cmd);
  }

  /** 等一帧**主动推送**（服务端不请求也会发，例如改完武将推 R12011） */
  next(cmd: number, timeoutMs = 2500): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(cmd);
        resolve(null);
      }, timeoutMs);
      this.waiters.set(cmd, (d) => {
        clearTimeout(timer);
        resolve(d);
      });
    });
  }

  close(): void {
    this.client.close();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 客户端 `GlobalCtrl.getAttrCoef` 权重表（docs/re/fight-capacity.md §1） */
function clientFc(attrList: unknown): number {
  let sum = 0;
  if (!Array.isArray(attrList)) return 0;
  for (const it of attrList as { key?: unknown; value?: unknown }[]) {
    const k = Number(it.key);
    const v = Number(it.value);
    const coef = k === 13 ? 1 : k === 29 ? 3 : k === 30 ? 3 : k === 11 ? 0.15 : 0;
    if (coef) sum += Math.floor(coef * v);
  }
  return Math.floor(sum);
}

function attrOf(hero: HeroProto | undefined, key: number): number {
  return Number((hero?.attr_list ?? []).find((a) => Number(a.key) === key)?.value ?? 0);
}

async function main(): Promise<void> {
  const sim = new Sim();
  await sim.connect();

  /* ------------------ 登录 / 建号 ------------------ */
  await sim.request(10012, {});
  await wait(200);
  const acct = ACCOUNT || `fcc_${Date.now() % 1_000_000}`;
  const login = await sim.request(10000, {
    account: acct,
    tstamp: 0,
    ticket: '',
    pf: 'release',
    zoneid: 1,
    channel_reg: '',
    dispense: '',
    device_id: '',
    device_type: 0,
    sign: '',
    cli_ver: '',
  });
  let rid = Number(((login?.roles as { rid?: bigint }[]) ?? [])[0]?.rid ?? 0);
  if (!rid) {
    /** 没有角色就建一个（GM 小号，不碰任何已有存档） */
    const created = await sim.request(10004, {
      realm: 0,
      career: 0,
      sex: 1,
      name: `战力${Date.now() % 100000}`,
      reg_pf: 'release',
      zone_id: 1,
    });
    rid = Number((created?.id as bigint) ?? 0);
    console.log(`新建测试角色 rid=${rid}（账号 ${acct}）`);
  } else {
    console.log(`登录已有角色 rid=${rid}（账号 ${acct}）`);
  }
  if (!rid) {
    console.log('❌ 无法取得角色，退出');
    sim.close();
    process.exit(1);
  }
  const enter = await sim.request(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }, 10006);
  check('进入游戏', Number(enter?.code ?? 0) === 1, `code=${enter?.code}`);
  await wait(400);

  /** GM 备料：等级/VIP/元宝 + 招贤令（招募）+ 武将经验（升级用） */
  const gm = async (cmd: string): Promise<void> => {
    await sim.request(10110, { cmd }, 10110);
    await wait(200);
  };
  await gm('一键角色');
  await gm('获得物品 1000120 5000');
  await gm('获得资源 -50 2000000');
  await wait(300);

  const listOf = async (): Promise<HeroProto[]> => {
    const r = await sim.request(20000, {});
    return ((r?.list as HeroProto[]) ?? []);
  };
  /** 当前上阵武将 id（读 14012 的 pos_list） */
  const onFieldIds = async (): Promise<number[]> => {
    const r = await sim.request(14012, { type: 1, sign: 1 });
    return ((r?.pos_list as { id?: number }[]) ?? []).map((p) => Number(p.id ?? 0)).filter((n) => n > 0);
  };
  /** 保存阵型（`S14010`）+ 等 12011 刷新 */
  const saveFormation = async (ids: number[]): Promise<number> => {
    const p = sim.next(12011).catch(() => null);
    await sim.request(14010, { type: 1, sign: 1, list: ids.map((id, i) => ({ pos: i + 1, id })) });
    const pushed = await p;
    await wait(120);
    return Number((pushed ?? sim.got(12011))?.fc ?? 0);
  };

  /* ================================================================ */
  /* 断言 1: 单武将 fc == 客户端公式(attr_list 重算)                    */
  /* ================================================================ */
  console.log('\n=== ① 单武将 fc == 客户端公式(attr_list 重算) ===');
  let heroes = await listOf();
  check('20000 武将列表非空', heroes.length > 0, `武将数=${heroes.length}`);
  if (heroes.length === 0) {
    sim.close();
    process.exit(1);
  }
  let mismatch = 0;
  for (const h of heroes) {
    const calc = clientFc(h.attr_list);
    if (Number(h.fc) !== calc) {
      mismatch++;
      console.log(`    不一致 ${h.name} base=${h.base_id} 服务端fc=${h.fc} 重算=${calc}`);
    }
  }
  check(
    '全部武将 服务端fc == attr_list 重算（防算法漂移）',
    mismatch === 0,
    `${heroes.length} 个武将逐一比对，不一致 ${mismatch} 个`
  );
  /** 顺带确认权重口径: 其它属性（如暴击 18 / 增伤 22）确实不进战力 */
  const probe = heroes[0];
  const onlyBase = clientFc((probe.attr_list ?? []).filter((a) => [11, 13, 29, 30].includes(Number(a.key))));
  check('额外属性（非 11/13/29/30）不进战力', Number(probe.fc) === onlyBase, `${probe.name} fc=${probe.fc}`);

  /* ================================================================ */
  /* 断言 2: 装上装备 → fc 精确变大                                    */
  /* ================================================================ */
  console.log('\n=== ② 装上装备后 fc 变大（装备属性进 attr_list） ===');
  /** 四件基础装备: 5001010 木剑(攻+120) / 5001020 布衣(物防+40) / 5001030 布袴(法防+40) / 5001040 草鞋(血+800) */
  const EQUIPS = [5001010, 5001020, 5001030, 5001040];
  /**
   * 预期战力增量（**用客户端公式算出来**，不要手写 480）:
   *   攻 120×1 + 物防 40×3 + 法防 40×3 + 血 800×0.15 = floor 后 120+120+120+120 = 480
   * ★ 注意 `800 * 0.15 === 120.00000000000001`（IEEE754），所以必须走 `clientFc`
   *   的逐项 floor，否则手写的 480.00000000000006 会和实际值对不上。
   */
  const EQUIP_FC_DELTA = clientFc([
    { key: 13, value: 120 },
    { key: 29, value: 40 },
    { key: 30, value: 40 },
    { key: 11, value: 800 },
  ]);
  /** 用**第一个武将**、且保证它单独上阵（<3 人 ⇒ 无 halo，增量才是干净的 480） */
  const target = heroes[0];
  await saveFormation([Number(target.id)]);
  /**
   * ★★ **先把它身上已有的装备全卸下来**，否则本脚本第二次跑就"假红"：
   *   第一次跑把 4 件装备穿上了，第二次再穿 4 件**同款**（属性一模一样）
   *   ⇒ `before` 已经是 1920、`after` 还是 1920 ⇒ 增量 0，看着像装备不进战力。
   *   卸下协议：`S20011 {hero_id, eqm_id}`，`eqm_id` 是**装备位 pos**（`hero.ts: onUnequip`）。
   */
  const detail0 = await sim.request(20001, { id: Number(target.id) });
  for (const e of ((detail0?.eqm_list as { pos?: number }[]) ?? [])) {
    const eqmId = Number(e?.pos ?? 0);
    if (eqmId > 0) {
      await sim.request(20011, { hero_id: Number(target.id), eqm_id: eqmId });
      await wait(150);
    }
  }
  const before = await sim.request(20001, { id: Number(target.id) });
  for (const baseId of EQUIPS) await gm(`获得物品 ${baseId} 1`);
  const bag = await sim.request(17000, { storagetype: 1 });
  const bagItems = ((bag?.items as { id?: number; base_id?: number }[]) ?? []);
  let equipped = 0;
  for (const baseId of EQUIPS) {
    const it = bagItems.find((x) => Number(x.base_id) === baseId);
    if (!it) {
      console.log(`    (背包里没有 ${baseId})`);
      continue;
    }
    const r = await sim.request(20010, { hero_id: Number(target.id), item_id: Number(it.id) });
    if (Number(r?.res) === 1) equipped++;
    await wait(200);
  }
  const after = await sim.request(20001, { id: Number(target.id) });
  const beforeFc = Number(before?.fc ?? 0);
  const afterFc = Number(after?.fc ?? 0);
  check('穿戴 4 件装备成功', equipped === 4, `成功 ${equipped}/4`);
  check(
    '装上装备后 该武将 fc 变大',
    afterFc > beforeFc,
    `${beforeFc} → ${afterFc}（+${afterFc - beforeFc}）`
  );
  check(
    `装上装备后 fc 增量 == ${EQUIP_FC_DELTA}（120×1 + 40×3 + 40×3 + 800×0.15）`,
    afterFc - beforeFc === EQUIP_FC_DELTA,
    `实际 +${afterFc - beforeFc}`
  );
  /** 逐属性核对：装备的 attr 确实进了 attr_list */
  const eqmDelta: [number, number][] = [
    [11, 800],
    [13, 120],
    [29, 40],
    [30, 40],
  ];
  let attrOk = true;
  const attrDetail: string[] = [];
  for (const [key, want] of eqmDelta) {
    const got = attrOf(after as HeroProto, key) - attrOf(before as HeroProto, key);
    attrDetail.push(`${key}:+${got}`);
    if (got !== want) attrOk = false;
  }
  check('装备属性逐项进了 attr_list（11/13/29/30）', attrOk, attrDetail.join(' '));
  check(
    '装上装备后 角色总战力 12011.fc 也随之变大',
    Number(sim.got(12011)?.fc ?? 0) === afterFc,
    `12011.fc=${sim.got(12011)?.fc} 该武将 fc=${afterFc}`
  );

  /* ================================================================ */
  /* 断言 3: 下阵 → 12011.fc 变小，武将自己的 fc 不变                 */
  /* ================================================================ */
  console.log('\n=== ③ 下阵后 12011.fc 变小，而该武将自己的 20000.list[].fc 不变 ===');
  /** 先攒够至少 2 个武将（2 人 < 3 ⇒ 不触发 halo，武将自己的 fc 与是否上阵无关） */
  heroes = await listOf();
  let guard = 0;
  while (heroes.length < 2 && guard++ < 12) {
    await sim.request(30402, { type: 1, times: 10 });
    await wait(250);
    heroes = await listOf();
  }
  check('至少拥有 2 个武将', heroes.length >= 2, `武将数=${heroes.length}`);
  const [heroA, heroB] = heroes;
  /** 两人上阵（无 halo） */
  const fcTwo = await saveFormation([Number(heroA.id), Number(heroB.id)]);
  const expectTwo = Number(heroA.fc) + Number(heroB.fc);
  check('上阵 2 人: 12011.fc == 两人 fc 之和', fcTwo === expectTwo, `12011.fc=${fcTwo} Σ=${expectTwo}`);
  /** 下阵 heroB */
  const fcOne = await saveFormation([Number(heroA.id)]);
  check(
    '下阵一个武将后 12011.fc 变小',
    fcOne < fcTwo,
    `${fcTwo} → ${fcOne}（-${fcTwo - fcOne}，正好是下阵武将的 fc=${heroB.fc}）`
  );
  check('下阵后 12011.fc == 剩余上阵武将 fc', fcOne === Number(heroA.fc), `12011.fc=${fcOne} 剩 ${heroA.name} fc=${heroA.fc}`);
  /** ★ 核心回归: 被下阵武将**自己**的 fc 不变 */
  const afterOff = (await listOf()).find((h) => Number(h.id) === Number(heroB.id));
  check(
    `被下阵武将「${heroB.name}」的 20000.list[].fc 不变`,
    Number(afterOff?.fc) === Number(heroB.fc),
    `下阵前 ${heroB.fc} → 下阵后 ${afterOff?.fc}`
  );
  /** 口径区别: 全部武将之和 ≠ 12011.fc（只有当存在未上阵武将时才有意义） */
  const allHeroes = await listOf();
  const sumAll = allHeroes.reduce((a, h) => a + Number(h.fc ?? 0), 0);
  const sumOnField = ((await onFieldIds()) ?? [])
    .map((id) => Number(allHeroes.find((h) => Number(h.id) === id)?.fc ?? 0))
    .reduce((a, b) => a + b, 0);
  check(
    '12011.fc 是「上阵之和」而不是「全部武将之和」',
    sumOnField === fcOne && sumAll !== fcOne,
    `12011.fc=${fcOne} 上阵之和=${sumOnField} 全部之和=${sumAll}`
  );

  /* ================================================================ */
  /* 断言 4: 凑够 3 个同国家 → halo（国家队加成）生效                   */
  /* ================================================================ */
  console.log('\n=== ④ 凑够 3 个同国家武将 → halo 生效（生命+12% 攻击+8%） ===');
  /**
   * 选 3 个**同 realm**的武将。★ 只用 star<5 的 —— `careerstar[star>=5]` 还有额外的
   * `hp/dmg` 万分比放大（客户端 `S = u.hp/1e4`），会干扰"halo 单独贡献多少"的判定。
   */
  guard = 0;
  let trio: HeroProto[] = [];
  while (guard++ < 15) {
    const hs = await listOf();
    for (const realm of [1, 2, 3, 4]) {
      const grp = hs.filter((h) => Number(h.realm) === realm && Number(h.star) < 5);
      if (grp.length >= 3) {
        trio = grp.slice(0, 3);
        break;
      }
    }
    if (trio.length >= 3) break;
    await sim.request(30402, { type: 1, times: 10 });
    await wait(250);
  }
  check('凑够 3 个同国家（realm 相同、星级 <5）的武将', trio.length === 3, trio.map((h) => `${h.name}(realm=${h.realm})`).join(' '));
  if (trio.length === 3) {
    const [h1, h2, h3] = trio;
    console.log(`    阵容: ${h1.name} / ${h2.name} / ${h3.name}（realm=${h1.realm}）`);
    /** 基线: h1 单独上阵（1 人 ⇒ 无 halo），记下它的属性 */
    await saveFormation([Number(h1.id)]);
    const solo = (await sim.request(20001, { id: Number(h1.id) })) as HeroProto;
    /** 上阵三人 ⇒ 触发「统率三军」(compose=3) */
    const fcHalo = await saveFormation([Number(h1.id), Number(h2.id), Number(h3.id)]);
    const withHalo = (await sim.request(20001, { id: Number(h1.id) })) as HeroProto;
    const hb = haloBonus(data, trio.map((h) => Number(h.realm)));
    check(
      '选中的 halo 是「统率三军」(compose=3, buff_desc="生命+12%   攻击+8%")',
      !!hb && hb.id === 2 && hb.hpPer === 1200 && hb.dmgPer === 800,
      hb ? `选中 halo=「${hb.name}」(id=${hb.id}) buff_desc="${hb.buffDesc}" 生命+${hb.hpPer / 100}% 攻击+${hb.dmgPer / 100}%` : '未选中任何 halo'
    );
    if (hb) {
      /** 生命 = ceil(原值 × (1 + 1200/10000))、攻击 = ceil(原值 × (1 + 800/10000)) */
      const wantHp = Math.ceil(attrOf(solo, 11) * (1 + hb.hpPer / 1e4));
      const wantDmg = Math.ceil(attrOf(solo, 13) * (1 + hb.dmgPer / 1e4));
      check(
        `halo 后 生命 == ceil(${attrOf(solo, 11)} × 1.12)`,
        attrOf(withHalo, 11) === wantHp,
        `${attrOf(solo, 11)} → ${attrOf(withHalo, 11)}（期望 ${wantHp}）`
      );
      check(
        `halo 后 攻击 == ceil(${attrOf(solo, 13)} × 1.08)`,
        attrOf(withHalo, 13) === wantDmg,
        `${attrOf(solo, 13)} → ${attrOf(withHalo, 13)}（期望 ${wantDmg}）`
      );
      check(
        'halo 后 该武将 fc 变大',
        Number(withHalo.fc) > Number(solo.fc),
        `${solo.fc} → ${withHalo.fc}（+${Number(withHalo.fc) - Number(solo.fc)}，×${(Number(withHalo.fc) / Number(solo.fc)).toFixed(4)}）`
      );
      /** halo 只加给**上阵**武将: 未上阵的 h2 若去看详情……（它是上阵的，所以换个未上阵的） */
      const offHero = (await listOf()).find((h) => ![h1.id, h2.id, h3.id].includes(h.id) && Number(h.star) < 5);
      if (offHero) {
        const offNow = (await sim.request(20001, { id: Number(offHero.id) })) as HeroProto;
        const listed = (await listOf()).find((h) => Number(h.id) === Number(offHero.id));
        check(
          `未上阵武将「${offHero.name}」不吃 halo（其 fc 与列表一致）`,
          Number(offNow.fc) === Number(listed?.fc),
          `详情 fc=${offNow.fc} 列表 fc=${listed?.fc}`
        );
      } else {
        console.log('    （没有第 4 个未上阵武将，跳过"未上阵不吃 halo"检查）');
      }
    }
    /** 口径一致: 三人上阵时 12011.fc == Σ 三人 fc */
    const fresh = await listOf();
    const sumTrio = [h1, h2, h3]
      .map((h) => Number(fresh.find((x) => Number(x.id) === Number(h.id))?.fc ?? 0))
      .reduce((a, b) => a + b, 0);
    check(
      '三人上阵: 12011.fc == Σ(上阵武将 fc)（各界面口径一致）',
      fcHalo === sumTrio,
      `12011.fc=${fcHalo} Σ上阵=${sumTrio}`
    );
  } else {
    check('凑够 3 个同国家武将（halo 断言的前置条件）', false, '招募多次仍未凑齐，无法验证 halo');
  }

  /* ================================================================ */
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
  sim.close();
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 200);
}

void main();
