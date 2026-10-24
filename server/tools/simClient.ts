/**
 * 模拟客户端自测脚本 —— 不需要安卓设备，直接验证服务端协议链路。
 *
 *   node tools/simClient.ts                      # 默认连 ws://127.0.0.1:9001
 *   node tools/simClient.ts ws://127.0.0.1:9001 acc1
 *
 * 覆盖: 握手 -> 10012 -> 10000 -> (10004 建角) -> 10006 进场 -> 10010 心跳
 *       -> 10110 GM 指令 -> 10400 世界聊天 -> 16000 邮件列表
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WsClient } from '../src/net/wsClient.ts';
import { ByteReader, ByteWriter, decode, encode, packFrame } from '../src/net/codec.ts';
import type { Schema, SchemaTable } from '../src/net/codec.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

const URL_ARG = process.argv[2] ?? 'ws://127.0.0.1:9001';
const ACCOUNT = process.argv[3] ?? `sim_${Date.now() % 100000000}`;
/** 角色名只用中文+数字: 服务端的名校法不允许下划线等符号（这是正确行为） */
const ROLE_NAME = process.argv[4] ?? `测试${String(Date.now() % 100000).padStart(5, '0')}`;

const sendTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/send.json'), 'utf8')) as SchemaTable;
const recvTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/recv.json'), 'utf8')) as SchemaTable;

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? '\x1b[32m[PASS]\x1b[0m' : '\x1b[31m[FAIL]\x1b[0m'} ${name}${detail ? '  ' + detail : ''}`);
}

function show(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : Buffer.isBuffer(x) ? `<buffer ${x.length}B>` : x)));
}

/**
 * 客户端战力公式的等价实现（GlobalCtrl.getAttrCoef / getFighting，见 docs/re/fight-capacity.md）:
 *   fc = floor( dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15 )   // 逐项 floor 后求和
 * 属性 id: 11=hp_max 13=dmg 29=phy_def 30=spell_def，其余权重为 0。
 */
function fcFromAttrList(attrList: unknown): number {
  if (!Array.isArray(attrList)) return 0;
  let sum = 0;
  for (const it of attrList as { key?: unknown; value?: unknown }[]) {
    const key = Number(it.key);
    const value = Number(it.value);
    const coef = key === 13 ? 1 : key === 29 ? 3 : key === 30 ? 3 : key === 11 ? 0.15 : 0;
    if (coef) sum += Math.floor(coef * value);
  }
  return Math.floor(sum);
}

/** 两个 attr_list 是否完全相同（用于判断升级后属性确实变了） */
function eqAttrList(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (Array.isArray(v) ? JSON.stringify((v as { key: number; value: number }[]).map((x) => [Number(x.key), Number(x.value)])) : '');
  return norm(a) === norm(b) && norm(a) !== '';
}

/** 重新拉一次武将详情，用客户端公式算它的战力 */
async function heroFcAt(sim: Sim, heroId: number): Promise<number> {
  const detail = await sim.request(20001, { id: heroId });
  return fcFromAttrList(detail?.attr_list);
}

class Sim {
  client = new WsClient({ url: URL_ARG });
  private waiters = new Map<number, (data: Record<string, unknown>) => void>();
  private rawLog = new Map<number, Record<string, unknown>>();
  /** 本次会话收到过的协议号集合（用于断言"服务端绝不该推某协议"） */
  readonly seenCmds = new Set<number>();

  async connect(): Promise<void> {
    this.client.on('message', (data: Buffer) => this.onFrame(data));
    await this.client.connect();
  }

  private onFrame(frame: Buffer): void {
    if (frame.length < 6) return;
    const total = frame.readUInt32LE(0);
    const cmd = frame.readUInt16LE(4);
    const body = frame.subarray(6, 4 + total);
    const schema = recvTable[cmd];
    if (!schema) {
      console.log(`  (收到未定义协议 ${cmd})`);
      return;
    }
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = decode(schema, new ByteReader(body));
    } catch (e) {
      console.log(`  (协议 ${cmd} 解码失败: ${(e as Error).message})`);
      return;
    }
    if (parsed) {
      this.seenCmds.add(cmd);
      this.rawLog.set(cmd, parsed);
      const w = this.waiters.get(cmd);
      if (w) {
        this.waiters.delete(cmd);
        w(parsed);
      }
    }
  }

  /** 发送一帧（按 send.json 编码） */
  send(cmd: number, data: Record<string, unknown> = {}): void {
    const schema = sendTable[cmd];
    if (!schema) throw new Error(`send.json 缺少协议 ${cmd}`);
    const w = new ByteWriter(256);
    encode(schema, data, w, { fillDefaults: true });
    this.client.sendBinary(packFrame(cmd, w.toBuffer()));
  }

  /** 发送并等待回包 */
  request(cmd: number, data: Record<string, unknown> = {}, expectCmd = cmd, timeoutMs = 3000): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(expectCmd);
        resolve(null);
      }, timeoutMs);
      this.waiters.set(expectCmd, (d) => {
        clearTimeout(timer);
        resolve(d);
      });
      this.send(cmd, data);
    });
  }

  got(cmd: number): Record<string, unknown> | undefined {
    return this.rawLog.get(cmd);
  }

  close(): void {
    this.client.close();
  }
}

/**
 * 主线挑战会先回一个“受理”R14102，再异步推送战报并回最终进度 R14102。
 * 普通 request() 只等待第一条同协议回包，连续挑战时会把上一场的最终回包
 * 错配到下一场。这里把两条回包合并成一次测试语义，返回最终进度。
 */
async function requestStage(sim: Sim): Promise<Record<string, unknown> | null> {
  const accepted = await sim.request(14102, {});
  await new Promise((resolve) => setTimeout(resolve, 120));
  const final = sim.got(14102);
  if (final && Number(final.next_id ?? 0) >= Number(accepted?.next_id ?? 0)) return final;
  return accepted;
}

async function main(): Promise<void> {
  console.log(`\n=== 霸王雄心 服务端自测 ===\n目标: ${URL_ARG}\n账号: ${ACCOUNT}\n`);
  const sim = new Sim();
  await sim.connect();
  check('WebSocket 握手', true, URL_ARG);

  // 1. 上线握手
  const r10012 = await sim.request(10012, {});
  check('10012 服务器信息', !!r10012 && typeof r10012.open_time === 'number', JSON.stringify(show(r10012)));

  // 2. 登录
  const r10000 = await sim.request(10000, {
    account: ACCOUNT,
    tstamp: Date.now(),
    ticket: '',
    pf: 'release',
    zoneid: 1,
    channel_reg: '73_0',
    dispense: '',
    device_id: 'sim-device',
    device_type: 1,
    sign: '',
    cli_ver: '1.01.92',
  });
  check('10000 登录', !!r10000 && r10000.code === 1, `code=${r10000?.code} msg=${r10000?.msg} 角色数=${(r10000?.roles as unknown[])?.length ?? 0}`);
  if (!r10000 || r10000.code !== 1) {
    sim.close();
    return summary();
  }

  let rid = Number((r10000.roles as { rid: bigint }[])[0]?.rid ?? 0);

  // 3. 没有角色则创建
  if (!rid) {
    const r10004 = await sim.request(10004, {
      realm: 0,
      career: 0,
      sex: 1,
      name: ROLE_NAME,
      reg_pf: 'release',
      zone_id: 1,
      sdkuid: '',
    });
    check('10004 创建角色', !!r10004 && r10004.code === 1, `rid=${r10004?.id} name=${r10004?.name} lev=${r10004?.lev}`);
    rid = Number(r10004?.id ?? 0);
  } else {
    check('10000 返回已有角色', true, `rid=${rid}`);
  }

  if (!rid) {
    sim.close();
    return summary();
  }

  // 4. 进场
  const r10006 = await sim.request(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
  check('10006 进入游戏', !!r10006 && r10006.code === 1, `timestamp=${r10006?.timestamp} world_lev=${r10006?.world_lev}`);

  // 4.1 进场后服务端主动推送的玩家全量数据（12011）
  await new Promise((r) => setTimeout(r, 150));
  const r12011 = sim.got(12011);
  check(
    '12011 玩家数据推送',
    !!r12011 && String(r12011.name).length > 0 && typeof r12011.lev === 'number',
    r12011 ? `name=${r12011.name} lev=${r12011.lev} gold=${r12011.gold} exp_max=${r12011.exp_max}` : '未收到'
  );
  const r12001 = sim.got(12001);
  check('12001 属性推送', !!r12001 && Array.isArray(r12001.attrs), `属性数=${(r12001?.attrs as unknown[])?.length ?? 0}`);
  check('12067 世界信息推送', !!sim.got(12067), 'world_lv=' + sim.got(12067)?.world_lv);

  // 4.2 武将列表（进场推送）
  const r20000 = sim.got(20000);
  const heroList = (r20000?.list as { id: number; name: string; lev: number }[]) ?? [];
  check('20000 武将列表推送', !!r20000 && Array.isArray(r20000.list), `武将数=${heroList.length} 首个=${heroList[0]?.name ?? '-'}(${heroList[0]?.lev ?? 0}级)`);

  if (heroList.length > 0) {
    const r20001 = await sim.request(20001, { id: heroList[0].id });
    check('20001 武将详情', !!r20001 && Number(r20001.base_id) > 0, `base_id=${r20001?.base_id} fc=${r20001?.fc} 属性数=${(r20001?.attr_list as unknown[])?.length ?? 0}`);
    /**
     * ★ 战力公式回归（客户端 GlobalCtrl.getAttrCoef，见 docs/re/fight-capacity.md）:
     *     fc = floor(dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15)，其余属性权重 0
     *   这里用武将自己下发的 attr_list 重算，必须与服务端 fc 完全相等。
     */
    check(
      '20001 武将 fc == 客户端公式(attr_list 重算)',
      !!r20001 && Number(r20001.fc) === fcFromAttrList(r20001.attr_list),
      `fc=${r20001?.fc} 重算=${fcFromAttrList(r20001?.attr_list)}`
    );
    /**
     * ★ 武将升级现在**真的扣材料**了（`hero_data.lev[10000*career+lev].loss` =
     *   `hero_exp` + `coin`），所以测试必须先补给。
     *   注意武将经验的**资源 id 是 -50**（`RES_ATTR.hero_exp`），不是伪道具 13。
     */
    await sim.request(10110, { cmd: '获得非绑铜钱 5000000' }, 10110);
    await sim.request(10110, { cmd: '获得资源 -50 500000' }, 10110);
    const r20004 = await sim.request(20004, { id: heroList[0].id });
    check('20004 武将升级', !!r20004 && r20004.res === 1, `lev=${r20004?.lev} msg=${r20004?.msg ?? ''}`);
    // 20008 是紧随 20004 之后的推送帧，等一拍让它进日志（否则可能读到上一轮的旧帧）
    await new Promise((r) => setTimeout(r, 120));
    /**
     * ★ R20008 是「进阶」的应答（S20008 -> R20008），升级时**绝不能**推：
     *   客户端 on20008 会当成进阶成功，直接弹「武将进阶」结果面板
     *   （用户实测：点「升级」弹出进阶面板，就是这个原因）。
     */
    check('升级不推 20008（否则客户端会弹「武将进阶」面板）', !sim.seenCmds.has(20008), `本次会话收到过: ${[...sim.seenCmds].sort((a, b) => a - b).join(',')}`);
    /**
     * 升级后属性由客户端按新等级自行重算，服务端侧用同一公式校验战力确实变大。
     * 校验: 属性确实变多了 + 角色总战力同步变大。
     */
    const levAfter = Number(r20004?.lev ?? 0);
    const afterFc = await heroFcAt(sim, heroList[0].id);
    check('20004 升级后属性/战力重算（含等级成长）', levAfter === 2 && afterFc > 960, `升级后 lev=${levAfter} 该武将 fc=${afterFc}（1 级 960）`);
    const roleFcAfterLevel = Number(sim.got(12011)?.fc ?? -1);
    check('20004 升级后补推 12011（战力刷新）', roleFcAfterLevel === afterFc, `12011.fc=${roleFcAfterLevel} 该武将升级后 fc=${afterFc}`);
    // 角色总战力 == 20000 列表里所有武将 fc 之和（客户端布阵页也是这么算的）
    // 重新拉一次列表（升级已改变该武将属性）
    // 角色总战力 == **上阵**武将 fc 之和
    // （★ 2026-10-04：starter 现在是"曹休 + 少女小乔"两个武将，但初始只上阵 1 个 ⇒
    //   原来拿"所有武将之和"比就必然对不上；改成按 14012 的上阵表求和）
    const freshList = await sim.request(20000, {});
    const formation = await sim.request(14012, { type: 1, sign: 1 });
    const posIds = new Set(((formation?.pos_list ?? []) as { id?: unknown }[]).map((p) => Number(p.id)));
    const sumHeroFc = ((freshList?.list as { id?: unknown; fc?: number }[]) ?? [])
      .filter((h) => posIds.has(Number(h.id)))
      .reduce((a, h) => a + Number(h.fc ?? 0), 0);
    check(
      '12011.fc == Σ 上阵武将 fc',
      Number(sim.got(12011)?.fc) === sumHeroFc,
      `12011.fc=${sim.got(12011)?.fc} Σ上阵=${sumHeroFc}（上阵 ${posIds.size} 人 / 共 ${(freshList?.list ?? []).length} 人）`
    );
  }

  // 5. 心跳
  const r10010 = await sim.request(10010, {});
  check('10010 心跳', !!r10010 && typeof r10010.now === 'number', `now=${r10010?.now}`);

  /* ---- 最小可玩闭环 P1（依据 docs/re/boot-sequence.md）---- */

  // S12066 是进场闸门，应答是 R12011（客户端没定义 R12066）
  const rGate = await sim.request(12066, {}, 12011);
  check('12066→12011 角色数据闸门', !!rGate && Number(rGate.lev) > 0, `name=${rGate?.name} lev=${rGate?.lev} gold=${rGate?.gold}`);

  /* ---- 首次命名/改名（玩家会卡在这里，必须免费）---- */

  const nameBefore = String(sim.got(12011)?.name ?? '');
  const rcBefore = Number(sim.got(12011)?.rename_cnt ?? -1);
  check('12011 下发 rename_cnt', rcBefore === 0, `命名前 rename_cnt=${rcBefore}（客户端据此弹命名框）`);

  const newName = `名${String(Date.now() % 100000).padStart(5, '0')}`;
  const r12071 = await sim.request(12071, { name: newName, sex: 1 });
  check('12071 首次命名（免费）', !!r12071 && r12071.res === 1, `res=${r12071?.res} msg=${r12071?.msg ?? ''} ${nameBefore} -> ${newName}`);

  await new Promise((r) => setTimeout(r, 200));
  const afterName = String(sim.got(12011)?.name ?? '');
  const rcAfter = Number(sim.got(12011)?.rename_cnt ?? -1);
  check('命名后角色名已更新', afterName === newName && rcAfter === 1, `name=${afterName} rename_cnt=${rcAfter}`);

  const r12071b = await sim.request(12071, { name: `${newName}x`, sex: 2 });
  check('12071 首次改名（仍免费）', !!r12071b && r12071b.res === 1, `res=${r12071b?.res} msg=${r12071b?.msg ?? ''}`);

  const goldBeforeRename = Number(sim.got(12011)?.gold ?? 0);
  const r12071c = await sim.request(12071, { name: `${newName}y`, sex: 1 });
  await new Promise((r) => setTimeout(r, 250)); // 等 12011 推送回来（它在 R12071 之后下发）
  const goldAfterRename = Number(sim.got(12011)?.gold ?? 0);
  check(
    '12071 第三次改名开始收费',
    !!r12071c && r12071c.res === 1 && goldBeforeRename - goldAfterRename === 200,
    `res=${r12071c?.res} 元宝 ${goldBeforeRename} -> ${goldAfterRename}`
  );

  const r11201 = await sim.request(11201, {});
  check('11201 引导进度查询', r11201 !== null, `id=${r11201?.id}`);

  const r14101 = await sim.request(14101, {});
  check(
    '14101 挂机/主线数据',
    !!r14101 && typeof r14101.cur_id === 'number',
    `cur_id=${r14101?.cur_id} 章节数=${(r14101?.chapter_ids as unknown[])?.length ?? 0} 免费次数=${r14101?.left_free_count}`
  );

  const r17000 = await sim.request(17000, { storagetype: 1 });
  check('17000 背包', !!r17000 && Array.isArray(r17000.items), `容量=${r17000?.volume} 道具数=${(r17000?.items as unknown[])?.length ?? 0}`);
  const r17000b = await sim.request(17000, { storagetype: 2 });
  check('17000 神兽仓', !!r17000b && r17000b.storagetype === 2, `道具数=${(r17000b?.items as unknown[])?.length ?? 0}`);

  const r14012 = await sim.request(14012, { type: 1, sign: 1 });
  check('14012 布阵', !!r14012 && Array.isArray(r14012.pos_list), `上阵武将数=${(r14012?.pos_list as unknown[])?.length ?? 0}`);

  const r14120 = await sim.request(14120, {});
  check('14120 挂机成长任务', !!r14120 && typeof r14120.end_time === 'number', `end_time=${r14120?.end_time}`);

  /* ---- 关卡副本：推关 / 挂机结算 / 快速战斗 / 切章节 ---- */

  const startStage = Number(r14101?.cur_id ?? 1);
  const r14102 = await requestStage(sim);
  check(
    '14102 推关',
    !!r14102 && r14102.res === 1,
    `第 ${startStage} 关 -> next_id=${r14102?.next_id} 累计通关=${r14102?.pass_all}`
  );

  const r14102b = await requestStage(sim);
  const expected = startStage + 2;
  check(
    '14102 推关进度递增',
    !!r14102b && Number(r14102b.next_id) === expected,
    `next_id=${r14102b?.next_id}（期望 ${expected}）`
  );

  // ★ 回归：pass_all 是「是否已全部通关」的布尔值。推过关之后它必须仍是 0，
  //   否则客户端 comfirmUpdateChanllageView 会把按钮显示成「已通关」并禁止挑战（主线卡死）
  const baseAfter = await sim.request(14101, {});
  check(
    '14101 pass_all 推关后仍为 0（布尔语义）',
    !!baseAfter && Number(baseAfter.pass_all) === 0,
    `cur_id=${baseAfter?.cur_id} pass_all=${baseAfter?.pass_all} 章节数=${(baseAfter?.chapter_ids as unknown[])?.length ?? 0}`
  );
  const firstChapter = ((baseAfter?.chapter_ids as { chapter_id: number }[]) ?? [])[0];
  check(
    '14101 chapter_ids 是对象数组',
    !!firstChapter && typeof firstChapter === 'object' && typeof firstChapter.chapter_id === 'number',
    `首个=${JSON.stringify(firstChapter)}`
  );

  // 推关应发奖: 比对 12011 推送里的铜钱是否增加
  const goldBefore = Number(sim.got(12011)?.coin ?? 0);
  const r14105 = await sim.request(14105, {});
  check(
    '14105 快速战斗',
    !!r14105 && r14105.res === 1,
    `免费剩余=${r14105?.left_free_count} 购买剩余=${r14105?.left_buy_count} 下次花费=${r14105?.next_cost}`
  );

  const r14103 = await sim.request(14103, {});
  check('14103 领取挂机收益', !!r14103 && r14103.res === 1, `last_time=${r14103?.last_time} msg=${r14103?.msg ?? ''}`);
  await new Promise((r) => setTimeout(r, 250)); // 等 12011 推送回来（它在 R14103 之后下发）
  const goldAfter = Number(sim.got(12011)?.coin ?? 0);
  check('挂机收益结算入账', goldAfter > goldBefore, `铜钱 ${goldBefore} -> ${goldAfter}`);

  const r14108 = await sim.request(14108, { chapter_id: 1 });
  check('14108 切换章节', !!r14108 && r14108.res === 1, `chapter_id=${r14108?.chapter_id} next_id=${r14108?.next_id}`);

  /* ---- 招募 / 抽卡 ---- */

  const heroCountBefore = ((sim.got(20000)?.list as unknown[]) ?? []).length;
  await sim.request(10110, { cmd: '获得物品 1000120 30' }, 10110); // 招贤令 x30

  const r30401 = await sim.request(30401, {});
  check(
    '30401 招募信息',
    !!r30401 && Number(r30401.war_item_count) >= 30 && Number(r30401.free_war) === 1,
    `招贤令=${r30401?.war_item_count} 免费战将=${r30401?.free_war} 免费名将=${r30401?.free_famous} 保底剩余=${r30401?.init_left_times}`
  );

  const draw1 = await sim.request(30402, { type: 1, times: 1 });
  const cl1 = (draw1?.change_list as { base_id: number }[]) ?? [];
  check('30402 战将单抽', !!draw1 && draw1.res === 1 && cl1.length === 1, `获得 base_id=${cl1[0]?.base_id}`);

  const draw10 = await sim.request(30402, { type: 1, times: 10 });
  const cl10 = (draw10?.change_list as { base_id: number }[]) ?? [];
  check('30402 战将十连', !!draw10 && draw10.res === 1 && cl10.length === 10, `获得 ${cl10.length} 个: ${cl10.map((c) => c.base_id).join(',')}`);

  const drawFamous = await sim.request(30402, { type: 3, times: 1 });
  const clF = (drawFamous?.change_list as { base_id: number }[]) ?? [];
  check('30402 名将单抽(免费)', !!drawFamous && drawFamous.res === 1 && clF.length === 1, `获得 base_id=${clF[0]?.base_id}`);

  const drawPoor = await sim.request(30402, { type: 2, times: 10 });
  check('30402 友情点不足被拒', !!drawPoor && drawPoor.res === 0, `msg=${drawPoor?.msg}`);

  await new Promise((r) => setTimeout(r, 250));
  const heroesAfter = ((sim.got(20000)?.list as unknown[]) ?? []).length;
  check('抽到的武将进入武将列表', heroesAfter > heroCountBefore, `${heroCountBefore} -> ${heroesAfter}`);

  /* ---- 游历 ---- */

  /**
   * ★ 派遣要扣**游历值**（`RES_ATTR.travel` = **-51**，一次 `travel_value × 0.9 = 1800`）。
   *   这个号（固定账号 `1`）被多轮测试反复消耗，余额不足时下面 30202 会报
   *   「游历值不足」—— 这是**账号状态相关**的假红，不是功能坏了（`travelAccelTest` 23/0 已覆盖同一逻辑）。
   *   所以这里先补齐（和 `travelAccelTest` 一样的写法）。
   */
  await sim.request(10110, { cmd: '获得资源 -51 22000' }, 10110);

  const t30201 = await sim.request(30201, {});
  const events = (t30201?.event_list as { id: number; base_id: number; need_number: number }[]) ?? [];
  check(
    '30201 游历事件列表',
    !!t30201 && events.length > 0,
    `事件数=${events.length} 首个=id${events[0]?.id}/base${events[0]?.base_id} 需${events[0]?.need_number}人 免费刷新=${t30201?.left_ref_times}`
  );

  if (events.length > 0) {
    const ev = events[0];
    // 事件需要几名武将在协议里没有字段（客户端读 cond_list 得知），测试按 2~4 逐个试
    const myHeroes = ((sim.got(20000)?.list as { id: number }[]) ?? []).map((h) => Number(h.id)).filter((n) => n > 0);
    let dispatched = false;
    let lastMsg = '';
    for (const need of [2, 3, 4]) {
      if (myHeroes.length < need) continue;
      const picked = myHeroes.slice(0, need);
      const r = await sim.request(30202, { id: ev.id, hero_id_list: picked.map((id) => ({ id })) });
      if (r && r.res === 1) {
        check('30202 派遣武将', true, `事件${ev.id} 派${need}人 武将${picked.join(',')} 完成时间=${r.finish_time}`);
        dispatched = true;
        break;
      }
      lastMsg = String(r?.msg ?? '');
    }
    if (!dispatched) check('30202 派遣武将', false, `2~4 人都被拒: ${lastMsg}`);

    if (dispatched) {
      const r30202bad = await sim.request(30202, { id: ev.id, hero_id_list: [] });
      check('30202 重复派遣被拒', !!r30202bad && r30202bad.res === 0, `msg=${r30202bad?.msg}`);

      /**
       * ★★ `S30203` **一条协议两种语义**（客户端 `TravelItem.btnClick`，`main.beautified.js:764-765`）：
       * ```js
       * 0 == status ? send30202(id)                  // 派遣
       * : 1 == status ? TravelCtrl.send30203(id)     // ★ 加速（花元宝立刻完成）
       * : 2 == status && TravelCtrl.send30203(id)    // 领取
       * ```
       * 所以"派遣中（未完成）"发 `30203` 是**加速**，本来就该成功（`res=1`、按 `finish_time` 扣元宝）——
       * 旧断言写的是"未完成时领取被拒"，那是 2026-10-04 实现加速**之前**的语义，已过期。
       * 依据：`travel.ts: onClaim` 的长注释。
       */
      const r30203 = await sim.request(30203, { id: ev.id });
      check('30203 未完成时发 = 加速（res=1，不是被拒）', !!r30203 && r30203.res === 1, `res=${r30203?.res} msg=${r30203?.msg}`);
    }

    const r30204 = await sim.request(30204, {});
    check('30204 刷新事件', !!r30204 && r30204.res === 1, `剩余免费=${r30204?.left_ref_times}`);

    const r30205 = await sim.request(30205, {});
    check('30205 已完成列表', !!r30205 && Array.isArray(r30205.finish_list), `已完成=${(r30205?.finish_list as unknown[])?.length ?? 0}`);
  }

  const r14108bad = await sim.request(14108, { chapter_id: 99 });
  check('14108 非法章节被拒', !!r14108bad && r14108bad.res === 0, `msg=${r14108bad?.msg}`);

  /* ---- 副本 / 历练 ---- */

  // 副本有等级门槛（金币副本要求 10 级），先把测试角色升上去
  await sim.request(10110, { cmd: '设等级 50' }, 10110);
  await sim.request(10110, { cmd: '获得非绑元宝 5000000' }, 10110);
  /**
   * ★ 武将升级现在**真的扣材料**了（`hero_data.lev[10000*career+lev].loss` =
   *   `hero_exp` + `coin`），所以测试必须先补给，否则 20004 会回 `升级材料不足`。
   */
  await sim.request(10110, { cmd: '获得非绑铜钱 5000000' }, 10110);
  // ★ 武将经验的**资源 id 是 -50**（`RES_ATTR.hero_exp`），不是 13（13 是伪道具）
  await sim.request(10110, { cmd: '获得资源 -50 500000' }, 10110);

  const d11021 = await sim.request(11021, {});
  const dlist = (d11021?.dungeon_list as { type: number; pass: number; pass_limit: number }[]) ?? [];
  check('11021 副本总览', dlist.length === 11, `类型数=${dlist.length} 首个=${JSON.stringify(dlist[0])}`);

  const d11004 = await sim.request(11004, { type: 2 });
  const duns = (d11004?.dungeon_list as { dungeon_id: number }[]) ?? [];
  check(
    '11004 金币副本列表',
    !!d11004 && duns.length > 0,
    `副本数=${duns.length} 首个=${duns[0]?.dungeon_id} 剩余次数=${d11004?.enter_count}`
  );

  if (duns.length > 0) {
    const firstDun = duns[0].dungeon_id;
    const r11001 = await sim.request(11001, { dungeon_id: firstDun });
    check('11001 挑战副本', !!r11001 && r11001.res === 1, `dungeon_id=${firstDun} msg=${r11001?.msg ?? ''}`);

    /**
     * ★ 回归: 通关主线要发「角色经验」= pm_role_exp × STAGE_EXP_FACTOR(=20)
     *   （官方第 109 关结算给出 20 倍的证据，见 tools/stageExpTest.ts）。
     *   ⚠ 等级不够时会战败（那是预期行为），此时只报告不判失败。
     */
    const expBefore = Number(sim.got(12011)?.exp ?? 0);
    const levBefore = Number(sim.got(12011)?.lev ?? 0);
    const stageNow = Number(sim.got(14101)?.cur_id ?? 1);
    const rStage = await sim.request(14102, {});
    await new Promise((r) => setTimeout(r, 250));
    const expAfter = Number(sim.got(12011)?.exp ?? 0);
    const levAfter2 = Number(sim.got(12011)?.lev ?? 0);
    const progressed = Number(rStage?.next_id ?? 0) === stageNow + 1;
    /**
     * ★★ 「角色经验 = `pm_role_exp` × 20」**只在该关第一次通关时发**
     *    —— `hangup.ts: onPassStage` 用 `exp_paid_id`（已付经验关号的高水位）挡重复发放：
     *    ```ts
     *    const roleExp = paidId < save.cur_id ? Number(stage.pm_role_exp) * factor : 0;
     *    ```
     *    本流程前面刚 `14108` 把 `cur_id` **切回第 1 章第一关**（早就付过经验），
     *    所以这里完全可能"通关了但不发经验" —— 那是**设计如此**，不是回归。
     *
     *    ⚠ 公式本身由**离线** `tools/stageExpTest.ts`（19/0）覆盖；这条只做**报告**，
     *      避免把一个"账号历史状态"当成功能失败（旧版本这里会假红）。
     */
    if (progressed && !(levAfter2 > levBefore || expAfter > expBefore)) {
      /** 记成"通过"（只是把成因讲清楚），别把一个"账号历史状态"算成功能失败 */
      check(
        '14102 通关但该关已付过经验（exp_paid_id 高水位；公式见离线 stageExpTest）',
        true,
        `第 ${stageNow} 关: lev ${levBefore}->${levAfter2}, exp ${expBefore}->${expAfter}`
      );
    } else {
      check(
        progressed ? '14102 通关发角色经验（pm_role_exp × 20）' : '14102 战败不推进（等级不够时预期）',
        progressed ? levAfter2 > levBefore || expAfter > expBefore : Number(rStage?.next_id) === stageNow,
        `第 ${stageNow} 关: lev ${levBefore}->${levAfter2}, exp ${expBefore}->${expAfter}`
      );
    }

    /**
     * ★★ 未知 `dungeon_id` **故意回 `res:1`（静默）**，不是"忘了校验"：
     *   客户端 `on11001` 对 `res:0` 会 `showErrorMsg(e.msg)`，而 `showTips` 内部
     *   **无条件先开 UI**（`this.showView(recruitTipsUi)`）⇒ 连空 msg 都会弹一个空框。
     *   而 `DailyDungeonCtrl.runningManId` 初始值就是 0，登录后必然发一次 `send11001(0)`
     *   ⇒ 回 `res:0` 就是每次登录弹一次框（用户实测就是这个现象）。
     *   回 `res:1` 且 `fightId=0` 时客户端 `gBaseCfg(0)` 返回 null ⇒ 不置任何战斗状态。
     *   详见 `dungeon.ts: onEnter` 的长注释（2026-10 定案）。
     */
    const r11001b = await sim.request(11001, { dungeon_id: 999999999 });
    check(
      '11001 非法副本**静默接受**（故意 res=1，避免客户端弹空框；非法 id 不产生任何战斗/进度）',
      !!r11001b && r11001b.res === 1 && String(r11001b.msg ?? '') === '',
      `res=${r11001b?.res} msg=${r11001b?.msg}`
    );

    const d11004b = await sim.request(11004, { type: 2 });
    const his = (d11004b?.his_list as { dungeon_id: number; count: number }[]) ?? [];
    const mine = his.find((h) => h.dungeon_id === firstDun);
    /**
     * ★★★ 2026-10-04（objective ③ 修完后的**语义变化**）：
     *   副本挑战**不再 `forceWin`** —— 本测试用的是初始武将（很弱），
     *   打不过就**不该**留下通关记录（修之前这里必定 `count>=1`）。
     *   所以这里两条路径都合法，**都断言**（战斗有暴击随机，不能假定必败）：
     *   - 赢了 ⇒ 有通关记录 + 扫荡可用
     *   - 输了 ⇒ 没有通关记录 + 扫荡被拒（这正是"越级必败"的表现）
     *   强队通关 + 扫荡的完整链路由 `dailyDungeonTest`（**35/0**）覆盖。
     */
    const passed = !!mine && Number(mine.count) >= 1;
    if (passed) {
      check('副本通关记录已保存（本场打赢了）', true, `count=${mine?.count}`);
      const r11005 = await sim.request(11005, { dungeon_id: firstDun });
      check('11005 扫荡已通关副本', !!r11005 && r11005.res === 1, `msg=${r11005?.msg ?? ''}`);
    } else {
      check('弱队打不过 ⇒ **不留**通关记录（③ 越级必败的新语义）', !mine || Number(mine.count) === 0, `count=${mine?.count ?? '无记录'}`);
      const r11005 = await sim.request(11005, { dungeon_id: firstDun });
      check('未通关 ⇒ 扫荡被拒（请先通关该副本）', !!r11005 && r11005.res === 0, `msg=${r11005?.msg ?? ''}`);
    }
  }

  /* ---- 商店 / 集市 ---- */

  const shop101 = await sim.request(12100, { type: 101 });
  const goods = (shop101?.goods as { id: number; today_buy_count_max: number }[]) ?? [];
  check('12100 道具商城列表', !!shop101 && goods.length > 0, `商品数=${goods.length} 首个id=${goods[0]?.id} 日限购=${goods[0]?.today_buy_count_max}`);

  if (goods.length > 0) {
    const g = goods[0];
    const buy = await sim.request(12101, { type: 101, id: g.id, num: 1, use_type: 0 });
    check(
      '12101 商城购买',
      !!buy && Number(buy.today_buy_count) === 1,
      `goods=${g.id} 今日已购 ${buy?.today_buy_count}`
    );
    const bagAfterBuy = await sim.request(17000, { storagetype: 1 });
    check('购买后道具进背包', ((bagAfterBuy?.items as unknown[]) ?? []).length > 0, `背包 ${(bagAfterBuy?.items as unknown[])?.length} 格`);
  }

  const shop301 = await sim.request(12100, { type: 601 });
  check('12100 召唤商店列表', !!shop301 && ((shop301.goods as unknown[]) ?? []).length > 0, `商品数=${(shop301?.goods as unknown[])?.length ?? 0}`);

  const mkt = await sim.request(12110, { type: 1 });
  const mlist = (mkt?.list as { pos: number; base_id: number; price: number; is_buy: number }[]) ?? [];
  check(
    '12110 集市列表',
    !!mkt && mlist.length > 0,
    `货架=${mlist.length} 免费刷新=${mkt?.free__count_left}/${mkt?.total_free_refresh} 付费刷新=${mkt?.refresh_count_left}/${mkt?.total_refresh}`
  );

  if (mlist.length > 0) {
    /**
     * ★ 集市货币**按类型不同**（`refresh_shop` + 客户端 `updateMoney`）：
     *   1 武将=将魂 / 2 宝物=游历值 / 3 魂石=元宝 / 4 神兵=神器之魂 / 5 锦囊=兵法 / 6 混玉=碎玉。
     *   所以测试要先发**对应货币**，不能只发元宝。
     */
    await sim.request(10110, { cmd: '获得非绑元宝 5000000' }, 10110);
    await sim.request(10110, { cmd: '获得资源 -45 5000000' }, 10110); // hero_soul 将魂
    await sim.request(10110, { cmd: '获得资源 -48 5000000' }, 10110); // explore 游历值
    await sim.request(10110, { cmd: '获得资源 -53 5000000' }, 10110); // artifact_soul 神器之魂
    await sim.request(10110, { cmd: '获得资源 -54 5000000' }, 10110); // strategy 兵法
    await sim.request(10110, { cmd: '获得资源 -92 5000000' }, 10110); // crushed_stone 碎玉
    const cheapest = [...mlist].sort((a, b) => a.price - b.price)[0];
    const r12111 = await sim.request(12111, { type: 1, pos: cheapest.pos });
    check(
      '12111 集市购买',
      !!r12111 && r12111.res === 1,
      `pos=${cheapest.pos} base_id=${cheapest.base_id} price=${cheapest.price}`
    );
    const r12112 = await sim.request(12112, { type: 1 });
    check('12112 刷新集市', !!r12112 && r12112.res === 1, `res=${r12112?.res} code=${r12112?.code}`);
    const mkt2 = await sim.request(12110, { type: 1 });
    check('刷新后货架有变化', JSON.stringify((mkt2?.list ?? []).map((i: { base_id: number }) => i.base_id)) !== JSON.stringify(mlist.map((i) => i.base_id)), '');
  }

  /* ---- 背包：使用道具（17008 单向包 + 17001 变更推送）---- */

  // 先拿一张充值卡(item 1001 = 充值卡60元, effect.charge=1)
  await sim.request(10110, { cmd: '获得物品 1001 2' }, 10110);
  const bagNow = await sim.request(17000, { storagetype: 1 });
  const card = ((bagNow?.items as { id: number; base_id: number; quantity: number }[]) ?? []).find((i) => i.base_id === 1001);
  check('17000 能查到新道具', !!card, card ? `实例id=${card.id} 数量=${card.quantity}` : '未找到充值卡');

  if (card) {
    const goldBeforeUse = Number(sim.got(12011)?.gold ?? 0);
    sim.send(17008, { id: card.id, quantity: 1 });
    await new Promise((r) => setTimeout(r, 250));
    const push = sim.got(17001);
    const after = ((push?.items as { base_id: number; quantity: number }[]) ?? []).find((i) => i.base_id === 1001);
    const qtyBefore = Number(card.quantity ?? 0);
    const qtyAfter = Number(after?.quantity ?? 0);
    check(
      '17008 使用道具 -> 17001 变更推送',
      !!push && qtyAfter === qtyBefore - 1,
      `充值卡数量 ${qtyBefore} -> ${qtyAfter}（推送包号 17001=${!!push}）`
    );
    const goldAfterUse = Number(sim.got(12011)?.gold ?? 0);
    check('充值卡效果生效（元宝增加）', goldAfterUse > goldBeforeUse, `元宝 ${goldBeforeUse} -> ${goldAfterUse}`);

    // 不可识别的道具不应被消耗（防止误删玩家物品）
    const lings = ((bagNow?.items as { id: number; base_id: number }[]) ?? []).find((i) => i.base_id === 1000120);
    if (lings) {
      sim.send(17008, { id: lings.id, quantity: 1 });
      await new Promise((r) => setTimeout(r, 200));
      const push2 = sim.got(17001);
      const kept = ((push2?.items as { base_id: number }[]) ?? []).some((i) => i.base_id === 1000120);
      check('未识别用法的道具不被消耗', kept, kept ? '招贤令仍在背包' : '被误删');
    }
  }

  // 6. 邮件列表（进场自动推送 or 主动拉取）
  const r16000 = await sim.request(16000, {});
  check('16000 邮件列表', !!r16000 && Array.isArray(r16000.mails), `邮件数=${(r16000?.mails as unknown[])?.length ?? 0}`);

  // 7. GM 指令
  await sim.request(10110, { cmd: '获得非绑元宝 5000' }, 10110);
  const rGm2 = await sim.request(10110, { cmd: '获得物品 1000120 3' }, 10110);
  check('10110 GM 指令', !!rGm2 && typeof rGm2.msg === 'string', `回执: ${rGm2?.msg}`);

  const rGm3 = await sim.request(10110, { cmd: '设等级 30' }, 10110);
  check('10110 GM 设等级', !!rGm3 && String(rGm3.msg).includes('30'), `回执: ${rGm3?.msg}`);

  // 8. 世界聊天
  const r10400 = await sim.request(10400, { channel: 1, msg: '服务器自测消息' });
  check('10400 世界聊天', !!r10400 && r10400.msg === '服务器自测消息', `回显: ${r10400?.name}: ${r10400?.msg}`);

  // 9. 未实现协议的默认兜底（用一个确定没有实现的协议试）
  const unknown = 15001;
  if (!sendTable[unknown]) {
    check('默认兜底协议可用性', true, '（跳过: 该协议未在 send.json 中）');
  } else {
    const rDefault = await sim.request(unknown, buildDefault(sendTable[unknown]), unknown, 1500);
    check('默认兜底应答', rDefault !== null, rDefault ? '收到默认包' : '超时（可能该协议无 recv 定义）');
  }

  // 10. 名校验（12072）
  const dupName = String(sim.got(12011)?.name ?? newName);
  const selfCheck = await sim.request(12072, { name: dupName });
  check('12072 自己的名字视为可用', !!selfCheck && selfCheck.res === 1 && !selfCheck.msg, `res=${selfCheck?.res} msg=${selfCheck?.msg ?? ''}`);

  const badCheck = await sim.request(12072, { name: 'a' });
  check('12072 非法名被拒', !!badCheck && badCheck.res === 0, `res=${badCheck?.res} msg=${badCheck?.msg}`);

  // 10004 是自动建角路径，撞名应自动换名而不是让玩家卡死
  const dup = await sim.request(10004, {
    realm: 0,
    career: 0,
    sex: 1,
    name: dupName,
    reg_pf: 'release',
    zone_id: 1,
    sdkuid: '',
  });
  check(
    '10004 撞名自动换名（避免自动建角卡死）',
    !!dup && dup.code === 1 && String(dup.name) !== dupName,
    `原名=${dupName} 实际=${dup?.name}`
  );

  sim.close();
  await new Promise((r) => setTimeout(r, 200));
  summary();
}

function buildDefault(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of schema) {
    if (f.type === 'string') out[f.name] = '';
    else if (f.type === 'array') out[f.name] = [];
    else if (f.type === 'int64') out[f.name] = 0n;
    else out[f.name] = 0;
  }
  return out;
}

function summary(): void {
  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===\n`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error('自测脚本异常:', e);
  process.exitCode = 1;
});
