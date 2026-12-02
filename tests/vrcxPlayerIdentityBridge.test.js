import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPendingVrcxPlayerIdentities, forgetPendingVrcxPlayerIdentity, getPendingVrcxPlayerIdentityCount, rememberPendingVrcxPlayerIdentity, resolvePendingVrcxPlayerIdentity } from '../src/autoguard/vrcxPlayerIdentityBridge.js';

test('recovers an exact unresolved VRCX player after applyUser resolves its ID', () => {
    const room = 'wrld_test:123', playerList = new Map([['', { userId: '', displayName: 'Newcomer', joinTime: 1234 }]]), friendList = new Map();
    rememberPendingVrcxPlayerIdentity({ displayName: 'Newcomer', location: room, joinTime: 1234 });
    const resolved = resolvePendingVrcxPlayerIdentity({ playerList, friendList, location: room, userId: 'usr_11111111-1111-1111-1111-111111111111', displayName: 'Newcomer' });
    assert.equal(playerList.has(''), false); assert.equal(playerList.get(resolved.userId), resolved); assert.equal(resolved.joinTime, 1234);
});
test('retains multiple unresolved joins even when VRCX empty-key row is overwritten', () => {
    const room = 'wrld_test:multi', playerList = new Map();
    rememberPendingVrcxPlayerIdentity({ displayName: 'First', location: room, joinTime: 100 }); playerList.set('', { userId: '', displayName: 'First', joinTime: 100 });
    rememberPendingVrcxPlayerIdentity({ displayName: 'Second', location: room, joinTime: 200 }); playerList.set('', { userId: '', displayName: 'Second', joinTime: 200 });
    const first = resolvePendingVrcxPlayerIdentity({ playerList, location: room, userId: 'usr_11111111-1111-1111-1111-111111111111', displayName: 'First' });
    const second = resolvePendingVrcxPlayerIdentity({ playerList, location: room, userId: 'usr_22222222-2222-2222-2222-222222222222', displayName: 'Second' });
    assert.equal(first.joinTime, 100); assert.equal(second.joinTime, 200); assert.equal(playerList.get(first.userId), first); assert.equal(playerList.get(second.userId), second);
});
test('does not guess when multiple unresolved joins share the same display name', () => {
    const room = 'wrld_test:ambiguous', playerList = new Map();
    rememberPendingVrcxPlayerIdentity({ displayName: 'SameName', location: room, joinTime: 100 }); rememberPendingVrcxPlayerIdentity({ displayName: 'SameName', location: room, joinTime: 200 });
    assert.equal(resolvePendingVrcxPlayerIdentity({ playerList, location: room, userId: 'usr_33333333-3333-3333-3333-333333333333', displayName: 'SameName' }), null);
    assert.equal(playerList.size, 0);
});
test('does not match another room, a different name, or an invalid identity', () => {
    const room = 'wrld_test:scope', playerList = new Map();
    rememberPendingVrcxPlayerIdentity({ displayName: 'Newcomer', location: room, joinTime: 100 });
    assert.equal(resolvePendingVrcxPlayerIdentity({ playerList, location: 'wrld_test:other', userId: 'usr_44444444-4444-4444-4444-444444444444', displayName: 'Newcomer' }), null);
    assert.equal(resolvePendingVrcxPlayerIdentity({ playerList, location: room, userId: 'usr_55555555-5555-5555-5555-555555555555', displayName: 'WrongName' }), null);
    assert.equal(resolvePendingVrcxPlayerIdentity({ playerList, location: room, userId: '', displayName: 'Newcomer' }), null);
    assert.equal(playerList.size, 0);
});

test('preserves friend roster membership after resolving a pending friend', () => {
    const room = 'wrld_test:friend', playerList = new Map([['', { userId: '', displayName: 'Friend', joinTime: 99 }]]), friendList = new Map([['', { userId: '', displayName: 'Friend', joinTime: 99 }]]);
    rememberPendingVrcxPlayerIdentity({ displayName: 'Friend', location: room, joinTime: 99 });
    const resolved = resolvePendingVrcxPlayerIdentity({ playerList, friendList, location: room, userId: 'usr_66666666-6666-6666-6666-666666666666', displayName: 'Friend', isFriend: true });
    assert.equal(friendList.get(resolved.userId), resolved); assert.equal(friendList.has(''), false);
});
test('exposes the number of retained unresolved joins', () => {
    const before = getPendingVrcxPlayerIdentityCount();
    rememberPendingVrcxPlayerIdentity({ displayName: 'Queued', location: 'wrld_test:queue', joinTime: 1 });
    assert.equal(getPendingVrcxPlayerIdentityCount(), before + 1);
});


