import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.argv[2] || process.cwd());

async function patchFile(relativePath, replacements) {
  const filePath = path.join(root, relativePath);
  let source = (await readFile(filePath, "utf8")).replace(/\r\n/g, "\n");
  for (const [before, after, label] of replacements) {
    if (source.includes(after)) continue;
    const occurrences = source.split(before).length - 1;
    if (occurrences !== 1) {
      throw new Error(relativePath + ": expected one anchor for " + label + ", found " + occurrences);
    }
    source = source.replace(before, after);
  }
  await writeFile(filePath, source, "utf8");
}

await patchFile("src/coordinators/userCoordinator.js", [
  [
    "import { avatarRequest, instanceRequest, queryRequest, userRequest } from '../api';",
    "import { avatarRequest, instanceRequest, playerModerationRequest, queryRequest, userRequest } from '../api';",
    "player moderation API import"
  ],
  [
    "import { useFeedStore } from '../stores/feed';",
    "import { useFeedStore } from '../stores/feed';\n" +
    "import { createProfileThreatGuard } from '../autoguard/profileThreatGuard.js';\n\n" +
    "const profileThreatGuard = createProfileThreatGuard({\n" +
    "    sendBlock: (userId) =>\n" +
    "        playerModerationRequest.sendPlayerModeration({\n" +
    "            moderated: userId,\n" +
    "            type: 'block'\n" +
    "        }),\n" +
    "    onLog: (entry) => console.info('[VRCX AutoGuard]', entry)\n" +
    "});\n\n" +
    "export async function inspectAutoGuardProfile(candidate = {}) {\n" +
    "    const userStore = useUserStore();\n" +
    "    const userId = String(candidate.userId || '');\n" +
    "    if (!userId || userId === userStore.currentUser.id) return { action: 'ignore' };\n" +
    "    await initAutoGuardStore();\n" +
    "    if (!useAutoGuardDashboardState().enabled) return { action: 'disabled' };\n" +
    "    if (getAutoGuardWhitelist().includes(userId)) return { action: 'whitelisted', userId };\n" +
    "    const result = await userRequest.getPublicProfile({ userId });\n" +
    "    return profileThreatGuard.inspect(result.ref, userStore.currentUser.id, candidate);\n" +
    "}",
    "profile guard singleton"
  ],
  [
    "    const { cachedProfiles } = useUserStore();",
    "    const userStore = useUserStore();\n    const { cachedProfiles } = userStore;",
    "profile store reference"
  ],
]);

await patchFile("src/coordinators/friendRelationshipCoordinator.js", [
  [
    "export function handleFriendAdd(args) {\n    const friendStore = useFriendStore();",
    "export function handleFriendAdd(args) {\n    const friendStore = useFriendStore();\n" +
    "    const userId = args.params.userId;\n" +
    "    userRequest.getPublicProfile({ userId }).catch((error) => {\n" +
    "        console.warn('[VRCX AutoGuard] Could not load new friend profile:', error);\n" +
    "    });",
    "new friend profile fetch"
  ]
]);

await patchFile("src/coordinators/friendRelationshipCoordinator.js", [
  [
    "import { watchState } from '../services/watchState';",
    "import { watchState } from '../services/watchState';\nimport { recordAutoGuardPendingFriend } from '../autoguard/dashboardStore.js';",
    "AutoGuard pending-friend import"
  ],
  [
    "export function handleFriendAdd(args) {\n    const friendStore = useFriendStore();",
    "export function handleFriendAdd(args) {\n    const friendStore = useFriendStore();\n    const addedUserId = args.params.userId;\n    const addedUser = useUserStore().cachedUsers.get(addedUserId);\n    recordAutoGuardPendingFriend({ userId: addedUserId, displayName: addedUser?.displayName || '', source: 'unknown' });",
    "new friend manual review queue"
  ]
]);

await patchFile("src/coordinators/friendRelationshipCoordinator.js", [
  [
    "import { storeToRefs } from 'pinia';",
    "import { storeToRefs } from 'pinia';\n\nstartAutoGuardFriendReviewRuntime();",
    "start friend review runtime after imports"
  ]
]);

