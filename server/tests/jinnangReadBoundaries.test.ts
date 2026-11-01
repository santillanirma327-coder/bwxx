import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { JinnangModule, skillPool } from '../src/game/modules/jinnang.ts';
import { createHero, HeroModule } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { addByLabel, getByLabel } from '../src/game/services/wallet.ts';
const data = new GameData('data/config');
function fixture(seed = true) {
    const db = new Db(':memory:'), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'silk-read', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'SilkRead', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    if (seed) {
        const heroes = [createHero(105010, 1, 100, 15), createHero(101010, 2, 100, 15)];
        heroes[1].jinnang_list = [{ id: 1001, base_id: 9030010, pos: 1, bind: 0, exattr: [] }];
        p.set('hero', { heroes, next_id: 3, max_num: 100, buy_count: 0 });
        p.set('bag', { items: [], next_id: 2000 });
        p.set('jinnang', { skills: [skillPool(data)[0]], recastDate: '', recastCount: 0, recastProgress: { '3': 2 }, note: 'preserve' });
        p.set('wallet', { res: { '-3': 1000 } });
        p.flush(true);
    }
    const handlers = new Map<number, any>(), packets: any[] = [];
    const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1793540000, log: { info() { }, error() { }, warn() { } } };
    const session: any = { player: p, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
    new JinnangModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
    const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ world, session, cmd, data: args, reply: session.send }); return packets.find(v => v.cmd === cmd)?.data; };
    const state = () => ({ hero: structuredClone(p.read('hero')), bag: structuredClone(p.read('bag')), wallet: structuredClone(p.read('wallet')), silk: structuredClone(p.read('jinnang')), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', p.rid) });
    return { db, repo, p, call, state, packets, session, world };
}
for (const [cmd, args] of [[20033, { hero_id: 1 }], [20036, {}], [20038, { type: 3 }], [20038, { type: 4 }]] as const)
    test(`native silk query ${cmd}/${JSON.stringify(args)} cannot create missing saves or flush pending resources`, () => {
        const f = fixture(false);
        try {
            f.p.set('wallet', { res: { '-3': 1200 } });
            const before = f.state();
            assert.ok(f.call(cmd, args));
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('valid silk queries use durable missing-cache values and retain exact skills, progress and ownership', () => {
    const f = fixture();
    try {
        const before = f.state();
        assert.deepEqual(f.call(20033, { hero_id: 1 }).list.map((e: any) => [e.hero_id, e.pos, e.base_id]), [[2, 1, 9030010]]);
        assert.deepEqual(f.call(20036).skill_list, [{ skill_id: skillPool(data)[0] }]);
        assert.equal(f.call(20038, { type: 3 }).count, 2);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
for (const [key, cmd, args] of [['hero', 20033, { hero_id: 1 }], ['jinnang', 20036, {}], ['jinnang', 20038, { type: 3 }]] as const)
    for (const raw of [null, [], { broken: true }])
        test(`malformed silk query ${key}/${cmd}/${JSON.stringify(raw)} has a wire-safe response and preserves raw SQL`, () => {
            const f = fixture();
            try {
                f.p.set(key, raw);
                f.p.flush(true);
                const before = f.state();
                assert.ok(f.call(cmd, args));
                assert.deepEqual(f.state(), before);
            }
            finally {
                f.db.close();
            }
        });
for (const cmd of [20030, 20031, 20032, 20034, 20035])
    test(`rejected first silk write ${cmd} cannot leave a default hero or bag outside its rollback`, () => {
        const f = fixture(false);
        try {
            f.p.set('wallet', { res: { '-3': 1200 } });
            const before = f.state();
            assert.equal(f.call(cmd, { hero_id: 999, src_hero_id: 1, tar_hero_id: 2, src_pos: 1, tar_pos: 1, pos: 1, item_id: 1000, type: 2 }).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
for (const raw of ['{broken', 'null', '[]'])
    test(`silk skill save cannot overwrite durable ${raw} behind a valid cache`, () => {
        const f = fixture();
        try {
            f.p.read('jinnang');
            f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'jinnang');
            f.p.set('wallet', { res: { '-3': 1200 } });
            const before = f.state();
            assert.equal(f.call(20037, { skill_list: [{ skill_id: skillPool(data)[1] }] }).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('malformed skill-save body cannot be treated as a successful clear and flush pending funds', () => {
    const f = fixture();
    try {
        f.p.set('wallet', { res: { '-3': 1200 } });
        const before = f.state();
        assert.equal(f.call(20037, { skill_list: 'broken' }).res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('legacy absent per-hero jinnang list is read as empty without initializing the source cache', () => {
    const f = fixture();
    try {
        delete f.p.read<any>('hero').heroes[1].jinnang_list;
        f.p.markDirty('hero');
        f.p.flush(true);
        const before = f.state();
        assert.deepEqual(f.call(20033, { hero_id: 1 }).list, []);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
for (const cmd of [20030, 20031, 20032])
    test(`silk ${cmd} snapshot projection failure rolls back SQL and cache before any success is sent`, () => {
        const f = fixture(), original = HeroModule.prototype.heroToProto;
        try {
            f.p.read<any>('bag').items.push({ id: 1100, base_id: 9030020, num: 1, bind: 0, note: 'keep', exattr: [] });
            f.p.markDirty('bag');
            f.p.flush(true);
            f.p.set('wallet', { res: { '-3': 1200 } });
            const before = f.state();
            HeroModule.prototype.heroToProto = function () { throw Error('snapshot-projection-unavailable'); };
            const args = cmd === 20030 ? { hero_id: 1, pos: 1, item_id: 1100 } : cmd === 20031 ? { hero_id: 2, pos: 1 } : { src_hero_id: 2, src_pos: 1, tar_hero_id: 1, tar_pos: 1 };
            assert.equal(f.call(cmd, args).res, 0);
            assert.deepEqual(f.state(), before);
            assert.deepEqual(f.packets.map(v => v.cmd), [cmd]);
        }
        finally {
            HeroModule.prototype.heroToProto = original;
            f.db.close();
        }
    });
for (const cmd of [20030, 20031, 20032])
    test(`silk ${cmd} full native snapshot precedes acknowledgement and every callback observes durable SQL`, () => {
        const f = fixture();
        try {
            f.p.read<any>('bag').items.push({ id: 1100, base_id: 9030020, num: 1, bind: 0, note: 'keep', exattr: [] });
            f.p.markDirty('bag');
            f.p.flush(true);
            const failures: unknown[] = [], send = f.session.send;
            f.session.send = (number: number, payload: any) => {
                try {
                    for (const key of ['hero', 'bag', 'wallet'])
                        assert.deepEqual(f.repo.loadModule(f.p.rid, key, undefined), f.p.read(key));
                }
                catch (e) {
                    failures.push(e);
                }
                send(number, payload);
            };
            const args = cmd === 20030 ? { hero_id: 1, pos: 1, item_id: 1100 } : cmd === 20031 ? { hero_id: 2, pos: 1 } : { src_hero_id: 2, src_pos: 1, tar_hero_id: 1, tar_pos: 1 };
            assert.equal(f.call(cmd, args).res, 1);
            assert.deepEqual(failures, []);
            assert.ok(f.packets.findIndex(v => v.cmd === 20002) >= 0 && f.packets.findIndex(v => v.cmd === 20002) < f.packets.findIndex(v => v.cmd === cmd));
        }
        finally {
            f.db.close();
        }
    });
test('individual silk wear and unwear preserve all extra metadata, candidate attributes and original binding', () => {
    const f = fixture();
    try {
        const extra = { id: 1100, base_id: 9030020, num: 1, bind: 0, lev: 0, exattr: [], note: { source: 'exact-metadata' } };
        f.p.read<any>('bag').items.push(structuredClone(extra));
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: 1100 }).res, 1);
        assert.deepEqual(f.p.read<any>('hero').heroes[0].jinnang_list[0].note, extra.note);
        assert.equal(f.call(20031, { hero_id: 1, pos: 1 }).res, 1);
        assert.deepEqual(f.p.read<any>('bag').items.find((e: any) => e.id === 1100), extra);
    }
    finally {
        f.db.close();
    }
});
test('legacy missing silk fields migrate only on successful explicit skill save while preserving unrelated metadata', () => {
    const f = fixture();
    try {
        f.p.set('jinnang', { note: 'legacy-preserve' });
        f.p.flush(true);
        const before = f.state();
        assert.deepEqual(f.call(20036).skill_list, []);
        assert.deepEqual(f.state(), before);
        assert.equal(f.call(20037, { skill_list: [{ skill_id: skillPool(data)[0] }] }).res, 1);
        assert.deepEqual(f.repo.loadModule(f.p.rid, 'jinnang', null), { note: 'legacy-preserve', skills: [skillPool(data)[0]], recastDate: '', recastCount: 0 });
    }
    finally {
        f.db.close();
    }
});
for (const key of ['hero', 'bag'])
    for (const raw of ['{broken', 'null', '[]'])
        test(`individual silk wear cannot replace durable ${key}=${raw} behind normal cached state`, () => {
            const f = fixture();
            try {
                f.p.read<any>('bag').items.push({ id: 1100, base_id: 9030020, num: 1, bind: 0, exattr: [] });
                f.p.markDirty('bag');
                f.p.flush(true);
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
                f.p.set('wallet', { res: { '-3': 1200 } });
                const before = f.state();
                assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: 1100 }).res, 0);
                assert.deepEqual(f.state(), before);
            }
            finally {
                f.db.close();
            }
        });
for (const value of [-1, 11, 1.5])
    test(`silk lucky progress ${value} cannot be silently reset by a successful skill save`, () => {
        const f = fixture();
        try {
            f.p.read<any>('jinnang').recastProgress['3'] = value;
            f.p.markDirty('jinnang');
            f.p.flush(true);
            f.p.set('wallet', { res: { '-3': 1200 } });
            const before = f.state();
            assert.equal(f.call(20037, { skill_list: [] }).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('a real unwear creates an absent legacy bag with allocator beyond every owned gear ID', () => {
    const f = fixture();
    try {
        f.p.read<any>('hero').heroes[1].jinnang_list[0].id = 5000;
        f.p.markDirty('hero');
        f.p.flush(true);
        f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'bag');
        const fresh = new Player(f.repo, f.p.row);
        f.session.player = fresh;
        assert.equal(f.call(20031, { hero_id: 2, pos: 1 }).res, 1);
        const bag = fresh.read<any>('bag');
        assert.equal(bag.items[0].id, 5000);
        assert.equal(bag.next_id, 5001);
    }
    finally {
        f.db.close();
    }
});
for (const mode of ['valid', 'collision', 'behind'])
    test(`individual silk split ${mode} conserves exact quantity and rejects unsafe allocators`, () => {
        const f = fixture();
        try {
            f.p.read<any>('bag').items.push({ id: 1100, base_id: 9030020, num: 2, bind: 0, exattr: [], note: 'stack-metadata' });
            f.p.read<any>('bag').next_id = mode === 'valid' ? 2000 : mode === 'collision' ? 1100 : 999;
            f.p.markDirty('bag');
            f.p.flush(true);
            const before = f.state(), reply = f.call(20030, { hero_id: 1, pos: 1, item_id: 1100 });
            if (mode === 'valid') {
                assert.equal(reply.res, 1);
                assert.equal(f.p.read<any>('hero').heroes[0].jinnang_list[0].id, 2000);
                assert.equal(f.p.read<any>('hero').heroes[0].jinnang_list[0].note, 'stack-metadata');
                assert.equal(f.p.read<any>('bag').items.find((e: any) => e.id === 1100).num, 1);
                assert.equal(f.p.read<any>('bag').next_id, 2001);
            }
            else {
                assert.equal(reply.res, 0);
                assert.deepEqual(f.state(), before);
            }
        }
        finally {
            f.db.close();
        }
    });
test('invalid raw silk fields cannot be echoed outside native integer wire ranges', () => {
    const f = fixture();
    try {
        const before = f.state(), reply = f.call(20034, { hero_id: 0x100000000, item_id: 0x100000000, type: 0x100000000 });
        assert.equal(reply.res, 0);
        assert.equal(reply.hero_id, 0);
        assert.equal(reply.item_id, 0);
        assert.equal(reply.type, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
for (const cmd of [20034, 20035])
    test(`special silk ${cmd} snapshot failure cannot commit charged material, lucky progress or candidate application`, () => {
        const f = fixture(), original = HeroModule.prototype.heroToProto;
        try {
            const low = Number(Object.entries(data.sheet<any>('hero_jinnang_data', 'skillCfg')).find(([, r]) => r.lev === 1)![0]);
            const exattr = [skillPool(data)[0], low, 1, 0].map((value, i) => ({ type: 30 + i, target: 0, value, desc: '' }));
            f.p.read<any>('bag').items.push({ id: 1100, base_id: 9070020, num: 1, bind: 0, exattr }, { id: 1101, base_id: 1000151, num: 1000, bind: 1 });
            f.p.markDirty('bag');
            addByLabel(f.p, 'strategy', 1000);
            f.p.flush(true);
            f.p.set('wallet', { res: { ...f.p.read<any>('wallet').res, '-3': 1200 } });
            const before = f.state();
            HeroModule.prototype.heroToProto = function () { throw Error('special-snapshot-unavailable'); };
            assert.equal(f.call(cmd, { hero_id: 0, item_id: 1100, type: 1 }).res, 0);
            assert.deepEqual(f.state(), before);
            assert.deepEqual(f.packets.map(v => v.cmd), [cmd]);
        }
        finally {
            HeroModule.prototype.heroToProto = original;
            f.db.close();
        }
    });
test('successful bag recast publishes detached empty hero defaults without creating a real roster after commit', () => {
    const f = fixture(false);
    try {
        f.p.set('bag', { items: [{ id: 1100, base_id: 9070020, num: 1, bind: 0, exattr: [] }, { id: 1101, base_id: 1000151, num: 1000, bind: 1 }], next_id: 2000 });
        addByLabel(f.p, 'strategy', 1000);
        f.p.flush(true);
        assert.equal(f.call(20034, { hero_id: 0, item_id: 1100, type: 1 }).res, 1);
        assert.equal(f.p.read('hero'), undefined);
        assert.equal(f.p.dirtyCount, 0);
        assert.equal(f.repo.listModules(f.p.rid).includes('hero'), false);
        assert.equal(getByLabel(f.p, 'strategy'), 700);
    }
    finally {
        f.db.close();
    }
});
for (const cmd of [20034, 20035])
    for (const hero_id of [-1, 0x100000000])
        test(`silk ${cmd} rejects out-of-range bag-source hero hint ${hero_id} before costs or successful wire output`, () => {
            const f = fixture();
            try {
                const low = Number(Object.entries(data.sheet<any>('hero_jinnang_data', 'skillCfg')).find(([, r]) => r.lev === 1)![0]);
                f.p.read<any>('bag').items.push({ id: 1100, base_id: 9070020, num: 1, bind: 0, exattr: [skillPool(data)[0], low, 1, 0].map((value, i) => ({ type: 30 + i, target: 0, value, desc: '' })) }, { id: 1101, base_id: 1000151, num: 1000, bind: 1 });
                f.p.markDirty('bag');
                addByLabel(f.p, 'strategy', 1000);
                f.p.flush(true);
                const before = f.state();
                const reply = f.call(cmd, { hero_id, item_id: 1100, type: 1 });
                assert.equal(reply.res, 0);
                assert.equal(reply.hero_id, 0);
                assert.deepEqual(f.state(), before);
            }
            finally {
                f.db.close();
            }
        });