test('removes only the exact unresolved player record when VRCX reports that player leaving', () => {
    const room = 'wrld_test:leave-cleanup';
    const before = getPendingVrcxPlayerIdentityCount();
    rememberPendingVrcxPlayerIdentity({ displayName: 'Twin', location: room, joinTime: 100 });
    rememberPendingVrcxPlayerIdentity({ displayName: 'Twin', location: room, joinTime: 200 });
    assert.equal(forgetPendingVrcxPlayerIdentity({ displayName: 'Twin', location: room, joinTime: 100 }), true);
    assert.equal(forgetPendingVrcxPlayerIdentity({ displayName: 'Twin', location: room }), false);
    assert.equal(getPendingVrcxPlayerIdentityCount(), before + 1);
    assert.equal(forgetPendingVrcxPlayerIdentity({ displayName: 'Twin', location: room, joinTime: 200 }), true);
    assert.equal(getPendingVrcxPlayerIdentityCount(), before);
});

test('does not remove ambiguous unresolved records with identical join timestamps', () => {
    const room = 'wrld_test:leave-ambiguous';
    const before = getPendingVrcxPlayerIdentityCount();
    rememberPendingVrcxPlayerIdentity({ displayName: 'Same', location: room, joinTime: 300 });
    rememberPendingVrcxPlayerIdentity({ displayName: 'Same', location: room, joinTime: 300 });
    assert.equal(forgetPendingVrcxPlayerIdentity({ displayName: 'Same', location: room, joinTime: 300 }), false);
    assert.equal(getPendingVrcxPlayerIdentityCount(), before + 2);
});


test('clears unresolved join identities when VRCX resets the room', () => {
    rememberPendingVrcxPlayerIdentity({ displayName: 'OldRoomPlayer', location: 'wrld_old:instance', joinTime: 500 });
    rememberPendingVrcxPlayerIdentity({ displayName: 'AnotherOldPlayer', location: 'wrld_old:instance', joinTime: 600 });
    const cleared = clearPendingVrcxPlayerIdentities();
    assert.ok(cleared >= 2);
    assert.equal(getPendingVrcxPlayerIdentityCount(), 0);
});


test('retires a queued identity when VRCX has already committed the same join with its ID', () => {
    const room = 'wrld_test:already-resolved';
    const playerId = 'usr_77777777-7777-7777-7777-777777777777';
    const player = { userId: playerId, displayName: 'AlreadyResolved', joinTime: 700 };
    const playerList = new Map([[playerId, player]]);
    const before = getPendingVrcxPlayerIdentityCount();
    rememberPendingVrcxPlayerIdentity({ displayName: 'AlreadyResolved', location: room, joinTime: 700 });
    const result = resolvePendingVrcxPlayerIdentity({
        playerList,
        location: room,
        userId: playerId,
        displayName: 'AlreadyResolved'
    });
    assert.equal(result, player);
    assert.equal(getPendingVrcxPlayerIdentityCount(), before);
});


test('cleans an already-resolved join using VRCX roster name even if the profile name changed', () => {
    const room = 'wrld_test:renamed';
    const playerId = 'usr_88888888-8888-8888-8888-888888888888';
    const player = { userId: playerId, displayName: 'OldName', joinTime: 800 };
    const playerList = new Map([[playerId, player]]);
    const before = getPendingVrcxPlayerIdentityCount();
    rememberPendingVrcxPlayerIdentity({ displayName: 'OldName', location: room, joinTime: 800 });
    const result = resolvePendingVrcxPlayerIdentity({
        playerList,
        location: room,
        userId: playerId,
        displayName: 'NewName'
    });
    assert.equal(result, player);
    assert.equal(getPendingVrcxPlayerIdentityCount(), before);
});
