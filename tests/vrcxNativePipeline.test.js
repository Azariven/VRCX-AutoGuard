import test from 'node:test';
import assert from 'node:assert/strict';
import { createVrcxNativePipeline } from '../src/autoguard/vrcxNativePipeline.js';

test('forwards the exact room roster after VRCX commits the room state', async () => {
    const received = [];
    const statuses = [];
    const pipeline = createVrcxNativePipeline({
        onRoomCommitted: async (location, players) => {
            received.push({ type: 'room', location, players });
            return { action: 'accepted' };
        },
        onStatus: value => statuses.push(value)
    });

    const roster = [
        { userId: 'usr_one', displayName: 'One' },
        { userId: 'usr_two', displayName: 'Two' }
    ];
    const result = await pipeline.roomCommitted('wrld_native:instance', roster);

    assert.equal(result.action, 'accepted');
    assert.equal(pipeline.getActiveLocation(), 'wrld_native:instance');
    assert.deepEqual(received[0], {
        type: 'room',
        location: 'wrld_native:instance',
        players: roster
    });
    assert.equal(statuses.at(-1).status, 'connected');
    assert.equal(statuses.at(-1).source, 'VRCX native coordinator pipeline');
});

test('forwards joins and leaves through the same committed VRCX room', async () => {
    const received = [];
    const pipeline = createVrcxNativePipeline({
        onRoomCommitted: async () => {},
        onPlayerCommitted: async player => received.push({ type: 'join', player }),
        onPlayerRemoved: async (id, timestamp) => received.push({ type: 'leave', id, timestamp })
    });

    await pipeline.roomCommitted('wrld_events:instance', []);
    await pipeline.playerCommitted({ userId: 'usr_join', displayName: 'Joiner' });
    await pipeline.playerRemoved('usr_join', 12345);

    assert.deepEqual(received, [
        {
            type: 'join',
            player: { userId: 'usr_join', displayName: 'Joiner', location: 'wrld_events:instance' }
        },
        { type: 'leave', id: 'usr_join', timestamp: 12345 }
    ]);
});

test('rejects stale room events instead of silently switching the active room', async () => {
    const received = [];
    const errors = [];
    const pipeline = createVrcxNativePipeline({
        onRoomCommitted: async () => {},
        onPlayerCommitted: async player => received.push(player),
        onError: (error, context) => errors.push({ error, context })
    });

    await pipeline.roomCommitted('wrld_current:instance', []);
    const result = await pipeline.playerCommitted({
        userId: 'usr_stale',
        location: 'wrld_previous:instance'
    });

    assert.equal(result.action, 'ignored');
    assert.equal(result.reason, 'stale-room-event');
    assert.equal(pipeline.getActiveLocation(), 'wrld_current:instance');
    assert.equal(received.length, 0);
    assert.equal(errors[0].context.action, 'stale-player-event');
});

test('profile cache notifications use VRCX-applied profile objects', async () => {
    let received = null;
    const pipeline = createVrcxNativePipeline({
        onPublicProfileCached: async profile => { received = profile; }
    });
    const profile = { id: 'usr_profile', bio: 'cached by VRCX' };
    await pipeline.publicProfileCached(profile);
    assert.equal(received, profile);
});

test('Game Log disablement pauses the native pipeline without polling VRCX stores', () => {
    const statuses = [];
    const pipeline = createVrcxNativePipeline({ onStatus: status => statuses.push(status) });
    pipeline.paused('VRCX Game Log 已停用');
    assert.equal(statuses.at(-1).status, 'paused');
    assert.equal(statuses.at(-1).reason, 'VRCX Game Log 已停用');
    assert.equal(pipeline.getActiveLocation(), '');
});

test('failed AutoGuard callbacks are contained and do not escape into VRCX', async () => {
    const errors = [];
    const pipeline = createVrcxNativePipeline({
        onRoomCommitted: async () => { throw new Error('scanner unavailable'); },
        onError: (error, context) => errors.push({ error, context })
    });
    const result = await pipeline.roomCommitted('wrld_safe:instance', []);
    assert.equal(result.action, 'error');
    assert.equal(errors[0].error.message, 'scanner unavailable');
    assert.equal(errors[0].context.action, 'room-committed');
});


test('paused Game Log pipeline rejects player/profile events until a room snapshot resumes it', async () => {
    const joins = [];
    const profiles = [];
    const rooms = [];
    const pipeline = createVrcxNativePipeline({
        onRoomCommitted: async (location, players) => rooms.push({ location, players }),
        onPlayerCommitted: async player => joins.push(player),
        onPublicProfileCached: async profile => profiles.push(profile)
    });

    await pipeline.roomCommitted('wrld_pause:instance', []);
    pipeline.paused('VRCX Game Log disabled');

    const pausedJoin = await pipeline.playerCommitted({ userId: 'usr_paused' });
    const pausedProfile = await pipeline.publicProfileCached({ id: 'usr_paused', bio: '' });
    const pausedLeave = await pipeline.playerRemoved('usr_paused');
    await pipeline.roomCommitted('', []);
    const stillPausedAfterReset = await pipeline.playerCommitted({ userId: 'usr_still_paused' });

    assert.equal(pausedJoin.action, 'paused');
    assert.equal(stillPausedAfterReset.action, 'paused');
    assert.equal(pausedProfile.action, 'paused');
    assert.equal(pausedLeave.action, 'paused');
    assert.equal(joins.length, 0);
    assert.equal(profiles.length, 0);

    await pipeline.roomCommitted('wrld_pause:instance', [{ userId: 'usr_resumed' }]);
    await pipeline.playerCommitted({ userId: 'usr_resumed' });
    await pipeline.publicProfileCached({ id: 'usr_resumed', bio: '' });

    assert.equal(rooms.length, 3);
    assert.equal(rooms[1].location, '');
    assert.equal(joins.length, 1);
    assert.equal(profiles.length, 1);
    assert.equal(joins[0].userId, 'usr_resumed');
});
