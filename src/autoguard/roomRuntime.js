// @ts-nocheck
import { createWorldFocusedScanner } from './worldFocusedScanner.js';

/**
 * Executes AutoGuard work from already-committed VRCX coordinator events.
 *
 * Public profiles are not fetched here. VRCX owns profile requests, caching,
 * retries and normalization; onProfileAvailable resumes a pending scan after
 * VRCX applies that profile to cachedProfiles.
 */
export function createRoomScannerRuntime({
    inspectProfile,
    getProfile = () => null,
    getWhitelist = () => [],
    getCurrentUserId = () => '',
    onEvent = () => {},
    onStats = () => {},
    initialize = async () => {}
} = {}) {
    if (typeof inspectProfile !== 'function') throw new TypeError('inspectProfile is required');

    let activeLocation = '';
    let lastEventAt = '';
    let disposed = false;
    let pendingLocation = '';
    let roomReady = Promise.resolve(true);

    const scanner = createWorldFocusedScanner({
        inspectProfile,
        getProfile,
        getWhitelist,
        onEvent: event => {
            lastEventAt = event.at || new Date().toISOString();
            onEvent(event);
            publish();
        }
    });

    function publish() {
        onStats({
            ...scanner.getStats(),
            location: activeLocation,
            lastEventAt,
            initialized: !disposed
        });
    }

    async function onRoomChanged(location, players = []) {
        if (disposed) return { action: 'disposed' };
        const targetLocation = String(location || '');
        const roster = Array.isArray(players) ? players : [];

        if (!targetLocation) {
            activeLocation = '';
            pendingLocation = '';
            roomReady = Promise.resolve(true);
            scanner.exitWorld();
            emit({ action: 'room-cleared', reason: 'vrcx-room-reset' });
            publish();
            return { action: 'room-cleared' };
        }

        const sameRoom = targetLocation === activeLocation &&
            (pendingLocation === targetLocation || scanner.getStats().location === targetLocation);
        if (sameRoom) {
            if (pendingLocation === targetLocation) await roomReady;
            if (disposed || activeLocation !== targetLocation || scanner.getStats().location !== targetLocation) {
                return { action: 'stale-room-transition' };
            }
            const result = await scanner.syncRoster(roster);
            publish();
            return result;
        }

        activeLocation = targetLocation;
        pendingLocation = targetLocation;
        const transitionLocation = targetLocation;
        roomReady = (async () => {
            await initialize();
            if (disposed || activeLocation !== transitionLocation) return false;
            scanner.enterWorld({
                currentLocation: transitionLocation,
                players: roster,
                currentUserId: getCurrentUserId()
            });
            if (pendingLocation === transitionLocation) pendingLocation = '';
            publish();
            return true;
        })();

        const ready = await roomReady;
        if (!ready) return { action: 'stale-room-transition' };

        const result = await scanner.scanInitialRoster();
        publish();
        return result;
    }

    function emit(event) {
        lastEventAt = new Date().toISOString();
        onEvent({ at: lastEventAt, ...event });
    }

    async function onPlayerJoined(player = {}) {
        if (disposed) return { action: 'disposed' };
        await roomReady;

        const eventLocation = String(player.location || '');
        if (!activeLocation) {
            emit({ action: 'player-join-ignored', userId: String(player.userId || ''), reason: 'no-active-vrcx-room' });
            return { action: 'ignored', reason: 'no-active-vrcx-room' };
        }
        if (eventLocation && eventLocation !== activeLocation) {
            emit({
                action: 'player-join-ignored',
                userId: String(player.userId || ''),
                reason: 'stale-room-event',
                eventLocation,
                activeLocation
            });
            return { action: 'ignored', reason: 'stale-room-event' };
        }

        const result = await scanner.playerJoined({
            ...player,
            location: activeLocation
        });
        publish();
        return result;
    }

    async function onPlayerLeft(userId, timestamp = Date.now()) {
        if (disposed) return { action: 'disposed' };
        if (!activeLocation) return { action: 'ignored', reason: 'no-active-vrcx-room' };
        const result = await scanner.playerLeft(userId, timestamp);
        publish();
        return result;
    }

    async function onProfileAvailable(profile) {
        if (disposed || !profile?.id || !scanner.isInCurrentWorld(profile.id)) {
            return { action: 'ignored' };
        }
        const result = await scanner.profileAvailable(profile.id);
        publish();
        return result;
    }

    function dispose() {
        disposed = true;
        activeLocation = '';
        pendingLocation = '';
        scanner.exitWorld();
        publish();
    }

    return {
        onRoomChanged,
        onPlayerJoined,
        onPlayerLeft,
        onProfileAvailable,
        getStats: () => ({ ...scanner.getStats(), location: activeLocation, lastEventAt, initialized: !disposed }),
        dispose
    };
}
