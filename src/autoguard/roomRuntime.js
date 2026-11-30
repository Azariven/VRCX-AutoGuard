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
        const targetLocation = String(location || '');
        const roster = Array.isArray(players) ? players : [];

        // VRCX may replay or re-sync the roster without actually changing rooms.
        // Merge that roster into the existing session instead of resetting its
        // scanned set and making the dashboard jump back to zero.
        const sameRoom = Boolean(targetLocation) &&
            targetLocation === activeLocation &&
            (pendingLocation === targetLocation || scanner.getStats().location === targetLocation);
        if (sameRoom) {
            if (pendingLocation === targetLocation) await roomReady;
            if (disposed || activeLocation !== targetLocation ||
                scanner.getStats().location !== targetLocation) {
                return { action: 'stale-room-transition' };
            }
            const result = await scanner.syncRoster(roster);
            await requestMissingProfiles(roster);
            publish();
            return result;
        }

        activeLocation = targetLocation;
        pendingLocation = targetLocation;
        const transitionLocation = targetLocation;

        // Publish the new location synchronously before awaiting persistence. A
        // player-join callback can arrive while the store is still initializing.
        roomReady = (async () => {
            await initialize();
            if (disposed || transitionLocation !== activeLocation ||
                pendingLocation !== transitionLocation) return false;
            scanner.enterWorld({
                currentLocation: transitionLocation,
                players: roster,
                currentUserId: getCurrentUserId()
            });
            publish();
            return true;
        })();

        const ready = await roomReady;
        if (!ready) return { action: 'stale-room-transition' };
        if (pendingLocation === transitionLocation) pendingLocation = '';

        const result = await scanner.scanInitialRoster();
        await requestMissingProfiles(roster);
        publish();
        return result;
    }

    async function onPlayerJoined(player = {}) {
        if (disposed) return { action: 'disposed' };
        await initialize();
        await roomReady;

        const authoritativeLocation = String(activeLocation || getCurrentLocation() || player.location || '');
        if (authoritativeLocation && scanner.getStats().location !== authoritativeLocation) {
            // If no location event has initialized the scanner yet, initialize
            // from VRCX's current roster. Never replace an active room with a
            // stale location carried by an individual player event.
            const initialRoster = activeLocation ? [] : getPlayers();
            await onRoomChanged(authoritativeLocation, initialRoster);
        }
        await roomReady;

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
