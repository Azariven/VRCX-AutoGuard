// @ts-nocheck
/**
 * Subscribes AutoGuard to VRCX's live room state.
 *
 * The VRCX adapter supplies a reactive subscription and a snapshot reader.
 * A changed room or roster is forwarded to the same scanner entry point used
 * by game-log events. Snapshot de-duplication prevents unrelated store updates
 * from resetting or repeatedly rescanning the active room.
 */
export function createVrcxRoomStateBridge({
    subscribe,
    readSnapshot,
    onRoomChanged,
    onError = () => {}
} = {}) {
    if (typeof subscribe !== 'function') throw new TypeError('subscribe is required');
    if (typeof readSnapshot !== 'function') throw new TypeError('readSnapshot is required');
    if (typeof onRoomChanged !== 'function') throw new TypeError('onRoomChanged is required');

    let disposed = false;
    let lastKey = null;

    async function sync() {
        if (disposed) return { action: 'disposed' };

        const snapshot = readSnapshot() || {};
        const location = String(snapshot.location || '');
        const players = Array.isArray(snapshot.players) ? snapshot.players : [];
        const playerKey = players.map(player => [
            String(player?.userId || player?.id || ''),
            String(player?.displayName || '')
        ]);
        const key = JSON.stringify([location, playerKey]);

        if (key === lastKey) return { action: 'unchanged' };
        lastKey = key;

        try {
            return await onRoomChanged(location, players);
        } catch (error) {
            onError(error, { location, playerCount: players.length });
            return { action: 'error', error };
        }
    }

    const stop = subscribe(() => {
        void sync();
    }, { immediate: true, flush: 'post' });

    return {
        sync,
        dispose() {
            if (disposed) return;
            disposed = true;
            if (typeof stop === 'function') stop();
        }
    };
}
