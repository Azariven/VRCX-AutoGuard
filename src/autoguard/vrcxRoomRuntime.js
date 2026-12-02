// @ts-nocheck
import { playerModerationRequest, userRequest } from '../api';
import { useUserStore } from '../stores/user';
import { createProfileThreatGuard } from './profileThreatGuard.js';
import { createRoomScannerRuntime } from './roomRuntime.js';
import { createVrcxNativePipeline } from './vrcxNativePipeline.js';
import {
    getAutoGuardWhitelist,
    getEnabledAutoGuardDomains,
    initAutoGuardStore,
    recordAutoGuardEvent,
    recordAutoGuardScan,
    setAutoGuardPipelineStatus,
    setAutoGuardRoomStats,
    useAutoGuardDashboardState
} from './dashboardStore.js';

let roomRuntime;
let profileThreatGuard;

async function confirmPublicProfile(userId) {
    // This is the deliberate second-pass verification. The initial profile
    // always comes from VRCX's own request/cache pipeline.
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
                source: 'vrcx-native-room-pipeline'
            }),
        getProfile: userId => useUserStore().cachedProfiles.get(userId) || null,
        getWhitelist: getAutoGuardWhitelist,
        getCurrentUserId: () => useUserStore().currentUser.id,
        initialize: initAutoGuardStore,
        onEvent: event => recordAutoGuardEvent({ source: 'world-scanner', ...event }),
        onStats: setAutoGuardRoomStats
    });

    return roomRuntime;
}

/**
 * The only room/player/profile ingress used by AutoGuard.
 * VRCX coordinators call it after committing their normal state updates.
 */
const vrcxPipeline = createVrcxNativePipeline({
    onRoomCommitted: (location, players) => ensureRoomRuntime().onRoomChanged(location, players),
    onPlayerCommitted: player => ensureRoomRuntime().onPlayerJoined(player),
    onPlayerRemoved: (userId, timestamp) => roomRuntime?.onPlayerLeft(userId, timestamp)
        || Promise.resolve({ action: 'scanner-not-started' }),
    onPublicProfileCached: profile => roomRuntime?.onProfileAvailable(profile)
        || Promise.resolve({ action: 'scanner-not-started' }),
    onStatus: setAutoGuardPipelineStatus,
    onError: (error, context) => recordAutoGuardEvent({
        source: 'vrcx-native-pipeline',
        action: 'pipeline-dispatch-error',
        message: String(error?.message || error),
        ...context
    })
});

export function onAutoGuardVrcxRoomCommitted(location, players = []) {
    return vrcxPipeline.roomCommitted(location, players);
}

export function onAutoGuardVrcxPlayerCommitted(player = {}) {
    return vrcxPipeline.playerCommitted(player);
}

export function onAutoGuardVrcxPlayerRemoved(userId, timestamp) {
    return vrcxPipeline.playerRemoved(userId, timestamp);
}

export function onAutoGuardVrcxProfileCached(profile) {
    return vrcxPipeline.publicProfileCached(profile);
}

export function setAutoGuardVrcxPipelinePaused(reason) {
    vrcxPipeline.paused(reason);
    // Invalidate the active room session so in-flight inspections cannot enforce after pause.
    if (roomRuntime) {
        void roomRuntime.onRoomChanged('', []);
    }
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
    vrcxPipeline.dispose();
    roomRuntime?.dispose();
    profileThreatGuard?.dispose();
    roomRuntime = undefined;
    profileThreatGuard = undefined;
    setAutoGuardRoomStats({ initialized: false });
}
