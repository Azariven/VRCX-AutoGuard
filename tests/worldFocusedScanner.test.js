import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldFocusedScanner } from '../src/autoguard/worldFocusedScanner.js';

const id = n => 'usr_12345678-1234-1234-1234-' + String(n).padStart(12, '0');

test('scans a current-world player once and ignores repeat join events', async () => {
  const calls = [];
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => { calls.push(profile.id); return { action: 'no-match' }; }
  });
  scanner.enterWorld({ currentLocation: 'wrld_test:private', currentUserId: id(99) });
  await scanner.playerJoined({ userId: id(1), timestamp: 1000 });
  await scanner.playerJoined({ userId: id(1), timestamp: 2000 });
  assert.deepEqual(calls, [id(1)]);
});

test('formal whitelist players are excluded from automatic scanning', async () => {
  let calls = 0;
  const scanner = createWorldFocusedScanner({
    getWhitelist: () => [id(2)], getProfile: userId => ({ id: userId }),
    inspectProfile: async () => { calls++; return { action: 'no-match' }; }
  });
  scanner.enterWorld({ currentLocation: 'private', currentUserId: id(99) });
  const result = await scanner.playerJoined({ userId: id(2) });
  assert.equal(result.action, 'whitelisted');
  assert.equal(scanner.getStats().present, 0);
  assert.equal(calls, 0);
});

test('recent friend-added timestamp is recognized only when the friend enters the world', async () => {
  const reasons = [], userId = id(3);
  const scanner = createWorldFocusedScanner({
    getProfile: id => ({ id, bio: '' }),
    inspectProfile: async (_profile, _self, context) => {
      reasons.push(context.reason); return { action: 'no-match' };
    }
  });
  scanner.setFriendAdded(userId, 1000);
  scanner.enterWorld({ currentLocation: 'public', currentUserId: id(99) });
  await scanner.playerJoined({ userId, timestamp: 2000 });
  assert.deepEqual(reasons, ['recent-friend-in-world']);
});

