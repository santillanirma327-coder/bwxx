import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';
import { addItem, onBagChange } from '../src/game/services/item.ts';
import { addRes, costRes, onWalletChange } from '../src/game/services/wallet.ts';
function fixture() {
    const db = new Db(':memory:'), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'deferred-notifications', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Notifications', lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('bag', { items: [], next_id: 1000 });
    p.set('wallet', { res: { '-3': 100 } });
    p.flush(true);
    return { db, repo, p };
}
test('rolled-back item and wallet changes cannot escape through global listeners', () => {
    const f = fixture();
    try {
        let bag = 0, wallet = 0;
        onBagChange(p => { if (p === f.p)
            bag++; });
        onWalletChange(p => { if (p === f.p)
            wallet++; });
        assert.throws(() => f.p.commitMutation(() => { addItem(f.p, 1000050, 10); addRes(f.p, -3, 50); throw Error('rollback'); }), /rollback/);
        assert.equal(bag, 0);
        assert.equal(wallet, 0);
        assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'bag', null).items, []);
        assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res['-3'], 100);
    }
    finally {
        f.db.close();
    }
});
test('detached simulations cannot notify actual game subscribers or mutate the source', () => {
    const f = fixture();
    try {
        const view = previewPlayer(f.p);
        let bag = 0, wallet = 0;
        onBagChange(p => { if (p === view)
            bag++; });
        onWalletChange(p => { if (p === view)
            wallet++; });
        addItem(view, 1000050, 10);
        assert.equal(costRes(view, -3, 50), true);
        assert.equal(bag, 0);
        assert.equal(wallet, 0);
        assert.deepEqual(f.p.read<any>('bag').items, []);
        assert.equal(f.p.read<any>('wallet').res['-3'], 100);
        assert.equal(f.p.dirtyCount, 0);
    }
    finally {
        f.db.close();
    }
});
test('successful item and wallet subscribers observe committed SQL, while nontransactional calls stay synchronous', () => {
    const f = fixture();
    try {
        const seen: any[] = [];
        onBagChange(p => { if (p === f.p)
            seen.push(['bag', f.repo.loadModule<any>(p.rid, 'bag', null).items.length]); });
        onWalletChange(p => { if (p === f.p)
            seen.push(['wallet', f.repo.loadModule<any>(p.rid, 'wallet', null).res['-3']]); });
        f.p.commitMutation(() => { addItem(f.p, 1000050, 10); addRes(f.p, -3, 50); });
        assert.deepEqual(seen, [['bag', 1], ['wallet', 150]]);
        const count = seen.length;
        addRes(f.p, -3, 1);
        assert.equal(seen.length, count + 1);
    }
    finally {
        f.db.close();
    }
});
