// @ts-nocheck
import { playerModerationRequest, userRequest } from '../api';
import { useLocationStore } from '../stores/location';
import { useUserStore } from '../stores/user';
import { createProfileThreatGuard } from './profileThreatGuard.js';
import { createRoomScannerRuntime } from './roomRuntime.js';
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
const profileRequests = new Map();

function currentPlayers() {
    const playerList = useLocationStore().lastLocation?.playerList;
    if (!playerList || typeof playerList.values !== 'function') return [];
    return [...playerList.values()].filter(player => player?.userId);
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
        getCurrentLocation: () => useLocationStore().lastLocation?.location || '',
        getPlayers: currentPlayers,
        fetchProfile: requestPublicProfile,
        initialize: initAutoGuardStore,
        onEvent: event => recordAutoGuardEvent({ source: 'world-scanner', ...event }),
        onStats: setAutoGuardRoomStats
    });

    return roomRuntime;
}

/** Called immediately after VRCX changes its active location. */
export function onAutoGuardRoomChanged(location, players = currentPlayers()) {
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
    roomRuntime?.dispose();
    profileThreatGuard?.dispose();
    roomRuntime = undefined;
    profileThreatGuard = undefined;
    profileRequests.clear();
    setAutoGuardRoomStats({ initialized: false });
}
