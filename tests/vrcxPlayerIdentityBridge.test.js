import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePendingVrcxPlayerIdentity } from '../src/autoguard/vrcxPlayerIdentityBridge.js';

test('rekeys one exact unresolved VRCX room row after applyUser resolves its ID', () => {
    const playerList = new Map([['', { userId: '', displayName: 'Newcomer', joinTime: 1234 }]]);
    const friendList = new Map();
    const resolved = resolvePendingVrcxPlayerIdentity({
        playerList, friendList,
        userId: 'usr_11111111-1111-1111-1111-111111111111',
        displayName: 'Newcomer'
    });
    assert.equal(playerList.has(''), false);
    assert.equal(playerList.get(resolved.userId), resolved);
    assert.equal(resolved.joinTime, 1234);
});

test('does not guess when multiple unresolved rows share the same display name', () => {
    const playerList = new Map([
        ['pending-a', { userId: '', displayName: 'SameName' }],
        ['pending-b', { userId: '', displayName: 'SameName' }]
    ]);
    const result = resolvePendingVrcxPlayerIdentity({
        playerList, friendList: new Map(),
        userId: 'usr_22222222-2222-2222-2222-222222222222',
        displayName: 'SameName'
    });
    assert.equal(result, null);
    assert.equal(playerList.size, 2);
});

test('does not match a different display name or an invalid identity', () => {
    const playerList = new Map([['', { userId: '', displayName: 'OtherName' }]]);
    assert.equal(resolvePendingVrcxPlayerIdentity({
        playerList, userId: 'usr_33333333-3333-3333-3333-333333333333',
        displayName: 'Newcomer'
    }), null);
    assert.equal(resolvePendingVrcxPlayerIdentity({
        playerList, userId: '', displayName: 'OtherName'
    }), null);
});

test('preserves friend roster membership when resolving a pending friend', () => {
    const playerList = new Map([['', { userId: '', displayName: 'Friend', joinTime: 99 }]]);
    const friendList = new Map([['', { userId: '', displayName: 'Friend', joinTime: 99 }]]);
    const resolved = resolvePendingVrcxPlayerIdentity({
        playerList, friendList,
        userId: 'usr_44444444-4444-4444-4444-444444444444',
        displayName: 'Friend',
        isFriend: true
    });
    assert.equal(friendList.get(resolved.userId), resolved);
    assert.equal(friendList.has(''), false);
});