await patchFile("src/coordinators/friendRelationshipCoordinator.js", [
  [
    "import { watchState } from '../services/watchState';",
    "import { watchState } from '../services/watchState';\nimport { startAutoGuardFriendReviewRuntime } from '../autoguard/friendReviewRuntime.js';",
    "friend review runtime import"
  ],
  [
    "export function handleFriendAdd(args) {\n    const friendStore = useFriendStore();",
    "export function handleFriendAdd(args) {\n    startAutoGuardFriendReviewRuntime();\n    const friendStore = useFriendStore();",
    "start timed friend review runtime"
  ]
]);

await patchFile("src/stores/notification/index.js", [
  [
    "import configRepository from '../../services/config';",
    "import configRepository from '../../services/config';\n" +
    "import { getSocialSignalCandidate } from '../../autoguard/socialSignalPolicy.js';\n" +
    "import { inspectAutoGuardProfile } from '../../coordinators/userCoordinator';",
    "social notification profile review imports"
  ],
  [
    "    function handlePipelineNotification(args) {\n        const ref = args.json;",
    "    function handlePipelineNotification(args) {\n        const ref = args.json;\n" +
    "        const socialCandidate = getSocialSignalCandidate(ref, userStore.currentUser.id);\n" +
    "        if (socialCandidate) {\n" +
    "            inspectAutoGuardProfile(socialCandidate).catch((error) => {\n" +
    "                console.warn('[VRCX AutoGuard] Could not inspect social-event sender profile:', error);\n" +
    "            });\n" +
    "        }",
    "inspect friend and group notification senders"
  ]
]);

await patchFile("src/coordinators/gameLogCoordinator.js", [
  [
    "    if (!userId && gameLog.displayName) {\n" +
    "        userId =\n" +
    "            findUserByDisplayName(userStore.cachedUsers, gameLog.displayName, userStore.cachedUserIdsByDisplayName)\n" +
    "                ?.id ?? '';\n" +
    "    }",
    "    if (!userId && gameLog.displayName) {\n" +
    "        userId =\n" +
    "            findUserByDisplayName(userStore.cachedUsers, gameLog.displayName, userStore.cachedUserIdsByDisplayName)\n" +
    "                ?.id ?? '';\n" +
    "    }\n" +
    "    if (\n" +
    "        gameLog.type === 'player-joined' &&\n" +
    "        userId &&\n" +
    "        userId !== userStore.currentUser.id &&\n" +
    "        userStore.cachedUsers.has(userId) &&\n" +
    "        !userStore.cachedProfiles.has(userId)\n" +
    "    ) {\n" +
    "        userRequest.getPublicProfile({ userId }).catch((error) => {\n" +
    "            console.warn('[VRCX AutoGuard] Could not load joining player profile:', error);\n" +
    "        });\n" +
    "    }",
    "player join profile fetch"
  ]
]);


await patchFile("src/coordinators/userCoordinator.js", [
  [
    "import { createProfileThreatGuard } from '../autoguard/profileThreatGuard.js';",
    "import { createProfileThreatGuard } from '../autoguard/profileThreatGuard.js';\n" +
    "import { getAutoGuardWhitelist, getEnabledAutoGuardDomains, initAutoGuardStore, recordAutoGuardEvent, recordAutoGuardScan, useAutoGuardDashboardState } from '../autoguard/dashboardStore.js';",
    "dashboard store imports"
  ],
  [
    "    onLog: (entry) => console.info('[VRCX AutoGuard]', entry)",
    "    onLog: (entry) => recordAutoGuardEvent(entry),\n" +
    "    onScan: (entry) => recordAutoGuardScan(entry),\n" +
    "    isEnabled: () => useAutoGuardDashboardState().enabled,\n" +
    "    isPreviewOnly: () => useAutoGuardDashboardState().previewOnly,\n" +
    "    confirmProfile: async (userId) => (await userRequest.getPublicProfile({ userId })).ref,\n" +
    "    getEnabledDomains: getEnabledAutoGuardDomains,\n" +
    "    ensureReady: initAutoGuardStore,\n" +
    "    isWhitelisted: (userId) => getAutoGuardWhitelist().includes(userId)",
    "dashboard event and settings wiring"
  ]
]);