test('scans a newly joined non-friend in the active room exactly once', async () => {
  const calls = [];
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => {
      calls.push(profile.id);
      return { action: 'no-match' };
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_test:public', currentUserId: id(99) });
  // No friend-added timestamp is registered: this is an ordinary room visitor.
  await scanner.playerJoined({ userId: id(4), timestamp: 3000 });
  await scanner.playerJoined({ userId: id(4), timestamp: 4000 });
  assert.deepEqual(calls, [id(4)]);
});

test('transient profile inspection failure can be retried when the profile is available again', async () => {
  const calls = [];
  let fail = true;
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => {
      calls.push(profile.id);
      if (fail) {
        fail = false;
        throw new Error('temporary API failure');
      }
      return { action: 'no-match' };
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_retry:instance', currentUserId: id(99) });
  const first = await scanner.playerJoined({ userId: id(5), timestamp: 5000 });
  assert.equal(first.action, 'error');
  const retry = await scanner.profileAvailable(id(5));
  assert.equal(retry.action, 'no-match');
  assert.deepEqual(calls, [id(5), id(5)]);
  assert.equal(scanner.getStats().scanned, 1);
});

test('a scan completing after room transition cannot mark the new room scan complete', async () => {
  let resolveFirst;
  const calls = [];
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => {
      calls.push(profile.id);
      if (calls.length === 1) return new Promise(resolve => { resolveFirst = resolve; });
      return { action: 'no-match' };
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_a:instance', currentUserId: id(99) });
  const first = scanner.playerJoined({ userId: id(6), timestamp: 6000 });
  await Promise.resolve();
  scanner.enterWorld({ currentLocation: 'wrld_b:instance', players: [{ userId: id(6) }], currentUserId: id(99) });
  resolveFirst({ action: 'no-match' });
  await first;
  const stats = scanner.getStats();
  assert.equal(stats.scanned, 0);
});

test('duplicate join events do not start concurrent profile inspections', async () => {
  let finish;
  const calls = [];
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => {
      calls.push(profile.id);
      return new Promise(resolve => { finish = resolve; });
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_concurrent:instance', currentUserId: id(99) });
  const first = scanner.playerJoined({ userId: id(7), timestamp: 7000 });
  await Promise.resolve();
  const duplicate = await scanner.playerJoined({ userId: id(7), timestamp: 7001 });
  assert.equal(duplicate.action, 'scan-in-progress');
  assert.deepEqual(calls, [id(7)]);
  finish({ action: 'no-match' });
  await first;
  assert.equal(scanner.getStats().scanned, 1);
});

test('initial roster is scanned through the same one-scan-per-session path', async () => {
  const calls = [];
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => { calls.push(profile.id); return { action: 'no-match' }; }
  });
  scanner.enterWorld({
    currentLocation: 'wrld_roster:instance',
    currentUserId: id(99),
    players: [{ userId: id(8) }, { userId: id(9) }]
  });
  const result = await scanner.scanInitialRoster();
  assert.equal(result.count, 2);
  assert.deepEqual(calls, [id(8), id(9)]);
  assert.equal(scanner.getStats().scanned, 2);
});
test('profile verification errors do not mark the player scanned and can be retried', async () => {
  const idValue = id(12);
  let attempts = 0;
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: 'hexed.cc' }),
    inspectProfile: async () => {
      attempts++;
      return attempts === 1
        ? { action: 'error', message: 'second profile fetch failed' }
        : { action: 'preview' };
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_verify:instance', currentUserId: id(99) });
  const first = await scanner.playerJoined({ userId: idValue, timestamp: 12000 });
  assert.equal(first.action, 'error');
  assert.equal(scanner.getStats().scanned, 0);
  const retry = await scanner.playerJoined({ userId: idValue, timestamp: 12001 });
  assert.equal(retry.action, 'preview');
  assert.equal(scanner.getStats().scanned, 1);
  assert.equal(attempts, 2);
});

test('missing player IDs are surfaced as diagnostics instead of silently disappearing', async () => {
  const events = [];
  const scanner = createWorldFocusedScanner({
    inspectProfile: async () => ({ action: 'no-match' }),
    onEvent: event => events.push(event)
  });
  scanner.enterWorld({
    currentLocation: 'wrld_missing-id:instance',
    currentUserId: id(99),
    players: [{ displayName: 'Roster entry without an ID' }]
  });
  const result = await scanner.playerJoined({ displayName: 'Join event without an ID' });
  assert.equal(result.reason, 'missing-or-invalid-user-id');
  assert.ok(events.some(event =>
    event.action === 'roster-player-skipped' &&
    event.displayName === 'Roster entry without an ID'
  ));
  assert.ok(events.some(event =>
    event.action === 'player-join-skipped' &&
    event.displayName === 'Join event without an ID'
  ));
  assert.equal(scanner.getStats().present, 0);
});
test('same-room VRCX roster snapshots remove occupants no longer present', async () => {
  const events = [];
  const first = id(20), second = id(21);
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async () => ({ action: 'no-match' }),
    onEvent: event => events.push(event)
  });
  scanner.enterWorld({
    currentLocation: 'wrld_snapshot:instance',
    currentUserId: id(99),
    players: [{ userId: first }, { userId: second }]
  });
  await scanner.scanInitialRoster();
  assert.equal(scanner.getStats().present, 2);

  await scanner.syncRoster([{ userId: first }]);
  assert.equal(scanner.getStats().present, 1);
  assert.equal(scanner.getStats().scanned, 2);
  assert.ok(events.some(event =>
    event.action === 'roster-player-removed' &&
    event.userId === second &&
    event.reason === 'authoritative-vrcx-roster-snapshot'
  ));
});


test('formal whitelist players are excluded from room roster and join scanning', async () => {
  const first = id(70);
  const trusted = id(71);
  const calls = [];
  const events = [];
  const scanner = createWorldFocusedScanner({
    inspectProfile: async profile => { calls.push(profile.id); return { action: 'no-match' }; },
    getProfile: id => ({ id, bio: '' }),
    getWhitelist: () => [trusted],
    onEvent: event => events.push(event)
  });

  scanner.enterWorld({
    currentLocation: 'wrld_whitelist:instance',
    currentUserId: id(99),
    players: [{ userId: first }, { userId: trusted }]
  });
  assert.equal(scanner.getStats().present, 1);
  await scanner.scanInitialRoster();
  assert.deepEqual(calls, [first]);

  const joined = await scanner.playerJoined({ userId: trusted, displayName: 'Trusted' });
  assert.equal(joined.action, 'whitelisted');
  assert.equal(scanner.getStats().present, 1);
  assert.deepEqual(calls, [first]);
  assert.ok(events.some(event => event.action === 'whitelisted-skipped' && event.userId === trusted));
});


