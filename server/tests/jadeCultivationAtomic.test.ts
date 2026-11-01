import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { JadeModule } from '../src/game/modules/jade.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
const commands = [20054, 20070, 20071, 20072, 20073, 20074];
const attr = (type: number, value: number) => ({ type, target: 0, value, desc: '' });
function fixture(command: number) {
    const db = new Db(':memory:'), repo = new Repo(db), account = repo.findOrCreateAccount({ account: 'jade-cultivation-atomic', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'JadeCultivate', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    const first = command === 20054 || command === 20070, hero = createHero(105010, 1, 100, 6);
    hero.jade_list = [{ id: 1001, base_id: first ? 4000205 : 4000206, pos: 1, bind: 0, lev: 0, exattr: [attr(7, 0), attr(8, 0), attr(15, 0), attr(16, 0), attr(17, first ? 0 : 1), ...(!first ? [attr(20, 6)] : []), ...(command === 20074 ? [attr(25, 7)] : [])] }];
    p.set('hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0, note: 'keep' });
    p.set('bag', { next_id: 2000, items: [{ id: 1100, base_id: 4000902, num: 10, bind: 1 }, { id: 1101, base_id: 4001001, num: 10, bind: 1 }, { id: 1102, base_id: 4000205, num: 1, bind: 1, lev: 1, exattr: [attr(7, 1), attr(8, 0)] }] });
    p.set('wallet', { res: { '-2': 100000, '-3': 1000 } });
    p.flush(true);
    const packets: any[] = [], handlers = new Map<number, any>(), observedErrors: unknown[] = [];
    const sql = () => db.all<any>('SELECT module,data FROM role_module WHERE rid=? ORDER BY module', p.rid).map(row => ({ ...row }));
    const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, log: { info() { }, warn() { }, error() { } } };
    const session: any = { player: p, world, send(cmd: number, payload: any) {
            if (cmd === command && payload.res === 1)
                try {
                    for (const key of ['hero', 'bag', 'wallet'])
                        assert.deepEqual(repo.loadModule(p.rid, key, null), p.read(key));
                }
                catch (error) {
                    observedErrors.push(error);
                }
            packets.push({ cmd, data: structuredClone(payload) });
        } };
    new JadeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const call = (cmd = command, args: any = { hero_id: 1, pos: 1, ...(cmd === 20054 ? { item_list: [{ item_id: 1100, num: 2 }] } : cmd === 20072 ? { item_list: [{ item_id: 1101, num: 4 }] } : {}) }) => {
        packets.length = 0;
        observedErrors.length = 0;
        const random = Math.random;
        Math.random = () => 0;
        try {
            handlers.get(cmd)({ world, session, cmd, data: args, reply: session.send });
        }
        finally {
            Math.random = random;
        }
        return packets.find(v => v.cmd === cmd)?.data;
    };
    const state = () => ({ hero: structuredClone(p.read('hero')), bag: structuredClone(p.read('bag')), wallet: structuredClone(p.read('wallet')), dirty: p.dirtyCount, sql: sql() });
    const entry = () => p.read<any>('hero').heroes[0].jade_list[0], value = (type: number) => entry().exattr.find((a: any) => a.type === type)?.value ?? 0;
    return { db, repo, p, world, session, packets, observedErrors, call, sql, state, entry, value };
}
for (const command of commands) {
    test(`jade cultivation ${command} publishes exact material, currency and cultivation changes only after durable SQL`, () => {
        const f = fixture(command);
        try {
            assert.equal(f.call().res, 1);
            assert.deepEqual(f.observedErrors, []);
            const saved: any = f.repo.loadModule(f.p.rid, 'hero', null);
            assert.equal(saved.note, 'keep');
            assert.equal(f.entry().id, 1001);
            assert.equal(f.entry().bind, 0);
            assert.ok(f.packets.findIndex(p => p.cmd === 20002) >= 0 && f.packets.findIndex(p => p.cmd === 20002) < f.packets.findIndex(p => p.cmd === command));
            const bag = f.p.read<any>('bag');
            if (command === 20054) {
                assert.equal(f.value(7), 1);
                assert.equal(f.value(8), 0);
                assert.equal(bag.items.find((i: any) => i.id === 1100).num, 8);
            }
            if (command === 20070 || command === 20071) {
                assert.equal(f.entry().base_id, 4000206);
                assert.equal(f.value(17), command === 20070 ? 1 : 2);
                assert.equal(f.value(command === 20070 ? 20 : 21), 6);
                assert.equal(bag.items.some((i: any) => i.id === 1102), false);
                assert.equal(bag.items.find((i: any) => i.id === 1100).num, 62);
            }
            if (command === 20072) {
                assert.equal(f.value(15), 1);
                assert.equal(f.value(16), 0);
                assert.equal(bag.items.find((i: any) => i.id === 1101).num, 6);
            }
            if (command === 20073) {
                assert.equal(f.value(20), 6);
                assert.equal(f.value(25), 6);
                assert.equal(f.p.read<any>('wallet').res['-3'], 800);
            }
            if (command === 20074) {
                assert.equal(f.value(20), 7);
                assert.equal(f.p.read<any>('wallet').res['-3'], 1000);
            }
            assert.ok(f.entry().exattr.every((a: any) => Number.isSafeInteger(a.type) && Number.isSafeInteger(a.value)));
        }
        finally {
            f.db.close();
        }
    });
    test(`jade cultivation ${command} restores a partial SQL write, pending resources and candidate fields before one retry`, () => {
        const f = fixture(command);
        try {
            f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } });
            const before = f.state(), save = f.repo.saveModule.bind(f.repo);
            let writes = 0;
            f.repo.saveModule = (rid, key, payload) => { save(rid, key, payload); if (++writes === 2)
                throw Error('cultivation-partial-write'); };
            assert.equal(f.call().res, 0);
            assert.equal(writes, 2);
            assert.deepEqual(f.state(), before);
            assert.deepEqual(f.packets.map(v => v.cmd), [command]);
            f.repo.saveModule = save;
            assert.equal(f.call().res, 1);
            assert.deepEqual(f.observedErrors, []);
            assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res['-3'], command === 20073 ? 1000 : 1200);
        }
        finally {
            f.db.close();
        }
    });
}
test('washing a jade without active lines cannot charge gold, dirty the wallet or flush unrelated pending work', () => {
    const f = fixture(20073);
    try {
        f.entry().exattr = f.entry().exattr.filter((a: any) => a.type !== 20);
        f.p.markDirty('hero');
        f.p.flush(true);
        f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } });
        const before = f.state();
        assert.equal(f.call().res, 0);
        assert.deepEqual(f.state(), before);
        assert.deepEqual(f.packets.map(v => v.cmd), [20073]);
    }
    finally {
        f.db.close();
    }
});
for (const command of [20054, 20072])
    for (const mode of ['duplicate', 'zero', 'tooMany', 'unknownMixed']) {
        test(`cultivation material batch ${command}/${mode} rejects entirely without doubled experience or partial consumption`, () => {
            const f = fixture(command);
            try {
                const id = command === 20054 ? 1100 : 1101, item = f.p.read<any>('bag').items.find((i: any) => i.id === id);
                if (mode === 'duplicate')
                    item.num = 1;
                f.p.markDirty('bag');
                f.p.flush(true);
                const before = f.state();
                const item_list = mode === 'duplicate' ? [{ item_id: id, num: 1 }, { item_id: id, num: 1 }] : mode === 'unknownMixed' ? [{ item_id: id, num: 1 }, { item_id: 999999, num: 1 }] : [{ item_id: id, num: mode === 'zero' ? 0 : 11 }];
                assert.equal(f.call(command, { hero_id: 1, pos: 1, item_list }).res, 0);
                assert.deepEqual(f.state(), before);
            }
            finally {
                f.db.close();
            }
        });
    }
