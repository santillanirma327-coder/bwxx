import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { JadeModule } from '../src/game/modules/jade.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { onBagChange } from '../src/game/services/item.ts';
const data = new GameData('data/config');
const cultivation = [{ type: 7, target: 0, value: 2, desc: '星级' }, { type: 8, target: 0, value: 30, desc: '经验' }, { type: 15, target: 0, value: 0, desc: '' }, { type: 17, target: 0, value: 0, desc: '' }];
function fixture() {
    const db = new Db(':memory:'), repo = new Repo(db), account = repo.findOrCreateAccount({ account: 'jade-equipment-atomic', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'JadeAtomic', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    const heroes = [1, 2].map(id => createHero(105010, id, 100, 6));
    heroes[0].jade_list = [{ id: 1001, base_id: 4000203, pos: 1, bind: 0, lev: 0, exattr: structuredClone(cultivation) }, { id: 1005, base_id: 4000103, pos: 2, bind: 1, lev: 0, exattr: [] }];
    heroes[1].jade_list = [{ id: 1002, base_id: 4000204, pos: 1, bind: 1, lev: 0, exattr: structuredClone(cultivation) }];
    for (const h of heroes)
        for (const e of h.jade_list)
            assert.equal(data.record<any>('item_data', 'get_data', e.base_id)?.type, e.pos);
    p.set('hero', { heroes, next_id: 3, max_num: 100, buy_count: 0 });
    p.set('bag', { next_id: 2000, items: [{ id: 1003, base_id: 4000205, num: 1, bind: 1, lev: 0, exattr: [] }, { id: 1004, base_id: 4000403, num: 1, bind: 1, lev: 0, exattr: [] }] });
    p.set('wallet', { res: { '-2': 100000, '-3': 1000 } });
    p.flush(true);
    const packets: any[] = [], handlers = new Map<number, any>();
    let observe: ((cmd: number, payload: any) => void) | undefined;
    const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, log: { info() { }, warn() { }, error() { } } };
    const session: any = { player: p, world, send(cmd: number, payload: any) { observe?.(cmd, payload); packets.push({ cmd, data: structuredClone(payload) }); } };
    new JadeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const call = (cmd: number, args: any) => { packets.length = 0; handlers.get(cmd)({ world, session, cmd, data: args, reply: session.send }); return packets.find(v => v.cmd === cmd)?.data; };
    const sql = () => db.all<any>('SELECT module,data FROM role_module WHERE rid=? ORDER BY module', p.rid).map(row => ({ ...row }));
    const state = () => ({ hero: structuredClone(p.read('hero')), bag: structuredClone(p.read('bag')), wallet: structuredClone(p.read('wallet')), dirty: p.dirtyCount, sql: sql() });
    return { db, repo, p, session, call, packets, sql, state, observe: (fn: typeof observe) => { observe = fn; } };
}
const actions = [[20050, { hero_id: 1, pos: 1, item_id: 1003 }], [20051, { hero_id: 1, pos: 1 }], [20052, { src_hero_id: 2, src_pos: 1, tar_hero_id: 1, tar_pos: 1 }]] as const;
for (const [cmd, args] of actions) {
    test(`jade ${cmd} emits success only after exact ownership and cultivation are durable`, () => {
        const f = fixture();
        try {
            const before = f.sql();
            const observedErrors: unknown[] = [];
            f.observe((response, value) => {
                if (response === cmd && value.res === 1) {
                    try {
                        assert.notDeepEqual(f.sql(), before);
                        assert.deepEqual(f.repo.loadModule(f.p.rid, 'hero', null), f.p.read('hero'));
                        assert.deepEqual(f.repo.loadModule(f.p.rid, 'bag', null), f.p.read('bag'));
                    }
                    catch (error) {
                        observedErrors.push(error);
                    }
                }
            });
            assert.equal(f.call(cmd, args).res, 1);
            assert.deepEqual(observedErrors, []);
            const saved: any = f.repo.loadModule(f.p.rid, 'hero', null), bag: any = f.repo.loadModule(f.p.rid, 'bag', null);
            assert.deepEqual(saved, f.p.read('hero'));
            assert.deepEqual(bag, f.p.read('bag'));
            const all = [...bag.items, ...saved.heroes.flatMap((h: any) => h.jade_list)];
            for (const id of [1001, 1002, 1003, 1004, 1005])
                assert.equal(all.filter((e: any) => e.id === id).length, 1);
            assert.deepEqual(all.find((e: any) => e.id === 1001).exattr, cultivation);
            assert.equal(all.find((e: any) => e.id === 1001).bind, 0);
            assert.equal(bag.next_id, 2000);
            const at = (h: number, pos: number) => saved.heroes.find((v: any) => v.id === h).jade_list.find((v: any) => v.pos === pos)?.id;
            assert.equal(at(1, 1), cmd === 20050 ? 1003 : cmd === 20052 ? 1002 : undefined);
            if (cmd === 20052)
                assert.equal(at(2, 1), 1001);
            else
                assert.equal(bag.items.some((v: any) => v.id === 1001), true);
            assert.ok(f.packets.findIndex(p => p.cmd === 20002) < f.packets.findIndex(p => p.cmd === cmd));
        }
        finally {
            f.db.close();
        }
    });
    test(`jade ${cmd} rolls back partial SQLite writes and unrelated pending gold, then retries once`, () => {
        const f = fixture();
        try {
            f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } });
            const before = f.state(), save = f.repo.saveModule.bind(f.repo);
            let writes = 0;
            f.repo.saveModule = (rid, key, value) => { save(rid, key, value); if (++writes === 2)
                throw Error('jade-partial-write'); };
            assert.equal(f.call(cmd, args).res, 0);
            assert.ok(writes > 0);
            assert.deepEqual(f.state(), before);
            assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
            f.repo.saveModule = save;
            assert.equal(f.call(cmd, args).res, 1);
            assert.deepEqual(f.repo.loadModule(f.p.rid, 'hero', null), f.p.read('hero'));
            assert.deepEqual(f.repo.loadModule(f.p.rid, 'bag', null), f.p.read('bag'));
            assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res['-3'], 1200);
        }
        finally {
            f.db.close();
        }
    });
}
for (const args of [{ src_hero_id: 1, src_pos: 1, tar_hero_id: 1, tar_pos: 1 }, { src_hero_id: 2, src_pos: 1, tar_hero_id: 1, tar_pos: 2 }]) {
    test(`same-cell or wrong-type swap ${JSON.stringify(args)} cannot lose or misplace either jade`, () => {
        const f = fixture();
        try {
            const before = f.state();
            assert.equal(f.call(20052, args).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
}
test('type4 jade cannot bypass a life-slot need_type rule intended only for special jinnang', () => {
    const f = fixture();
    try {
        assert.equal(data.record<any>('item_data', 'get_data', 4000403)?.type, 4);
        const before = f.state();
        assert.equal(f.call(20050, { hero_id: 1, pos: 1, item_id: 1004 }).res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('forged swap below the configured role level cannot bypass the jade slot gate', () => {
    const f = fixture();
    try {
        f.p.row.lev = 124;
        const before = f.state();
        assert.equal(f.call(20052, actions[2][1]).res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
for (const [cmd, args] of actions.slice(0, 2)) {
    test(`jade ${cmd} restores both ownership modules after the last SQL write fails and publishes no bag event`, () => {
        const f = fixture();
        try {
            f.p.set('wallet', { res: { '-2': 100000, '-3': 1200 } });
            const before = f.state(), save = f.repo.saveModule.bind(f.repo);
            let writes = 0, events = 0;
            onBagChange(p => { if (p === f.p)
                events++; });
            f.repo.saveModule = (rid, key, value) => { save(rid, key, value); if (++writes === 3)
                throw Error('jade-last-write'); };
            assert.equal(f.call(cmd, args).res, 0);
            assert.equal(writes, 3);
            assert.deepEqual(f.state(), before);
            assert.equal(events, 0);
            f.repo.saveModule = save;
            assert.equal(f.call(cmd, args).res, 1);
            assert.equal(events, 1);
        }
        finally {
            f.db.close();
        }
    });
}
test('a fresh jade stack splits exactly one new ID without copying trained progress or losing the displaced instance', () => {
    const f = fixture();
    try {
        const bag = f.p.read<any>('bag');
        bag.items[0].num = 2;
        bag.items[0].note = 'keep';
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call(20050, actions[0][1]).res, 1);
        const saved: any = f.repo.loadModule(f.p.rid, 'bag', null), hero: any = f.repo.loadModule(f.p.rid, 'hero', null);
        const worn = hero.heroes[0].jade_list.find((e: any) => e.pos === 1);
        assert.equal(worn.id, 2000);
        assert.equal(worn.note, 'keep');
        assert.deepEqual(worn.exattr, []);
        assert.equal(saved.next_id, 2001);
        assert.equal(saved.items.find((e: any) => e.id === 1003).num, 1);
        assert.deepEqual(saved.items.find((e: any) => e.id === 1001).exattr, cultivation);
    }
    finally {
        f.db.close();
    }
});
for (const mode of ['trainedStack', 'allocatorCollision', 'allocatorBehind', 'duplicateBag', 'duplicateWorn', 'duplicateSlot', 'otherEquipmentReference', 'badAttributes']) {
    test(`jade integrity rejects ${mode} without repairing either module or committing pending gold`, () => {
        const f = fixture();
        try {
            const roster = f.p.read<any>('hero'), bag = f.p.read<any>('bag');
            if (mode === 'trainedStack') {
                bag.items[0].num = 2;
                bag.items[0].exattr = structuredClone(cultivation);
            }
            if (mode.startsWith('allocator')) {
                bag.items[0].num = 2;
                bag.next_id = mode === 'allocatorCollision' ? 1005 : 1000;
            }
            if (mode === 'duplicateBag')
                bag.items.push({ ...structuredClone(bag.items[0]), id: 1001 });
            if (mode === 'duplicateWorn')
                roster.heroes[1].jade_list[0].id = 1001;
            if (mode === 'duplicateSlot')
                roster.heroes[0].jade_list.push({ ...structuredClone(roster.heroes[0].jade_list[0]), id: 1006 });
            if (mode === 'otherEquipmentReference')
                roster.heroes[1].seal_list = [{ id: 1001, base_id: 6001010, pos: 1, exattr: [] }];
            if (mode === 'badAttributes')
                roster.heroes[0].jade_list[0].exattr = 'broken';
            f.p.markDirty('hero');
            f.p.markDirty('bag');
            f.p.flush(true);
            f.p.set('wallet', { res: { '-3': 1200 } });
            const before = f.state();
            assert.equal(f.call(20050, actions[0][1]).res, 0);
            assert.deepEqual(f.state(), before);
            assert.deepEqual(f.packets.map(p => p.cmd), [20050]);
        }
        finally {
            f.db.close();
        }
    });
}
for (const key of ['hero', 'bag'])
    for (const bad of ['{broken', 'null']) {
        test(`unreadable durable ${key}=${bad} cannot be replaced behind a valid pending cache`, () => {
            const f = fixture();
            try {
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', bad, f.p.rid, key);
                f.p.set('wallet', { res: { '-3': 1200 } });
                const before = f.state();
                for (const [cmd, args] of actions) {
                    assert.equal(f.call(cmd, args).res, 0);
                    assert.deepEqual(f.state(), before);
                }
            }
            finally {
                f.db.close();
            }
        });
    }
test('a missing legacy destination list is created only when a real one-sided transfer commits', () => {
    const f = fixture();
    try {
        const save = f.p.read<any>('hero');
        delete save.heroes[1].jade_list;
        f.p.markDirty('hero');
        f.p.flush(true);
        assert.equal(f.call(20052, { src_hero_id: 1, src_pos: 1, tar_hero_id: 2, tar_pos: 1 }).res, 1);
        const saved: any = f.repo.loadModule(f.p.rid, 'hero', null);
        assert.equal(saved.heroes[0].jade_list.some((e: any) => e.pos === 1), false);
        assert.equal(saved.heroes[1].jade_list[0].id, 1001);
        assert.deepEqual(saved.heroes[1].jade_list[0].exattr, cultivation);
    }
    finally {
        f.db.close();
    }
});
test('returning a worn jade into an absent bag creates a safe allocator beyond all owned instances', () => {
    const f = fixture();
    try {
        f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'bag');
        const fresh = new Player(f.repo, f.repo.getRole(f.p.rid)!);
        f.session.player = fresh;
        assert.equal(f.call(20051, { hero_id: 1, pos: 1 }).res, 1);
        const saved: any = f.repo.loadModule(f.p.rid, 'bag', null);
        assert.equal(saved.next_id, 1006);
        assert.equal(saved.items[0].id, 1001);
        assert.deepEqual(saved.items[0].exattr, cultivation);
    }
    finally {
        f.db.close();
    }
});
test('missing heroes and malformed native arguments cannot create defaults, truncate IDs or save pending progress', () => {
    const f = fixture();
    try {
        f.p.set('wallet', { res: { '-3': 1200 } });
        const before = f.state();
        for (const [cmd, args] of [[20050, { hero_id: 1.5, pos: 1, item_id: 1003 }], [20050, { hero_id: 1, pos: 1.5, item_id: 1003 }], [20050, { hero_id: 1, pos: 1, item_id: 1003.5 }], [20051, { hero_id: 999, pos: 1 }], [20052, { src_hero_id: 2, src_pos: 8, tar_hero_id: 1, tar_pos: 8 }]] as const) {
            assert.equal(f.call(cmd, args).res, 0);
            assert.deepEqual(f.state(), before);
        }
        f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'hero');
        const fresh = new Player(f.repo, f.repo.getRole(f.p.rid)!);
        fresh.set('wallet', { res: { '-3': 1200 } });
        f.session.player = fresh;
        assert.equal(f.call(20051, { hero_id: 1, pos: 1 }).res, 0);
        assert.equal(fresh.read('hero'), undefined);
        assert.equal(fresh.dirtyCount, 1);
    }
    finally {
        f.db.close();
    }
});
