import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { SealModule } from '../src/game/modules/seal.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addByLabel, getByLabel } from '../src/game/services/wallet.ts';
import { getExattr } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
const commands = [20040, 20041, 20042, 20043, 20044];
function fixture(command: number) {
    const db = new Db(':memory:'), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'seal-atomic', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'SealAtomic', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    const hero = createHero(105010, 1, 100, 6);
    hero.seal_list = [{ id: 800, base_id: 6001010, pos: 1, bind: 0, lev: 0, exattr: [], note: 'keep' } as any];
    hero.dragon_seal_list = [{ pos: 1, dragon_seal_lev: 0, dragon_destiny_lev: 0 }];
    p.set('hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('bag', { next_id: 2000, items: [{ id: 1100, base_id: 6001010, num: 2, bind: 1 }, { id: 1101, base_id: 6002010, num: 1, bind: 0, note: 'wear', exattr: [] }, { id: 1102, base_id: 1000230, num: 20, bind: 1 }] });
    for (const [label, amount] of [['gold', 1000], ['coin', 100000], ['ware_soul', 50000], ['hero_soul', 0]] as const)
        addByLabel(p, label, amount);
    p.flush(true);
    const packets: any[] = [], observedErrors: unknown[] = [], handlers = new Map<number, any>();
    const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1793520000, log: { info() { }, warn() { }, error() { } }, invalidateRank() { } };
    const session: any = { player: p, world, send(cmd: number, payload: any) {
            if (cmd === command && payload.res === 1)
                try {
                    const actor = session.player;
                    for (const key of ['hero', 'bag', 'wallet'])
                        assert.deepEqual(repo.loadModule(actor.rid, key, undefined), actor.read(key));
                }
                catch (error) {
                    observedErrors.push(error);
                }
            packets.push({ cmd, data: structuredClone(payload) });
        } };
    new SealModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
    const args = command === 20040 ? { hero_id: 1, item_id: 1101 } : command === 20044 ? { list: [{ id: 1100, num: 1 }] } : { hero_id: 1, pos: 1, up_num: 1 };
    const call = (input: any = args) => { packets.length = 0; observedErrors.length = 0; handlers.get(command)({ world, session, cmd: command, data: input, reply: session.send }); return packets.find(v => v.cmd === command)?.data; };
    const state = () => ({ hero: structuredClone(p.read('hero')), bag: structuredClone(p.read('bag')), wallet: structuredClone(p.read('wallet')), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', p.rid) });
    return { db, repo, p, world, session, packets, observedErrors, call, state, hero: () => p.read<any>('hero').heroes[0] };
}
for (const command of commands) {
    test(`seal ${command} persists exact ownership, fees and reward before native success`, () => {
        const f = fixture(command);
        try {
            assert.equal(f.call().res, 1);
            assert.deepEqual(f.observedErrors, []);
            assert.ok(f.packets.findIndex(v => v.cmd === 20002) >= 0 && f.packets.findIndex(v => v.cmd === 20002) < f.packets.findIndex(v => v.cmd === command));
            const bag = f.p.read<any>('bag');
            if (command === 20040) {
                assert.equal(f.hero().seal_list[0].id, 1101);
                assert.equal(f.hero().seal_list[0].note, 'wear');
                assert.equal(bag.items.find((i: any) => i.id === 800).note, 'keep');
            }
            if (command === 20041) {
                assert.equal(f.hero().seal_list.length, 0);
                assert.equal(bag.items.find((i: any) => i.id === 800).note, 'keep');
            }
            if (command === 20042) {
                assert.equal(f.hero().dragon_seal_list[0].dragon_seal_lev, 1);
                assert.equal(getExattr(f.hero().seal_list[0].exattr, 3), 1);
                assert.equal(getByLabel(f.p, 'ware_soul'), 49500);
            }
            if (command === 20043) {
                assert.equal(getExattr(f.hero().seal_list[0].exattr, 4), 1);
                assert.equal(bag.items.find((i: any) => i.id === 1102).num, 15);
                assert.equal(bag.items.find((i: any) => i.id === 1100).num, 1);
            }
            if (command === 20042 || command === 20043)
                assert.equal(getByLabel(f.p, 'coin'), 80000);
            if (command === 20044) {
                assert.equal(bag.items.find((i: any) => i.id === 1100).num, 1);
                assert.equal(getByLabel(f.p, 'ware_soul'), 50500);
                assert.equal(getByLabel(f.p, 'hero_soul'), 0);
            }
        }
        finally {
            f.db.close();
        }
    });
    test(`seal ${command} restores partial SQL writes and pending gold with zero success effects before one retry`, () => {
        const f = fixture(command);
        try {
            addByLabel(f.p, 'gold', 200);
            const before = f.state(), save = f.repo.saveModule.bind(f.repo);
            let writes = 0;
            f.repo.saveModule = (rid, key, value) => {
                save(rid, key, value);
                if (++writes === 2)
                    throw Error('seal-partial-sql');
            };
            assert.equal(f.call().res, 0);
            assert.equal(writes, 2);
            assert.deepEqual(f.state(), before);
            assert.deepEqual(f.packets.map(v => v.cmd), [command]);
            f.repo.saveModule = save;
            assert.equal(f.call().res, 1);
            assert.deepEqual(f.observedErrors, []);
            assert.equal(getByLabel(f.p, 'gold'), 1200);
        }
        finally {
            f.db.close();
        }
    });
}
for (const mode of ['duplicate', 'zero', 'unknownMixed'])
    test(`seal resolve ${mode} is rejected as one batch without partial material loss or reward`, () => {
        const f = fixture(20044);
        try {
            if (mode === 'duplicate') {
                f.p.read<any>('bag').items.find((i: any) => i.id === 1100).num = 1;
                f.p.markDirty('bag');
                f.p.flush(true);
            }
            const before = f.state(), list = mode === 'duplicate' ? [{ id: 1100, num: 1 }, { id: 1100, num: 1 }] : mode === 'zero' ? [{ id: 1100, num: 0 }] : [{ id: 1100, num: 1 }, { id: 999999, num: 1 }];
            assert.equal(f.call({ list }).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('cultivated seal resolve returns the same clean instance, exact configured cultivation refunds and fresh same-color materials', () => {
    const f = fixture(20044);
    try {
        const target = f.p.read<any>('bag').items.find((i: any) => i.id === 1100);
        target.num = 1;
        target.bind = 0;
        target.note = 'trained-preserved';
        target.exattr = [3, 4, 11].map(type => ({ type, target: 0, value: 1, desc: '' }));
        target.lev = 1;
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call().res, 1);
        assert.deepEqual(f.observedErrors, []);
        const bag = f.p.read<any>('bag'), retained = bag.items.find((i: any) => i.id === 1100);
        assert.equal(retained.base_id, 6001010);
        assert.equal(retained.bind, 0);
        assert.equal(retained.note, 'trained-preserved');
        assert.equal(retained.lev, 0);
        for (const type of [3, 4, 11])
            assert.equal(getExattr(retained.exattr, type), 0);
        assert.equal(getByLabel(f.p, 'coin'), 140000);
        assert.equal(getByLabel(f.p, 'ware_soul'), 50500);
        assert.equal(getByLabel(f.p, 'seal_destiny_exp'), 36);
        assert.equal(getByLabel(f.p, 'hero_soul'), 0);
        assert.equal(bag.items.find((i: any) => i.id === 1102).num, 25);
        assert.deepEqual(bag.items.find((i: any) => i.id === 2000), { id: 2000, base_id: 6001010, num: 1, bind: 1, lev: 0, exattr: [] });
        assert.equal(bag.next_id, 2001);
    }
    finally {
        f.db.close();
    }
});
test('refinement only eats untrained same-type configured material, never a cultivated peer', () => {
    const f = fixture(20043);
    try {
        const bag = f.p.read<any>('bag');
        bag.items.find((i: any) => i.id === 1100).num = 1;
        bag.items.push({ id: 1200, base_id: 6001010, num: 1, bind: 0, note: 'keep-trained', exattr: [{ type: 4, target: 0, value: 1, desc: '' }] });
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call().res, 1);
        assert.equal(f.p.read<any>('bag').items.some((i: any) => i.id === 1100), false);
        assert.equal(f.p.read<any>('bag').items.find((i: any) => i.id === 1200).note, 'keep-trained');
        const before = f.state();
        assert.equal(f.call().res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('batch strengthen stops at the last affordable complete level, persisting exact slot and item projections', () => {
    const f = fixture(20042);
    try {
        addByLabel(f.p, 'coin', -56000);
        addByLabel(f.p, 'ware_soul', -48900);
        f.p.flush(true);
        assert.equal(f.call({ hero_id: 1, pos: 1, up_num: 10 }).new_lev, 2);
        assert.equal(f.hero().dragon_seal_list[0].dragon_seal_lev, 2);
        assert.equal(getExattr(f.hero().seal_list[0].exattr, 3), 2);
        assert.equal(getByLabel(f.p, 'coin'), 0);
        assert.equal(getByLabel(f.p, 'ware_soul'), 0);
        const before = f.state();
        const reply = f.call();
        assert.equal(reply.res, 0);
        assert.equal(reply.new_lev, 2);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
for (const key of ['hero', 'bag', 'wallet'])
    for (const raw of ['{broken', 'null', '[]'])
        test(`seal rejects durable ${key}=${raw} hidden by valid pending cache without resetting it`, () => {
            const f = fixture(20043);
            try {
                for (const key of ['hero', 'bag', 'wallet'])
                    f.p.read(key);
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
                addByLabel(f.p, 'gold', 200);
                const before = f.state();
                assert.equal(f.call().res, 0);
                assert.deepEqual(f.state(), before);
                assert.deepEqual(f.packets.map(v => v.cmd), [20043]);
            }
            finally {
                f.db.close();
            }
        });
for (const mode of ['duplicateBag', 'duplicateSlot', 'wornInBag', 'otherEquipment', 'badAttrs', 'badGrowth', 'trainedStack', 'badWallet'])
    test(`seal integrity rejects ${mode} and preserves existing pending state`, () => {
        const f = fixture(20040);
        try {
            const bag = f.p.read<any>('bag'), hero = f.hero();
            if (mode === 'duplicateBag')
                bag.items.push(structuredClone(bag.items[0]));
            if (mode === 'duplicateSlot')
                hero.seal_list.push({ ...hero.seal_list[0], id: 801 });
            if (mode === 'wornInBag')
                bag.items[0].id = 800;
            if (mode === 'otherEquipment')
                hero.jade_list = [{ id: 1101, base_id: 4000205, pos: 1, exattr: [] }];
            if (mode === 'badAttrs')
                hero.seal_list[0].exattr = [{ type: 4, value: 1.5 }];
            if (mode === 'badGrowth')
                hero.dragon_seal_list.push({ pos: 1, dragon_seal_lev: 1, dragon_destiny_lev: 0 });
            if (mode === 'trainedStack') {
                const e = bag.items.find((i: any) => i.id === 1101);
                e.num = 2;
                e.exattr = [{ type: 4, target: 0, value: 1, desc: '' }];
            }
            if (mode === 'badWallet')
                f.p.read<any>('wallet').res['-3'] = -1;
            for (const key of ['hero', 'bag', 'wallet'])
                f.p.markDirty(key);
            const before = f.state();
            assert.equal(f.call().res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('wearing a fresh seal stack splits one independent ID, preserves metadata and returns the old instance once', () => {
    const f = fixture(20040);
    try {
        f.p.read<any>('bag').items.find((i: any) => i.id === 1101).num = 2;
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call().res, 1);
        assert.deepEqual(f.observedErrors, []);
        assert.equal(f.hero().seal_list[0].id, 2000);
        assert.equal(f.hero().seal_list[0].note, 'wear');
        const bag = f.p.read<any>('bag');
        assert.equal(bag.items.find((i: any) => i.id === 1101).num, 1);
        assert.equal(bag.next_id, 2001);
        assert.equal(bag.items.filter((i: any) => i.id === 800).length, 1);
    }
    finally {
        f.db.close();
    }
});
for (const mode of ['strengthenStep', 'refineTarget', 'refineMaterial', 'refund'])
    test(`seal missing config ${mode} never creates free progress or destroys materials`, () => {
        const command = mode === 'strengthenStep' ? 20042 : mode === 'refund' ? 20044 : 20043, f = fixture(command), original = data.record;
        try {
            if (mode === 'refund') {
                const e = f.p.read<any>('bag').items.find((i: any) => i.id === 1100);
                e.num = 1;
                e.exattr = [{ type: 4, target: 0, value: 1, desc: '' }];
                f.p.markDirty('bag');
                f.p.flush(true);
            }
            data.record = function (table: string, sheet: string, key: any) {
                if (table === 'hero_seal_data' && (mode === 'strengthenStep' ? sheet === '2' && key === 11001 : mode === 'refineTarget' ? sheet === '3' && key === 11001 : mode === 'refineMaterial' ? sheet === '6' : sheet === '3' && key === 11001))
                    return undefined;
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
for (const command of [20040, 20041, 20042, 20043])
    test(`seal ${command} cannot truncate native fractional hero IDs or flush pending funds`, () => {
        const f = fixture(command);
        try {
            addByLabel(f.p, 'gold', 200);
            const before = f.state();
            assert.equal(f.call({ hero_id: 1.9, pos: 1, up_num: 1, item_id: 1101 }).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('forged wear cannot equip another kingdom seal that the original client filters out', () => {
    const f = fixture(20040);
    try {
        const bag = f.p.read<any>('bag'), row = data.sheet<any>('item_data', 'get_data');
        const base = Number(Object.keys(row).find(key => row[key].group === 22 && row[key].type === 1 && row[key].realm === 2));
        assert.ok(base > 0);
        bag.items.find((i: any) => i.id === 1101).base_id = base;
        f.p.markDirty('bag');
        f.p.flush(true);
        const before = f.state();
        assert.equal(f.call().res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('native duplicate stack cards aggregate their quantities and consume exactly the owned stack once', () => {
    const f = fixture(20044);
    try {
        assert.equal(f.call({ list: [{ id: 1100, num: 1 }, { id: 1100, num: 1 }] }).res, 1);
        assert.deepEqual(f.observedErrors, []);
        assert.equal(f.p.read<any>('bag').items.some((i: any) => i.id === 1100), false);
        assert.equal(getByLabel(f.p, 'ware_soul'), 51000);
        assert.equal(getByLabel(f.p, 'hero_soul'), 0);
    }
    finally {
        f.db.close();
    }
});
test('unwear carries authoritative strength and destiny to the instance and clears the slot before a refund can leave free growth', () => {
    const f = fixture(20041);
    try {
        const hero = f.hero();
        hero.dragon_seal_list[0].dragon_seal_lev = 2;
        hero.dragon_seal_list[0].dragon_destiny_lev = 1;
        f.p.markDirty('hero');
        f.p.flush(true);
        assert.equal(f.call().res, 1);
        const entry = f.p.read<any>('bag').items.find((i: any) => i.id === 800);
        assert.equal(getExattr(entry.exattr, 3), 2);
        assert.equal(getExattr(entry.exattr, 11), 1);
        assert.equal(f.hero().dragon_seal_list[0].dragon_seal_lev, 0);
        assert.equal(f.hero().dragon_seal_list[0].dragon_destiny_lev, 0);
    }
    finally {
        f.db.close();
    }
});
test('wearing a trained seal installs its own strength and destiny rather than inheriting the displaced item growth', () => {
    const f = fixture(20040);
    try {
        const entry = f.p.read<any>('bag').items.find((i: any) => i.id === 1101);
        entry.exattr = [{ type: 3, target: 0, value: 2, desc: '' }, { type: 11, target: 0, value: 1, desc: '' }];
        f.hero().dragon_seal_list[0].dragon_seal_lev = 3;
        f.p.markDirty('hero');
        f.p.markDirty('bag');
        f.p.flush(true);
        assert.equal(f.call().res, 1);
        assert.equal(f.hero().dragon_seal_list[0].dragon_seal_lev, 2);
        assert.equal(f.hero().dragon_seal_list[0].dragon_destiny_lev, 1);
        assert.equal(getExattr(f.p.read<any>('bag').items.find((i: any) => i.id === 800).exattr, 3), 3);
    }
    finally {
        f.db.close();
    }
});
test('absent legacy bag is created only by a successful unwear with safe identity and cultivation', () => {
    const f = fixture(20041);
    try {
        f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'bag');
        const fresh = new Player(f.repo, f.p.row);
        f.session.player = fresh;
        assert.equal(f.call().res, 1);
        const bag = fresh.read<any>('bag');
        assert.equal(bag.items[0].id, 800);
        assert.equal(bag.items[0].note, 'keep');
        assert.ok(bag.next_id > 800);
    }
    finally {
        f.db.close();
    }
});
test('rejected first operation cannot construct absent hero, bag or wallet saves', () => {
    const f = fixture(20040);
    try {
        for (const key of ['hero', 'bag', 'wallet'])
            f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, key);
        const fresh = new Player(f.repo, f.p.row);
        f.session.player = fresh;
        const before = f.repo.listModules(f.p.rid);
        assert.equal(f.call().res, 0);
        assert.equal(fresh.dirtyCount, 0);
        assert.deepEqual(f.repo.listModules(f.p.rid), before);
    }
    finally {
        f.db.close();
    }
});
test('resolve cannot select an unowned ID that an earlier cultivated refund would create later in the same request', () => {
    const f = fixture(20044);
    try {
        const entry = f.p.read<any>('bag').items.find((i: any) => i.id === 1100);
        entry.num = 1;
        entry.exattr = [{ type: 4, target: 0, value: 1, desc: '' }];
        f.p.markDirty('bag');
        f.p.flush(true);
        const before = f.state();
        assert.equal(f.call({ list: [{ id: 1100, num: 1 }, { id: 2000, num: 1 }] }).res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('allocator collision prevents stack splitting without moving either seal or repairing the allocator', () => {
    const f = fixture(20040);
    try {
        const bag = f.p.read<any>('bag');
        bag.items.find((i: any) => i.id === 1101).num = 2;
        bag.next_id = 1100;
        f.p.markDirty('bag');
        f.p.flush(true);
        const before = f.state();
        assert.equal(f.call().res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('trained refund SQL failure restores reset attributes, material instance allocation and all currencies before an exact retry', () => {
    const f = fixture(20044);
    try {
        const entry = f.p.read<any>('bag').items.find((i: any) => i.id === 1100);
        entry.num = 1;
        entry.exattr = [3, 4, 11].map(type => ({ type, target: 0, value: 1, desc: '' }));
        f.p.markDirty('bag');
        f.p.flush(true);
        addByLabel(f.p, 'gold', 200);
        const before = f.state(), save = f.repo.saveModule.bind(f.repo);
        let writes = 0;
        f.repo.saveModule = (rid, key, value) => { save(rid, key, value); if (++writes === 2)
            throw Error('trained-refund-partial'); };
        assert.equal(f.call().res, 0);
        assert.equal(writes, 2);
        assert.deepEqual(f.state(), before);
        assert.deepEqual(f.packets.map(v => v.cmd), [20044]);
        f.repo.saveModule = save;
        assert.equal(f.call().res, 1);
        assert.deepEqual(f.observedErrors, []);
        assert.equal(f.p.read<any>('bag').next_id, 2001);
        assert.equal(getByLabel(f.p, 'gold'), 1200);
        assert.equal(getByLabel(f.p, 'coin'), 140000);
        assert.equal(getByLabel(f.p, 'seal_destiny_exp'), 36);
    }
    finally {
        f.db.close();
    }
});