for (const command of commands)
    test(`cultivation ${command} rejects native fractional IDs and preserves all unrelated pending work`, () => {
        const f = fixture(command);
        try {
            f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } });
            const before = f.state();
            assert.equal(f.call(command, { hero_id: 1.9, pos: 1, item_list: [{ item_id: 1100, num: 1 }] }).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
for (const key of ['hero', 'bag', 'wallet'])
    for (const raw of ['{broken', 'null', '[]'])
        test(`cultivation cannot overwrite unreadable durable ${key}=${raw} behind a valid cache`, () => {
            const f = fixture(20073);
            try {
                for (const k of ['hero', 'bag', 'wallet'])
                    f.p.read(k);
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
                f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } });
                const before = f.state();
                assert.equal(f.call().res, 0);
                assert.deepEqual(f.state(), before);
            }
            finally {
                f.db.close();
            }
        });
for (const mode of ['lowLevel', 'wrongPool', 'candidateOnly', 'gappedActive', 'invalidRank', 'overMaxStar', 'badTL', 'badWallet', 'trainedStack', 'refundAllocator'])
    test(`cultivation rejects ${mode} without resource changes, silent repairs or persistence`, () => {
        const f = fixture(mode === 'trainedStack' || mode === 'refundAllocator' ? 20070 : mode === 'candidateOnly' ? 20074 : 20073);
        try {
            if (mode === 'lowLevel')
                f.p.row.lev = 154;
            if (mode === 'wrongPool')
                f.entry().exattr.find((a: any) => a.type === 20).value = 1;
            if (mode === 'candidateOnly')
                f.entry().exattr = f.entry().exattr.filter((a: any) => a.type !== 20);
            if (mode === 'gappedActive')
                f.entry().exattr.find((a: any) => a.type === 20).type = 21;
            if (mode === 'invalidRank')
                f.entry().exattr.find((a: any) => a.type === 17).value = 6;
            if (mode === 'overMaxStar')
                f.entry().exattr.find((a: any) => a.type === 7).value = 11;
            if (mode === 'badTL')
                f.entry().exattr.find((a: any) => a.type === 15).value = 11;
            if (mode === 'badWallet')
                f.p.read<any>('wallet').res['-3'] = -1;
            if (mode === 'trainedStack')
                f.p.read<any>('bag').items.find((i: any) => i.id === 1102).num = 2;
            if (mode === 'refundAllocator') {
                const bag = f.p.read<any>('bag');
                bag.items = bag.items.filter((i: any) => i.id !== 1100);
                bag.next_id = 1001;
            }
            for (const key of ['hero', 'bag', 'wallet'])
                f.p.markDirty(key);
            f.p.flush(true);
            const before = f.state();
            assert.equal(f.call().res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
for (const mode of ['washCost', 'ascendLoss', 'ascendTarget', 'strengthenStep', 'extractStep', 'pool'])
    test(`missing cultivation config ${mode} cannot consume resources or create free upgrades`, () => {
        const command = mode === 'ascendLoss' || mode === 'ascendTarget' ? 20070 : mode === 'strengthenStep' ? 20054 : mode === 'extractStep' ? 20072 : 20073;
        const f = fixture(command), original = data.record;
        try {
            data.record = function (table: string, sheet: string, key: any) {
                const match = table === 'hero_jade_data' && (mode === 'washCost' ? sheet === '12' : mode === 'ascendLoss' ? sheet === '7' : mode === 'ascendTarget' ? false : mode === 'strengthenStep' ? sheet === 'hero_jade_lev' && key === 1502 : mode === 'extractStep' ? sheet === '10' && key === 2 : sheet === '13');
                if (match)
                    return undefined;
                if (mode === 'ascendTarget' && table === 'hero_jade_data' && sheet === '7')
                    return { ...original.call(this, table, sheet, key), id2: 4000106 } as any;
                return original.call(this, table, sheet, key);
            } as typeof data.record;
            const before = f.state();
            assert.equal(f.call().res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            data.record = original;
            f.db.close();
        }
    });
test('ascend dust refund creates exactly one safe fresh instance, and applying retained candidates again is idempotent', () => {
    const f = fixture(20070);
    try {
        const bag = f.p.read<any>('bag');
        bag.items = bag.items.filter((i: any) => i.id !== 1100);
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call().res, 1);
        assert.deepEqual(f.p.read<any>('bag').items.find((i: any) => i.base_id === 4000902), { id: 2000, base_id: 4000902, num: 52, bind: 1 });
        assert.equal(f.p.read<any>('bag').next_id, 2001);
    }
    finally {
        f.db.close();
    }
    const g = fixture(20074);
    try {
        assert.equal(g.call().res, 1);
        const before = g.state();
        assert.equal(g.call().res, 1);
        assert.deepEqual(g.state(), before);
        assert.equal(g.value(25), 7);
    }
    finally {
        g.db.close();
    }
});

test('valid pending cultivation cannot silently repair a corrupt durable pool behind the cache', () => {
  const f = fixture(20073); try {
    const durable = f.repo.loadModule<any>(f.p.rid, 'hero', null);
    durable.heroes[0].jade_list[0].exattr.find((a: any) => a.type === 20).value = 1;
    f.repo.saveModule(f.p.rid, 'hero', durable);
    f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } }); const before = f.state();
    assert.equal(f.call().res, 0); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});
