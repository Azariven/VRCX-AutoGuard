// @ts-nocheck
import { watch } from 'vue';
import { playerModerationRequest, userRequest } from '../api';
import { isRealInstance } from '../shared/utils';
import { useAdvancedSettingsStore } from '../stores/settings/advanced';
import { useGameStore } from '../stores/game';
import { useLocationStore } from '../stores/location';
import { useUserStore } from '../stores/user';
import { createProfileThreatGuard } from './profileThreatGuard.js';
import { createRoomScannerRuntime } from './roomRuntime.js';
import { createVrcxRoomStateBridge } from './vrcxStoreBridge.js';
import {
    getAutoGuardWhitelist,
    getEnabledAutoGuardDomains,
    initAutoGuardStore,
    recordAutoGuardEvent,
    recordAutoGuardScan,
    setAutoGuardRoomStats,
    useAutoGuardDashboardState
} from './dashboardStore.js';

let roomRuntime;
let profileThreatGuard;
let storeBridge;
const profileRequests = new Map();

function resolveActiveRoomLocation() {
    const locationStore = useLocationStore();
    const userStore = useUserStore();
    const gameStore = useGameStore();
    const advancedSettingsStore = useAdvancedSettingsStore();

    const gameLogLocation = String(locationStore.lastLocation?.location || '');
    const presenceLocation = String(userStore.currentUser?.$locationTag || '');
    const travelingToLocation = String(userStore.currentUser?.$travelingToLocation || '');

    // Prefer VRCX's live Game Log location while its game-log integration is
    // active. Otherwise use the current user's VRChat presence location.
    if (gameStore.isGameRunning && !advancedSettingsStore.gameLogDisabled &&
        isRealInstance(gameLogLocation)) {
        return gameLogLocation;
    }
    if (isRealInstance(presenceLocation)) return presenceLocation;
    if (isRealInstance(travelingToLocation)) return travelingToLocation;
    return '';
}

function currentPlayers(location = resolveActiveRoomLocation()) {
    const locationStore = useLocationStore();
    const gameStore = useGameStore();
    const advancedSettingsStore = useAdvancedSettingsStore();
    const playerList = locationStore.lastLocation?.playerList;
    // Game Log is the source of VRCX's local player roster. When it is disabled
    // (or VRChat is not running), use presence for room identity and rely on
    // the raw join/leave callbacks rather than replaying a stale cached roster.
    if (!gameStore.isGameRunning || advancedSettingsStore.gameLogDisabled) return [];
    // Never carry a previous room's cached roster into a new presence location.
    if (String(locationStore.lastLocation?.location || '') !== String(location || '')) return [];
    if (!playerList || typeof playerList.values !== 'function') return [];
    // Keep entries without IDs so the scanner can report them in diagnostics.
    return [...playerList.values()].filter(player => player && typeof player === 'object');
}

function readCurrentRoomSnapshot() {
    const location = resolveActiveRoomLocation();
    return { location, players: currentPlayers(location) };
}

function requestPublicProfile(userId) {
    if (profileRequests.has(userId)) return profileRequests.get(userId);
    const request = userRequest.getPublicProfile({ userId }).finally(() => {
        profileRequests.delete(userId);
    });
    profileRequests.set(userId, request);
    return request;
}

async function confirmPublicProfile(userId) {
    // Deliberately bypass the initial-load dedupe: this is the independent
    // second request required to confirm a suspicious Bio/Bio Link match.
    const result = await userRequest.getPublicProfile({ userId });
    return result?.ref || useUserStore().cachedProfiles.get(userId) || null;
}

