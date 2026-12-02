// Preserve every join whose identity has not yet been resolved by VRCX.
// VRCX uses the empty string as the canonical Map key for unresolved IDs;
// a later unresolved join can overwrite the previous row.
const pendingIdentities = [];
const PENDING_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_IDENTITIES = 200;
function prunePending(now = Date.now()) {
    while (pendingIdentities.length && now - pendingIdentities[0].recordedAt > PENDING_TTL_MS) pendingIdentities.shift();
    if (pendingIdentities.length > MAX_PENDING_IDENTITIES) pendingIdentities.splice(0, pendingIdentities.length - MAX_PENDING_IDENTITIES);
}
/** @param {any} options */
export function rememberPendingVrcxPlayerIdentity(options = {}) {
    const displayName = String(options.displayName || '').trim();
    const location = String(options.location || '').trim();
    const joinTime = Number(options.joinTime);
    if (!displayName || !location) return false;
    const now = Date.now();
    prunePending(now);
    pendingIdentities.push({ displayName, location, joinTime: Number.isFinite(joinTime) ? joinTime : now, lastAvatar: String(options.lastAvatar || ''), recordedAt: now });
    prunePending(now);
    return true;
}
/** @param {any} options */
export function resolvePendingVrcxPlayerIdentity(options = {}) {
    const { playerList, friendList, userId, displayName, location, isFriend = false } = options;
    const id = String(userId || '').trim(), name = String(displayName || '').trim(), room = String(location || '').trim();
    if (!id || !name || !room || !(playerList instanceof Map)) return null;
    const existing = playerList.get(id);
    if (existing) {
        // If VRCX already re-keyed this exact join through another native path,
        // retire only its matching queued record so it cannot contaminate a later same-name join.
        prunePending();
        const existingJoinTime = Number(existing.joinTime);
        const existingDisplayName = String(existing.displayName || name).trim();
        const exactPending = pendingIdentities.filter(item =>
            item.location === room &&
            item.displayName === existingDisplayName &&
            Number.isFinite(existingJoinTime) &&
            item.joinTime === existingJoinTime
        );
        if (exactPending.length === 1) {
            pendingIdentities.splice(pendingIdentities.indexOf(exactPending[0]), 1);
        }
        return existing;
    }
    prunePending();
    const matches = pendingIdentities.filter((item) => item.location === room && item.displayName === name);
    let resolved;
    if (matches.length === 1) {
        const pending = matches[0];
        pendingIdentities.splice(pendingIdentities.indexOf(pending), 1);
        resolved = { displayName: pending.displayName, userId: id, joinTime: pending.joinTime, lastAvatar: pending.lastAvatar };
    } else if (matches.length > 1) {
        return null;
    } else {
        const legacyMatches = [...playerList.entries()].filter(([, player]) => !String(player?.userId || '').trim() && String(player?.displayName || '').trim() === name);
        if (legacyMatches.length !== 1) return null;
        const [pendingKey, pendingPlayer] = legacyMatches[0];
        if (pendingKey !== '') playerList.delete(pendingKey);
        if (friendList instanceof Map && friendList.get(pendingKey)?.displayName === name) friendList.delete(pendingKey);
        resolved = { ...pendingPlayer, userId: id, displayName: name };
    }
    if (playerList.get('')?.displayName === name) playerList.delete('');
    if (friendList instanceof Map && friendList.get('')?.displayName === name) friendList.delete('');
    playerList.set(id, resolved);
    if (isFriend && friendList instanceof Map) friendList.set(id, resolved);
    return resolved;
}
export function getPendingVrcxPlayerIdentityCount() {
    prunePending();
    return pendingIdentities.length;
}

/**
 * Remove one unresolved join only when its room, display name, and join timestamp
 * identify exactly one queued record. Ambiguous names are deliberately retained.
 * @param {any} options
 */
export function forgetPendingVrcxPlayerIdentity(options = {}) {
    const displayName = String(options.displayName || '').trim();
    const location = String(options.location || '').trim();
    const joinTime = Number(options.joinTime);
    if (!displayName || !location || !Number.isFinite(joinTime)) return false;
    prunePending();
    const matches = pendingIdentities.filter(item =>
        item.location === location &&
        item.displayName === displayName &&
        item.joinTime === joinTime
    );
    if (matches.length !== 1) return false;
    pendingIdentities.splice(pendingIdentities.indexOf(matches[0]), 1);
    return true;
}

/** Clear all unresolved joins when VRCX commits a room reset. */
export function clearPendingVrcxPlayerIdentities() {
    const cleared = pendingIdentities.length;
    pendingIdentities.length = 0;
    return cleared;
}