test('same-room roster reconciliation immediately scans each newly discovered member only', async () => {
  const calls = [];
  const first = id(31), newcomerA = id(32), newcomerB = id(33);
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => { calls.push(profile.id); return { action: 'no-match' }; }
  });
  scanner.enterWorld({
    currentLocation: 'wrld_live_roster:instance',
    currentUserId: id(99),
    players: [{ userId: first }]
  });
  await scanner.scanInitialRoster();
  const result = await scanner.syncRoster([
    { userId: first },
    { userId: newcomerA },
    { userId: newcomerB }
  ]);
  assert.equal(result.added, 2);
  assert.deepEqual(calls, [first, newcomerA, newcomerB]);
  assert.equal(scanner.getStats().scanned, 3);
});


test('passes a live session guard to async profile inspection', async () => {
  let isCurrent;
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async (_profile, _selfId, context) => {
      isCurrent = context.isCurrent;
      scanner.enterWorld({ currentLocation: 'wrld_next:instance', currentUserId: id(99) });
      return { action: 'no-match' };
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_before:instance', currentUserId: id(99) });
  const result = await scanner.playerJoined({ userId: id(88), timestamp: 8800 });
  assert.equal(typeof isCurrent, 'function');
  assert.equal(isCurrent(), false);
  assert.equal(result.action, 'stale-session');
  assert.equal(scanner.getStats().scanned, 0);
});


test('a player re-entering the same room gets a new scan generation', async () => {
  const target = id(89);
  const resolvers = [];
  const guards = [];
  const calls = [];
  const scanner = createWorldFocusedScanner({
    getProfile: userId => ({ id: userId, bio: '' }),
    inspectProfile: async profile => {
      calls.push(profile.id);
      return new Promise(resolve => resolvers.push(resolve));
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_reentry:instance', currentUserId: id(99) });

  const first = scanner.playerJoined({ userId: target, timestamp: 1000 });
  await Promise.resolve();
  await scanner.playerLeft(target, 1100);
  const second = scanner.playerJoined({ userId: target, timestamp: 1200 });
  await Promise.resolve();

  assert.deepEqual(calls, [target, target]);
  resolvers[0]({ action: 'no-match' });
  resolvers[1]({ action: 'no-match' });
  await Promise.all([first, second]);
  assert.equal(scanner.getStats().scanned, 1);
  assert.equal(scanner.getStats().present, 1);
});


test('a stale failed scan cannot overwrite the retry for a re-entered player', async () => {
  const target = id(90);
  let profile = { id: target, bio: '' };
  let rejectOldScan;
  let calls = 0;
  const scanner = createWorldFocusedScanner({
    getProfile: () => profile,
    inspectProfile: async () => {
      calls++;
      if (calls === 1) {
        return new Promise((_resolve, reject) => { rejectOldScan = reject; });
      }
      return { action: 'no-match' };
    }
  });
  scanner.enterWorld({ currentLocation: 'wrld_retry_reentry:instance', currentUserId: id(99) });

  const oldScan = scanner.playerJoined({ userId: target, timestamp: 1000 });
  await Promise.resolve();
  await scanner.playerLeft(target, 1100);
  profile = null;
  const newJoin = await scanner.playerJoined({ userId: target, timestamp: 1200 });
  assert.equal(newJoin.action, 'awaiting-profile');

  rejectOldScan(new Error('old scan failed after re-entry'));
  await oldScan;
  profile = { id: target, bio: '' };
  const retried = await scanner.profileAvailable(target);
  assert.equal(retried.action, 'no-match');
  assert.equal(calls, 2);
  assert.equal(scanner.getStats().scanned, 1);
});