await patchFile("src/plugins/router.js", [
  [
    "import MainLayout from '../views/Layout/MainLayout.vue';",
    "import MainLayout from '../views/Layout/MainLayout.vue';\nimport AutoGuard from '../views/AutoGuard/AutoGuard.vue';",
    "AutoGuard route import"
  ],
  [
    "{ path: 'feed', name: 'feed', component: Feed },",
    "{ path: 'feed', name: 'feed', component: Feed },\n            { path: 'auto-guard', name: 'auto-guard', component: AutoGuard, meta: { navKey: 'auto-guard' } },",
    "AutoGuard route"
  ]
]);

await patchFile("src/shared/constants/ui.js", [
  [
    "        key: 'search',\n        icon: 'ri-search-line',\n        tooltip: 'nav_tooltip.search',\n        labelKey: 'nav_tooltip.search',\n        routeName: 'search'\n    },",
    "        key: 'search',\n        icon: 'ri-search-line',\n        tooltip: 'nav_tooltip.search',\n        labelKey: 'nav_tooltip.search',\n        routeName: 'search'\n    },\n    { key: 'auto-guard', icon: 'ri-shield-check-line', tooltip: 'nav_tooltip.auto_guard', labelKey: 'nav_tooltip.auto_guard', routeName: 'auto-guard' },",
    "AutoGuard navigation definition"
  ]
]);

await patchFile("src/components/nav-menu/navLayoutDefaults.js", [
  [
    "        { type: 'item', key: 'search' },",
    "        { type: 'item', key: 'search' },\n        { type: 'item', key: 'auto-guard' },",
    "AutoGuard default navigation entry"
  ]
]);

await patchFile("src/localization/zh-TW.json", [
  [
    '        "search": "搜尋",\n        "favorites": "收藏",',
    '        "search": "搜尋",\n        "auto_guard": "AutoGuard 防護中心",\n        "favorites": "收藏",',
    "AutoGuard Traditional Chinese label"
  ]
]);



await patchFile("src/coordinators/userCoordinator.js", [
  [
    "import { getAutoGuardWhitelist, getEnabledAutoGuardDomains, initAutoGuardStore, recordAutoGuardEvent, recordAutoGuardScan, useAutoGuardDashboardState } from '../autoguard/dashboardStore.js';",
    "import { getAutoGuardWhitelist, getEnabledAutoGuardDomains, initAutoGuardStore, recordAutoGuardEvent, recordAutoGuardScan, useAutoGuardDashboardState } from '../autoguard/dashboardStore.js';\n" +
    "import { onAutoGuardVrcxProfileCached } from '../autoguard/vrcxRoomRuntime.js';",
    "connect AutoGuard to the VRCX applied-profile cache"
  ],
  [
    "    if (useFriendStore().friends.has(ref.id)) {\n" +
    "        updateUserProfile(ref);\n" +
    "    }\n" +
    "    return ref;",
    "    if (useFriendStore().friends.has(ref.id)) {\n" +
    "        updateUserProfile(ref);\n" +
    "    }\n" +
    "    void onAutoGuardVrcxProfileCached(ref).catch((error) => {\n" +
    "        console.warn('[VRCX AutoGuard] Profile-cache observer failed:', error);\n" +
    "    });\n" +
    "    return ref;",
    "forward the VRCX cached profile object after applyPublicProfile"
  ]
]);

