import test from 'node:test';
import assert from 'node:assert/strict';
import { createVrcxRoomStateBridge } from '../src/autoguard/vrcxStoreBridge.js';

test('live VRCX room changes and roster mutations reach the scanner', async () => {
    let snapshot = { location: 'wrld_one:instance', players: [{ userId: 'usr_one', displayName: 'One' }] };
    let notify;
    const received = [];
    const bridge = createVrcxRoomStateBridge({
        subscribe: callback => { notify = callback; callback(); return () => {}; },
        readSnapshot: () => snapshot,
        onRoomChanged: async (location, players) => {
            received.push({ location, players: players.map(player => player.userId) });
            return { action: 'synced' };
        }
    });

    await bridge.sync();
    assert.deepEqual(received, [
        { location: 'wrld_one:instance', players: ['usr_one'] }
    ]);

    snapshot = {
        location: 'wrld_one:instance',
        players: [
            { userId: 'usr_one', displayName: 'One' },
            { userId: 'usr_two', displayName: 'Two' }
        ]
    };
    await bridge.sync();
    assert.deepEqual(received[1], {
        location: 'wrld_one:instance',
        players: ['usr_one', 'usr_two']
    });

    snapshot = { location: 'wrld_two:instance', players: [] };
    notify();
    await bridge.sync();
    assert.equal(received.at(-1).location, 'wrld_two:instance');
    assert.equal(received.length, 3);
});

test('unrelated VRCX store updates do not resend an unchanged room snapshot', async () => {
    let snapshot = { location: 'wrld_same:instance', players: [{ userId: 'usr_one' }] };
    let notify;
    const received = [];
    createVrcxRoomStateBridge({
        subscribe: callback => { notify = callback; return () => {}; },
        readSnapshot: () => snapshot,
        onRoomChanged: async (location, players) => received.push([location, players.length])
    });

    await notify();
    await notify();
    assert.deepEqual(received, [['wrld_same:instance', 1]]);
});

test('invalid-ID roster entries are forwarded for scanner diagnostics', async () => {
    const received = [];
    const bridge = createVrcxRoomStateBridge({
        subscribe: () => () => {},
        readSnapshot: () => ({
            location: 'wrld_missing:instance',
            players: [{ displayName: 'No ID' }]
        }),
        onRoomChanged: async (location, players) => received.push({ location, players })
    });
    await bridge.sync();
    assert.equal(received[0].players[0].displayName, 'No ID');
    bridge.dispose();
});
