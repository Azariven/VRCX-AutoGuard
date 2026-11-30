// @ts-nocheck
import { createWorldFocusedScanner } from './worldFocusedScanner.js';

/**
 * Bridges VRCX room/player/profile events to the world-focused scanner.
 * All external VRCX APIs and stores are injected, keeping this module testable.
 */
export function createRoomScannerRuntime({
    inspectProfile,
    getProfile = () => null,
    getWhitelist = () => [],
    getCurrentUserId = () => '',
    getCurrentLocation = () => '',
    getPlayers = () => [],
    fetchProfile = async () => {},
    onEvent = () => {},
    onStats = () => {},
    initialize = async () => {}
} = {}) {
    if (typeof inspectProfile !== 'function') throw new TypeError('inspectProfile is required');

    let activeLocation = '';
    let lastEventAt = '';
    let disposed = false;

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

    async function requestMissingProfiles(players) {
        const ids = [...new Set(players
            .map(player => String(player?.userId || player?.id || ''))
            .filter(Boolean))];
        await Promise.all(ids.map(async userId => {
            if (getProfile(userId)) return;
            try {
                await fetchProfile(userId);
            } catch (error) {
                const event = {
                    action: 'profile-fetch-error',
                    userId,
                    message: String(error?.message || error)
                };
                lastEventAt = new Date().toISOString();
                onEvent(event);
                publish();
            }
        }));
    }

    async function onRoomChanged(location = getCurrentLocation(), players = getPlayers()) {
        if (disposed) return { action: 'disposed' };
        await initialize();
        activeLocation = String(location || '');
        const roster = Array.isArray(players) ? players : [];
        scanner.enterWorld({
            currentLocation: activeLocation,
            players: roster,
            currentUserId: getCurrentUserId()
        });
        publish();

        const result = await scanner.scanInitialRoster();
        await requestMissingProfiles(roster);
        publish();
        return result;
    }

    async function onPlayerJoined(player = {}) {
        if (disposed) return { action: 'disposed' };
        await initialize();
        // The latest VRCX location transition is authoritative. Player-join
        // records can still contain a cached location from the previous room.
        const eventLocation = String(activeLocation || getCurrentLocation() || player.location || '');
        if (eventLocation && eventLocation !== activeLocation) {
            // Only use the store roster when initializing the runtime for the first time.
            await onRoomChanged(eventLocation, activeLocation ? [] : getPlayers());
        }
        const result = await scanner.playerJoined({
            ...player,
            location: activeLocation
        });
        if (result?.action === 'awaiting-profile') {
            try {
                await fetchProfile(String(player.userId || player.id || ''));
            } catch (error) {
                const event = {
                    action: 'profile-fetch-error',
                    userId: String(player.userId || player.id || ''),
                    message: String(error?.message || error)
                };
                lastEventAt = new Date().toISOString();
                onEvent(event);
            }
        }
        publish();
        return result;
    }

    async function onPlayerLeft(userId, timestamp = Date.now()) {
        if (disposed) return { action: 'disposed' };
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

    async function syncCurrentRoster() {
        return onRoomChanged(getCurrentLocation() || activeLocation, getPlayers());
    }

    function dispose() {
        disposed = true;
        scanner.exitWorld();
        publish();
    }

    return {
        onRoomChanged,
        onPlayerJoined,
        onPlayerLeft,
        onProfileAvailable,
        syncCurrentRoster,
        getStats: () => ({ ...scanner.getStats(), location: activeLocation, lastEventAt, initialized: !disposed }),
        dispose
    };
}