await patchFile("src/coordinators/gameLogCoordinator.js", [
  [
    "import * as workerTimers from 'worker-timers';",
    "import * as workerTimers from 'worker-timers';\n" +
    "import { onAutoGuardVrcxRoomCommitted, onAutoGuardVrcxPlayerCommitted, onAutoGuardVrcxPlayerRemoved, setAutoGuardVrcxPipelinePaused } from '../autoguard/vrcxRoomRuntime.js';\n" +
    "import { setAutoGuardPipelineStatus } from '../autoguard/dashboardStore.js';\n" +
    "import { rememberPendingVrcxPlayerIdentity, forgetPendingVrcxPlayerIdentity } from '../autoguard/vrcxPlayerIdentityBridge.js';",
    "attach AutoGuard to VRCX game-log coordinator"
  ],
  [
    "export async function tryLoadPlayerList() {",
    "export async function tryLoadPlayerList() {\n" +
    "    if (useAdvancedSettingsStore().gameLogDisabled) {\n" +
    "        setAutoGuardVrcxPipelinePaused('VRCX Game Log 已停用，房間掃描同步暫停');\n" +
    "        return;\n" +
    "    }\n" +
    "    setAutoGuardPipelineStatus({ status: 'connected', reason: '已接上 VRCX 玩家名單還原流程' });",
    "follow VRCX player-list restore lifecycle"
  ],
  [
    "    if (data.length === 0) {\n        return;\n    }",
    "    if (data.length === 0) {\n" +
    "        // Resume from VRCX's already-committed room even when no Game Log rows are persisted yet.\n" +
    "        void onAutoGuardVrcxRoomCommitted(\n" +
    "            locationStore.lastLocation.location,\n" +
    "            [...locationStore.lastLocation.playerList.values()]\n" +
    "        );\n" +
    "        return;\n" +
    "    }",
    "resume the current VRCX room when the Game Log database is empty"
  ],
  [
    "    let length = 0;",
    "    let length = 0;\n    let foundLocation = false;",
    "detect a restored room even when its database row is at index zero"
  ],
  [
    "            length = i;\n            break;",
    "            length = i;\n            foundLocation = true;\n            break;",
    "record a valid restored-location row"
  ],
  [
    "    if (length > 0) {",
    "    if (foundLocation) {",
    "process a valid room record regardless of database index"
  ],
  [
    "        locationStore.lastLocation.playerList.forEach((ref1) => {",
    "        // The roster is now fully reconstructed by VRCX. Pass this exact snapshot downstream.\n" +
    "        void onAutoGuardVrcxRoomCommitted(\n" +
    "            locationStore.lastLocation.location,\n" +
    "            [...locationStore.lastLocation.playerList.values()]\n" +
    "        );\n\n" +
    "        locationStore.lastLocation.playerList.forEach((ref1) => {",
    "forward VRCX restored room snapshot after its roster is complete"
  ],
  [
    "    if (advancedSettingsStore.gameLogDisabled) {\n        return;\n    }",
    "    if (advancedSettingsStore.gameLogDisabled) {\n" +
    "        setAutoGuardVrcxPipelinePaused('VRCX Game Log 已停用，房間掃描同步暫停');\n" +
    "        return;\n" +
    "    }\n" +
    "    setAutoGuardPipelineStatus({ status: 'connected', reason: '正在處理 VRCX Game Log 正常事件' });",
    "respect VRCX Game Log disable switch instead of bypassing it"
  ],
  [
    "                locationStore.setLastLocation({\n" +
    "                    date: Date.parse(gameLog.dt),\n" +
    "                    location: gameLog.location,\n" +
    "                    name: worldName,\n" +
    "                    playerList: new Map(),\n" +
    "                    friendList: new Map()\n" +
    "                });\n" +
    "                instanceStore.removeQueuedInstance(gameLog.location);",
    "                locationStore.setLastLocation({\n" +
    "                    date: Date.parse(gameLog.dt),\n" +
    "                    location: gameLog.location,\n" +
    "                    name: worldName,\n" +
    "                    playerList: new Map(),\n" +
    "                    friendList: new Map()\n" +
    "                });\n" +
    "                // VRCX has committed its new room and reset its roster.\n" +
    "                void onAutoGuardVrcxRoomCommitted(gameLog.location, []);\n" +
    "                instanceStore.removeQueuedInstance(gameLog.location);",
    "forward VRCX committed room transitions"
  ],
  [
    "            locationStore.lastLocation.playerList.set(userId, userMap);",
    "            if (!userId && gameLog.displayName) {\n" +
    "                rememberPendingVrcxPlayerIdentity({\n" +
    "                    displayName: gameLog.displayName,\n" +
    "                    location: locationStore.lastLocation.location,\n" +
    "                    joinTime\n" +
    "                });\n" +
    "            }\n" +
    "            locationStore.lastLocation.playerList.set(userId, userMap);\n" +
    "            // Reconcile the full canonical VRCX room roster after every join.\n" +
    "            // This also recovers if the first room-transition event arrived late.\n" +
    "            void onAutoGuardVrcxRoomCommitted(\n" +
    "                locationStore.lastLocation.location,\n" +
    "                [...locationStore.lastLocation.playerList.values()]\n" +
    "            );\n" +
    "            // Dispatch the exact newcomer immediately; the roster snapshot remains a recovery path.\n" +
    "            void onAutoGuardVrcxPlayerCommitted({\n" +
    "                userId,\n" +
    "                displayName: gameLog.displayName || userMap.displayName || '',\n" +
    "                location: locationStore.lastLocation.location,\n" +
    "                timestamp: Date.parse(gameLog.dt)\n" +
    "            });",
    "forward VRCX committed player joins"
  ],
  [
    "            const ref = userStore.cachedUsers.get(userId);\n            if (!userId) {",
    "            const ref = userStore.cachedUsers.get(userId);\n" +
    "            // A cached VRCX User does not guarantee its Public Profile is cached.\n" +
    "            // Request only the missing profile through VRCX's own API/cache path.\n" +
    "            if (userId && userId !== userStore.currentUser.id && typeof ref !== 'undefined' && !userStore.cachedProfiles.has(userId)) {\n" +
    "                void userRequest.getPublicProfile({ userId }).catch((error) => {\n" +
    "                    console.warn('[VRCX AutoGuard] Could not load missing room-player profile:', userId, error);\n" +
    "                });\n" +
    "            }\n" +
    "            if (!userId) {",
    "request a missing public profile for an already-cached VRCX user"
  ],
  [
    "        case 'player-left':\n            const ref1 = locationStore.lastLocation.playerList.get(userId);",
    "        case 'player-left':\n" +
    "            // Notify the scanner through the same VRCX leave-event path, even if its local row is already absent.\n" +
    "            void onAutoGuardVrcxPlayerRemoved(userId, Date.parse(gameLog.dt));\n" +
    "            const ref1 = locationStore.lastLocation.playerList.get(userId);\n" +
    "            // Clear a pending identity only when VRCX's unresolved row matches the leaving player exactly.\n" +
    "            if (ref1 && !String(ref1.userId || '').trim() && ref1.displayName === gameLog.displayName) {\n" +
    "                forgetPendingVrcxPlayerIdentity({ displayName: ref1.displayName, location: locationStore.lastLocation.location, joinTime: ref1.joinTime });\n" +
    "            }",
    "forward VRCX player leave events before local-row short circuit"
  ]
]);

