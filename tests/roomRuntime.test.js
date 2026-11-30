import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomScannerRuntime } from '../src/autoguard/roomRuntime.js';

const userId = n => 'usr_12345678-1234-1234-1234-' + String(n).padStart(12, '0');

test('a VRCX room commit hydrates the committed roster and publishes live counts', async () => {
    const profiles = new Map([[userId(1), { id: userId(1), bio: '' }]]);
    const events = [];
    const stats = [];
    const runtime = createRoomScannerRuntime({
        inspectProfile: async () => ({ action: 'no-match' }),
        getProfile: id => profiles.get(id) || null,
        getCurrentUserId: () => userId(99),
        onEvent: event => events.push(event),
        onStats: value => stats.push(value)
    });

    await runtime.onRoomChanged('wrld_alpha:instance', [
        { userId: userId(1), displayName: 'First' },
        { userId: userId(2), displayName: 'Second' }
    ]);

    assert.equal(runtime.getStats().location, 'wrld_alpha:instance');
    assert.equal(runtime.getStats().present, 2);
    assert.equal(runtime.getStats().scanned, 1);
    assert.equal(runtime.getStats().pending, 1);
    assert.ok(events.some(event => event.action === 'awaiting-profile' && event.userId === userId(2)));
    assert.ok(stats.length > 0);
});

test('a joined VRCX player waits for VRCX to cache the profile; AutoGuard does not fetch it', async () => {
    let profile = null;
    const calls = [];
    const runtime = createRoomScannerRuntime({
        inspectProfile: async ref => { calls.push(ref.id); return { action: 'no-match' }; },
        getProfile: () => profile,
        getCurrentUserId: () => userId(99),
        onStats: () => {}
    });

    await runtime.onRoomChanged('wrld_beta:instance', []);
    const joined = await runtime.onPlayerJoined({
        userId: userId(3),
        displayName: 'Third',
        location: 'wrld_beta:instance',
        timestamp: 3000
    });

    assert.equal(joined.action, 'awaiting-profile');
    assert.equal(runtime.getStats().present, 1);
    assert.equal(runtime.getStats().pending, 1);
    assert.deepEqual(calls, []);

    // Represents VRCX's normal applyPublicProfile/cache path.
    profile = { id: userId(3), displayName: 'Third', bio: '' };
    const result = await runtime.onProfileAvailable(profile);
    assert.equal(result.action, 'no-match');
    assert.deepEqual(calls, [userId(3)]);
    assert.equal(runtime.getStats().scanned, 1);
    assert.equal(runtime.getStats().pending, 0);
});

test('stale player-join location cannot override the latest VRCX room transition', async () => {
    const seen = [];
    const runtime = createRoomScannerRuntime({
        inspectProfile: async (_profile, _selfId, context) => {
            seen.push(context.location);
            return { action: 'no-match' };
        },
        getProfile: id => ({ id, bio: '' }),
        getCurrentUserId: () => userId(99),
        onStats: () => {}
    });
    await runtime.onRoomChanged('wrld_new:instance', []);
    const joined = await runtime.onPlayerJoined({
        userId: userId(5),
        location: 'wrld_old:instance',
        timestamp: 5000
    });
    assert.equal(joined.action, 'ignored');
    assert.equal(joined.reason, 'stale-room-event');
    assert.equal(runtime.getStats().location, 'wrld_new:instance');
    assert.equal(runtime.getStats().present, 0);
    assert.deepEqual(seen, []);
});

test('same-room roster replays merge without resetting successful scans', async () => {
    const calls = [];
    const first = userId(10);
    const second = userId(11);
    const runtime = createRoomScannerRuntime({
        inspectProfile: async profile => {
            calls.push(profile.id);
            return { action: 'no-match' };
        },
        getProfile: id => ({ id, bio: '' }),
        getCurrentUserId: () => userId(99),
        onStats: () => {}
    });

    await runtime.onRoomChanged('wrld_same:instance', [{ userId: first }]);
    assert.equal(runtime.getStats().scanned, 1);

    const sync = await runtime.onRoomChanged('wrld_same:instance', [
        { userId: first },
        { userId: second }
    ]);

    assert.equal(sync.action, 'roster-scanned');
    assert.equal(runtime.getStats().present, 2);
    assert.equal(runtime.getStats().scanned, 2);
    assert.deepEqual(calls, [first, second]);
});

test('VRCX room reset clears the current scanner session', async () => {
    const runtime = createRoomScannerRuntime({
        inspectProfile: async () => ({ action: 'no-match' }),
        getProfile: id => ({ id, bio: '' }),
        getCurrentUserId: () => userId(99),
        onStats: () => {}
    });
    await runtime.onRoomChanged('wrld_leave:instance', [{ userId: userId(12) }]);
    assert.equal(runtime.getStats().present, 1);

    const cleared = await runtime.onRoomChanged('', []);
    assert.equal(cleared.action, 'room-cleared');
    assert.equal(runtime.getStats().location, '');
    assert.equal(runtime.getStats().present, 0);
    assert.equal(runtime.getStats().scanned, 0);
    assert.equal(runtime.getStats().pending, 0);
});

test('a VRCX public-profile cache update resumes only a pending player in the active room', async () => {
    const calls = [];
    let cachedProfile = null;
    const runtime = createRoomScannerRuntime({
        inspectProfile: async profile => {
            calls.push(profile.id);
            return { action: 'no-match' };
        },
        getProfile: () => cachedProfile,
        getCurrentUserId: () => userId(99),
        onStats: () => {}
    });

    await runtime.onRoomChanged('wrld_profile:instance', [
        { userId: userId(13), displayName: 'Pending' }
    ]);
    const ignored = await runtime.onProfileAvailable({ id: userId(14), bio: '' });
    assert.equal(ignored.action, 'ignored');

    cachedProfile = { id: userId(13), displayName: 'Pending', bio: '' };
    const result = await runtime.onProfileAvailable(cachedProfile);
    assert.equal(result.action, 'no-match');
    assert.deepEqual(calls, [userId(13)]);
});
test('duplicate room commits during VRCX initialization do not reset the active scan session', async () => {
    let finishInitialization;
    const initialize = () => new Promise(resolve => { finishInitialization = resolve; });
    const calls = [];
    const first = userId(30), second = userId(31);
    const runtime = createRoomScannerRuntime({
        inspectProfile: async profile => {
            calls.push(profile.id);
            return { action: 'no-match' };
        },
        getProfile: id => ({ id, bio: '' }),
        getCurrentUserId: () => userId(99),
        initialize,
        onStats: () => {}
    });

    const initial = runtime.onRoomChanged('wrld_race:instance', [{ userId: first }]);
    await Promise.resolve();
    const replay = runtime.onRoomChanged('wrld_race:instance', [
        { userId: first },
        { userId: second }
    ]);
    finishInitialization();

    await Promise.all([initial, replay]);
    assert.equal(runtime.getStats().location, 'wrld_race:instance');
    assert.equal(runtime.getStats().present, 2);
    assert.equal(runtime.getStats().scanned, 2);
    assert.deepEqual(calls.sort(), [first, second].sort());
});
