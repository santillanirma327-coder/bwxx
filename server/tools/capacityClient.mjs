// Real protocol client for isolated load tools. No GM actions or fabricated battle results.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { ByteReader, ByteWriter, decode, encode, packFrame } from '../src/net/codec.ts';
import { ByteQueue } from '../src/net/byteQueue.ts';

export class CapacityClient {
  constructor(url, index, protocol, observe, {simulateActivity = false, activityIntervalMs = 30000} = {}) {
    this.url = url;
    this.index = index;
    this.protocol = protocol;
    this.observe = observe;
    this.waiters = new Set();
    this.latest = new Map();
    this.pending = new ByteQueue();
    this.received = 0;
    this.battles = 0;
    this.wins = 0;
    this.account = `capacity_${index}`;
    this.simulateActivity = simulateActivity;
    this.activityIntervalMs = activityIntervalMs;
    this.syntheticActivitySignals = 0;
  }

  async connect() {
    this.ws = new WebSocket(this.url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.addEventListener('message', event => {
      try {
        this.pending.append(Buffer.from(event.data));
        while (this.pending.length >= 6) {
          const header = this.pending.peek(6), length = header.readUInt32LE(0);
          assert.ok(length >= 2 && length <= 16 * 1024 * 1024, 'invalid server frame');
          if (this.pending.length < length + 4) break;
          const cmd = header.readUInt16LE(4);
          this.pending.discard(6);
          const body = this.pending.read(length - 2), schema = this.protocol.recv[cmd];
          if (!schema) throw new Error(`Missing receive schema ${cmd}`);
          const data = decode(schema, new ByteReader(body));
          assert.ok(data, `Incomplete receive ${cmd}`);
          this.received++;
          if (cmd === 12021) this.disconnectNotice = data;
          if ([12011, 20000, 14101].includes(cmd)) this.latest.set(cmd, data);
          for (const waiter of this.waiters) {
            if (waiter.cmd === cmd && waiter.match(data)) waiter.finish(null, data);
          }
        }
      } catch (error) {
        this.fail(error);
      }
    });
    this.ws.addEventListener('error', () => this.fail(new Error(`WebSocket error, client ${this.index}`)));
    this.ws.addEventListener('close', event => {
      this.closeInfo = {code: event.code, reason: event.reason};
      this.fail(new Error(`WebSocket closed, client ${this.index}, code ${event.code}, reason ${event.reason}, notice ${this.disconnectNotice?.code ?? ''}`));
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.ws.close(); reject(new Error('WebSocket connect timeout')); }, 30000);
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket connect failed')); }, { once: true });
    });
  }

  fail(error) {
    this.error ??= error;
    for (const waiter of this.waiters) waiter.finish(error);
  }

  wait(cmd, match = () => true, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const waiter = { cmd, match, finish: (error, value) => {
        clearTimeout(timer); this.waiters.delete(waiter);
        error ? reject(error) : resolve(value);
      } };
      const timer = setTimeout(() => waiter.finish(new Error(`client ${this.index} R${cmd} timeout`)), timeout);
      this.waiters.add(waiter);
    });
  }

  send(cmd, data = {}) {
    assert.equal(this.ws.readyState, WebSocket.OPEN);
    const schema = this.protocol.send[cmd];
    assert.ok(schema, `Missing send schema ${cmd}`);
    const writer = new ByteWriter(256);
    encode(schema, data, writer, { fillDefaults: true });
    this.ws.send(packFrame(cmd, writer.toBuffer()));
  }

  async request(cmd, data = {}) {
    const started = performance.now();
    const response = this.wait(cmd);
    try {
      this.noteSyntheticActivity();
      this.send(cmd, data);
      const result = await response;
      this.observe(cmd, performance.now() - started, true);
      return result;
    } catch (error) {
      this.observe(cmd, performance.now() - started, false);
      this.fail(error);
      // A failed send may have already rejected the pending receive.
      await response.catch(() => {});
      throw error;
    }
  }

  /** Explicit active-bot scenario; never claim these are trusted browser input events. */
  noteSyntheticActivity() {
    if (!this.simulateActivity || !this.entered) return;
    const now = Date.now();
    if (this.lastSyntheticActivityAt !== undefined && now - this.lastSyntheticActivityAt < this.activityIntervalMs) return;
    this.send(10016);
    this.lastSyntheticActivityAt = now;
    this.syntheticActivitySignals++;
  }

  async login(existing = false) {
    await this.connect();
    await this.request(10012);
    const login = await this.request(10000, {
      account: this.account, tstamp: Date.now(), ticket: '', pf: 'release', zoneid: this.protocol.zoneId,
      channel_reg: '73_0', dispense: '', device_id: 'isolated-capacity', device_type: 1,
      sign: '', cli_ver: '1.01.92',
    });
    assert.equal(login.code, 1, String(login.msg));
    let rid = Number(login.roles?.[0]?.rid ?? 0);
    if (existing) assert.ok(rid > 0, 'cold login must find an existing role');
    if (!rid) {
      const role = await this.request(10004, {
        realm: 0, career: 0, sex: 1, name: `压测${String(this.index).padStart(4, '0')}`,
        reg_pf: 'release', zone_id: this.protocol.zoneId, sdkuid: '',
      });
      assert.equal(role.code, 1, String(role.msg));
      rid = Number(role.id);
    }
    this.rid = rid;
    const initialHangup = this.wait(14101);
    const initialHeroes = this.wait(20000);
    const entered = this.request(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
    const [enter, , heroes] = await Promise.all([entered, initialHangup, initialHeroes]);
    assert.equal(enter.code, 1, String(enter.msg));
    assert.ok(heroes.list.length > 0, 'real starter heroes must exist');
    this.entered = true;
    await this.request(10010);
    this.stage = Number((await this.request(14101)).cur_id);
  }

  async battle() {
    const report = this.wait(14002);
    // Attach a rejection handler immediately, including when the request itself fails first.
    const combined = Promise.all([this.request(14102), report]);
    const [accepted, result] = await combined;
    assert.equal(accepted.res, 1, String(accepted.msg));
    assert.ok([1, 2].includes(Number(result.result)), `unexpected battle result ${result.result}`);
    this.battles++;
    if (Number(result.result) === 1) this.wins++;
    this.stage = Number((await this.request(14101)).cur_id);
  }

  async close() {
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 2000);
      this.ws.addEventListener('close', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.close();
    });
  }
}