await patchFile("src/coordinators/locationCoordinator.js", [
  [
    "import { useVrStore } from '../stores/vr';",
    "import { useVrStore } from '../stores/vr';\n" +
    "import { onAutoGuardVrcxRoomCommitted } from '../autoguard/vrcxRoomRuntime.js';\n" +
    "import { clearPendingVrcxPlayerIdentities } from '../autoguard/vrcxPlayerIdentityBridge.js';",
    "connect VRCX room-reset coordinator to AutoGuard"
  ],
  [
    "    locationStore.setLastLocation({\n" +
    "        date: 0,\n" +
    "        location: '',\n" +
    "        name: '',\n" +
    "        playerList: new Map(),\n" +
    "        friendList: new Map()\n" +
    "    });",
    "    locationStore.setLastLocation({\n" +
    "        date: 0,\n" +
    "        location: '',\n" +
    "        name: '',\n" +
    "        playerList: new Map(),\n" +
    "        friendList: new Map()\n" +
    "    });\n" +
    "    // VRCX has committed the leave/travel reset to its canonical location store.\n" +
    "    clearPendingVrcxPlayerIdentities();\n" +
    "    void onAutoGuardVrcxRoomCommitted('', []);",
    "clear AutoGuard when VRCX commits room reset"
  ]
]);