function ensureRoomRuntime() {
    if (roomRuntime) return roomRuntime;

    profileThreatGuard = createProfileThreatGuard({
        sendBlock: userId => playerModerationRequest.sendPlayerModeration({
            moderated: userId,
            type: 'block'
        }),
        confirmProfile: confirmPublicProfile,
        onLog: entry => recordAutoGuardEvent(entry),
        onScan: entry => recordAutoGuardScan(entry),
        isEnabled: () => useAutoGuardDashboardState().enabled,
        isPreviewOnly: () => useAutoGuardDashboardState().previewOnly,
        getEnabledDomains: getEnabledAutoGuardDomains,
        ensureReady: initAutoGuardStore,
        isWhitelisted: userId => getAutoGuardWhitelist().includes(userId)
    });

    roomRuntime = createRoomScannerRuntime({
        inspectProfile: (profile, currentUserId, context) =>
            profileThreatGuard.inspect(profile, currentUserId, {
                ...context,
                source: 'instance-join'
            }),
        getProfile: userId => useUserStore().cachedProfiles.get(userId) || null,
        getWhitelist: getAutoGuardWhitelist,
        getCurrentUserId: () => useUserStore().currentUser.id,
        getCurrentLocation: resolveActiveRoomLocation,
        getPlayers: () => currentPlayers(),
        fetchProfile: requestPublicProfile,
        initialize: initAutoGuardStore,
        onEvent: event => recordAutoGuardEvent({ source: 'world-scanner', ...event }),
        onStats: setAutoGuardRoomStats
    });

    return roomRuntime;
}

/**
 * Installs a persistent Vue watcher over VRCX's actual room and player stores.
 * This is the primary synchronization path; Game Log callbacks remain a
 * secondary low-latency path for clients with Game Log disabled or delayed.
 */
export function installAutoGuardVrcxStoreBridge() {
    if (storeBridge) return { action: 'already-installed' };

    storeBridge = createVrcxRoomStateBridge({
        subscribe: (callback, options) => watch(
            () => {
                const snapshot = readCurrentRoomSnapshot();
                return JSON.stringify([
                    snapshot.location,
                    snapshot.players.map(player => [
                        String(player?.userId || player?.id || ''),
                        String(player?.displayName || '')
                    ])
                ]);
            },
            callback,
            options
        ),
        readSnapshot: readCurrentRoomSnapshot,
        onRoomChanged: (location, players) => onAutoGuardRoomChanged(location, players),
        onError: (error, context) => {
            recordAutoGuardEvent({
                source: 'vrcx-store-bridge',
                action: 'room-sync-error',
                message: String(error?.message || error),
                ...context
            });
        }
    });

    recordAutoGuardEvent({
        source: 'vrcx-store-bridge',
        action: 'store-bridge-installed',
        location: resolveActiveRoomLocation()
    });
    return { action: 'installed' };
}

/** Called immediately after VRCX changes its active location. */
export function onAutoGuardRoomChanged(location, players = currentPlayers(location)) {
    return ensureRoomRuntime().onRoomChanged(location, players);
}

/**
 * Called for every player-joined game-log event, even when Game Log UI is disabled.
 * @param {any} player
 */
export function onAutoGuardPlayerJoined(player = {}) {
    const { userId, displayName = '', location = '', timestamp } = player;
    return ensureRoomRuntime().onPlayerJoined({ userId, displayName, location, timestamp });
}

/** Called for every player-left game-log event. */
export function onAutoGuardPlayerLeft(userId, timestamp) {
    return ensureRoomRuntime().onPlayerLeft(userId, timestamp);
}

/** Called when VRCX finishes applying a public profile to its profile cache. */
export function onAutoGuardProfileAvailable(profile) {
    if (!roomRuntime) return Promise.resolve({ action: 'scanner-not-started' });
    return roomRuntime.onProfileAvailable(profile);
}

export function getAutoGuardRoomRuntimeStats() {
    return roomRuntime?.getStats() || {
        location: '',
        present: 0,
        scanned: 0,
        pending: 0,
        inFlight: 0,
        initialized: false
    };
}

export function disposeAutoGuardRoomRuntime() {
    storeBridge?.dispose();
    storeBridge = undefined;
    roomRuntime?.dispose();
    profileThreatGuard?.dispose();
    roomRuntime = undefined;
    profileThreatGuard = undefined;
    profileRequests.clear();
    setAutoGuardRoomStats({ initialized: false });
}
