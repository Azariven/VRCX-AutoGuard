// Resolve a VRCX room row that was committed before its User ID was known.
// Matching is deliberately exact and only proceeds when there is one candidate.
/** @param {any} options */
export function resolvePendingVrcxPlayerIdentity(options = {}) {
    const { playerList, friendList, userId, displayName, isFriend = false } = options;
    const id = String(userId || '').trim();
    const name = String(displayName || '').trim();
    if (!id || !name || !(playerList instanceof Map)) return null;

    const existing = playerList.get(id);
    if (existing) return existing;

    const matches = [...playerList.entries()].filter(([, player]) =>
        !String(player?.userId || '').trim() &&
        String(player?.displayName || '').trim() === name
    );
    if (matches.length !== 1) return null;

    const [pendingKey, pendingPlayer] = matches[0];
    playerList.delete(pendingKey);
    if (friendList instanceof Map) friendList.delete(pendingKey);

    const resolved = { ...pendingPlayer, userId: id, displayName: name };
    playerList.set(id, resolved);
    if (isFriend && friendList instanceof Map) friendList.set(id, resolved);
    return resolved;
}