await patchFile("src/coordinators/userCoordinator.js", [
  [
    "import { onAutoGuardVrcxProfileCached } from '../autoguard/vrcxRoomRuntime.js';",
    "import { onAutoGuardVrcxProfileCached, onAutoGuardVrcxPlayerCommitted } from '../autoguard/vrcxRoomRuntime.js';\n" +
    "import { rememberPendingVrcxPlayerIdentity, resolvePendingVrcxPlayerIdentity } from '../autoguard/vrcxPlayerIdentityBridge.js';",
    "connect late VRCX user identity resolution"
  ],
  [
    "    // add user ref to playerList, friendList, photonLobby, photonLobbyCurrent\n    const playerListRef = locationStore.lastLocation.playerList.get(ref.id);",
    "    // add user ref to playerList, friendList, photonLobby, photonLobbyCurrent\n" +
    "    // A Game Log join can precede VRCX identity resolution. Re-key only an exact, unique match.\n" +
    "    const resolvedPendingRoomPlayer = resolvePendingVrcxPlayerIdentity({\n" +
    "        playerList: locationStore.lastLocation.playerList,\n" +
    "        friendList: locationStore.lastLocation.friendList,\n" +
    "        location: locationStore.lastLocation.location,\n" +
    "        userId: ref.id,\n" +
    "        displayName: ref.displayName,\n" +
    "        isFriend: friendStore.friends.has(ref.id)\n" +
    "    });\n" +
    "    // If Photon resolved a previously ID-less room join, request its profile through VRCX.\n" +
    "    // applyPublicProfile will populate cachedProfiles and emit the normal AutoGuard event.\n" +
    "    if (resolvedPendingRoomPlayer && ref.id !== userStore.currentUser.id && !userStore.cachedProfiles.has(ref.id)) {\n" +
    "        void userRequest.getPublicProfile({ userId: ref.id }).catch((error) => {\n" +
    "            console.warn('[VRCX AutoGuard] Could not load profile for resolved room player:', ref.id, error);\n" +
    "        });\n" +
    "    }\n" +
    "    const playerListRef = locationStore.lastLocation.playerList.get(ref.id);",
    "recover a room row after VRCX resolves its user ID"
  ],
  [
    "    if (ref.state === 'online') {",
    "    // applyUser is the authoritative point where a late player identity becomes available.\n" +
    "    const committedRoomPlayer = locationStore.lastLocation.playerList.get(ref.id);\n" +
    "    if (committedRoomPlayer && locationStore.lastLocation.location) {\n" +
    "        void onAutoGuardVrcxPlayerCommitted({\n" +
    "            userId: ref.id,\n" +
    "            displayName: ref.displayName,\n" +
    "            location: locationStore.lastLocation.location,\n" +
    "            timestamp: committedRoomPlayer.joinTime || Date.now()\n" +
    "        });\n" +
    "    }\n" +
    "    if (ref.state === 'online') {",
    "redispatch player when VRCX applies resolved user"
  ]
]);

await patchFile("src/coordinators/gameLogCoordinator.js", [
  [
    "            } else {\n" +
    "                if (AppDebug.debugGameLog || AppDebug.debugWebRequests) {\n" +
    "                    console.log('Fetching user from gameLog:', userId);\n" +
    "                }\n" +
    "                userRequest.getUser({ userId });\n" +
    "                userRequest.getPublicProfile({ userId });\n" +
    "            }",
    "            } else if (userId) {\n" +
    "                if (AppDebug.debugGameLog || AppDebug.debugWebRequests) {\n" +
    "                    console.log('Fetching user from gameLog:', userId);\n" +
    "                }\n" +
    "                userRequest.getUser({ userId });\n" +
    "                if (!userStore.cachedProfiles.has(userId)) {\n" +
    "                    userRequest.getPublicProfile({ userId });\n" +
    "                }\n" +
    "            } else {\n" +
    "                console.warn('[VRCX AutoGuard] Player join has no resolved User ID yet:', gameLog.displayName);\n" +
    "            }",
    "avoid invalid VRCX API requests for an unresolved player ID"
  ]
]);

console.log("VRCX AutoGuard integration applied to " + root);
