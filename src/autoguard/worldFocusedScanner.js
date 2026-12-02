// @ts-nocheck
import { normalizeUserId } from './core.js';

const DEFAULTS = Object.freeze({
  recentFriendWindowMs: 7 * 24 * 60 * 60 * 1000,
  churnWindowMs: 30000, churnThreshold: 5,
  massLeaveWindowMs: 10000, massLeaveMinimum: 5, massLeaveRatio: 0.4,
  maxHistory: 200
});

/**
 * Schedules profile checks only for people in the active instance.
 * A new friend is eligible only when their recorded friend-added timestamp
 * is recent AND they are present in the active instance.
 */
export function createWorldFocusedScanner({
  inspectProfile, getProfile = () => null, getWhitelist = () => [],
  onEvent = () => {}, options = {}
} = {}) {
  if (typeof inspectProfile !== 'function') throw new TypeError('inspectProfile is required');
  const config = { ...DEFAULTS, ...options };
  let location = '', selfId = '', session = 0;
  const present = new Map(), scanned = new Set(), friendAddedAt = new Map();
  const timeline = [], pending = new Map(), inFlight = new Map();
  let nextPresenceToken = 0;
  const emit = event => onEvent({ at: new Date().toISOString(), ...event });
  const isWhitelisted = id => getWhitelist().some(value => normalizeUserId(value) === id);

  async function scan(userId, reason) {
    const id = normalizeUserId(userId);
    if (!id || id === selfId || !present.has(id)) {
      return { action: 'ignored', reason: 'not-in-world' };
    }
    if (isWhitelisted(id)) {
      pending.delete(id);
      emit({ action: 'whitelisted-skipped', userId: id, reason: 'formal-whitelist-exemption' });
      return { action: 'whitelisted', userId: id };
    }
    if (scanned.has(id)) return { action: 'already-scanned', userId: id };
    const currentPresenceToken = present.get(id)?.__presenceToken;
    const activeScan = inFlight.get(id);
    if (activeScan?.session === session && activeScan?.presenceToken === currentPresenceToken) {
      return { action: 'scan-in-progress', userId: id };
    }
    const profile = getProfile(id);
    if (!profile) {
      pending.set(id, { reason, session, presenceToken: currentPresenceToken });
      emit({ action: 'awaiting-profile', userId: id, reason });
      return { action: 'awaiting-profile', userId: id };
    }
    const scanSession = session;
    const presenceToken = currentPresenceToken;
    pending.delete(id);
    inFlight.set(id, { session: scanSession, presenceToken });
    emit({ action: 'scan-started', userId: id, reason });
    try {
      const result = await inspectProfile(profile, selfId, {
        reason,
        location,
        session: scanSession,
        presenceToken,
        // Room and arrival generation must still match after async confirmation and queue waits.
        isCurrent: () => scanSession === session && present.get(id)?.__presenceToken === presenceToken
      });
      if (scanSession !== session || present.get(id)?.__presenceToken !== presenceToken) return { action: 'stale-session', userId: id };
      if (result?.action === 'error' || result?.action === 'verification-error') {
        pending.set(id, { reason, session, presenceToken, retry: true });
        emit({
          action: 'scan-error',
          userId: id,
          reason,
          message: String(result.error?.message || result.error || result.message || 'Profile verification failed.')
        });
        return result;
      }
      scanned.add(id);
      if (result?.action === 'no-match') {
        emit({ action: 'pending-approval', userId: id,
          displayName: profile.displayName || '', status: 'safe-pending-confirmation', reason });
      }
      return result;
    } catch (error) {
      // A transient profile/API failure must not permanently mark this user scanned.
      if (scanSession === session && present.get(id)?.__presenceToken === presenceToken) {
        pending.set(id, { reason, session, presenceToken, retry: true });
      }
      emit({
        action: 'scan-error',
        userId: id,
        reason,
        message: String(error?.message || error)
      });
      return { action: 'error', userId: id, error };
    } finally {
      if (inFlight.get(id)?.session === scanSession && inFlight.get(id)?.presenceToken === presenceToken) inFlight.delete(id);
    }
  }

  async function profileAvailable(userId) {
    const id = normalizeUserId(userId), item = pending.get(id);
    if (!item || item.session !== session || present.get(id)?.__presenceToken !== item.presenceToken) return { action: 'ignored' };
    return scan(id, item.reason);
  }

  function setFriendAdded(userId, addedAt = Date.now()) {
    const id = normalizeUserId(userId);
    const at = typeof addedAt === 'number' ? addedAt : Date.parse(addedAt);
    if (id && Number.isFinite(at)) friendAddedAt.set(id, at);
  }

  function enterWorld({ currentLocation, players = [], currentUserId = '' } = {}) {
    session++;
    location = String(currentLocation || '');
    selfId = normalizeUserId(currentUserId);
    present.clear(); scanned.clear(); pending.clear(); inFlight.clear(); timeline.length = 0;
    for (const player of players) {
      const rawId = player.userId || player.id || '';
      const id = normalizeUserId(rawId);
      if (!id) {
        emit({
          action: 'roster-player-skipped',
          displayName: String(player.displayName || ''),
          reason: 'missing-or-invalid-user-id'
        });
        continue;
      }
      if (id !== selfId && !isWhitelisted(id)) present.set(id, {
        ...player,
        userId: id,
        joinedAt: player.joinedAt || Date.now(),
        __presenceToken: ++nextPresenceToken
      });
    }
    emit({ action: 'world-entered', location, playerCount: present.size });
  }

  async function scanInitialRoster() {
    const ids = [...present.keys()];
    const results = [];
    for (const id of ids) results.push(await scan(id, 'initial-roster'));
    return { action: 'roster-scanned', count: results.length, results };
  }

  async function syncRoster(players = []) {
    let added = 0;
    const snapshot = new Map();

    // VRCX passes its committed playerList, which is a complete snapshot of
    // the room. Reconcile removals as well as additions so stale occupants
    // cannot survive a same-room roster restore.
    for (const player of players) {
      const rawId = player.userId || player.id || '';
      const id = normalizeUserId(rawId);
      if (!id) {
        emit({
          action: 'roster-player-skipped',
          displayName: String(player.displayName || ''),
          reason: 'missing-or-invalid-user-id'
        });
        continue;
      }
      if (id === selfId || isWhitelisted(id)) continue;
      snapshot.set(id, player);
    }

    for (const id of [...present.keys()]) {
      if (snapshot.has(id)) continue;
      present.delete(id);
      pending.delete(id);
      emit({ action: 'roster-player-removed', userId: id, reason: 'authoritative-vrcx-roster-snapshot' });
    }

    const newlyPresent = [];
    for (const [id, player] of snapshot) {
      if (present.has(id)) {
        const existing = present.get(id);
        present.set(id, { ...existing, ...player, userId: id, __presenceToken: existing.__presenceToken });
        continue;
      }
      newlyPresent.push({ ...player, userId: id });
      added++;
    }

    // Recover missed joins without rescanning everyone already present.
    const results = [];
    for (const player of newlyPresent) results.push(await playerJoined(player));
    emit({ action: 'roster-synced', added, playerCount: present.size });
    return { action: 'roster-scanned', count: results.length, results, added, playerCount: present.size };
  }

  function trim(now) {
    while (timeline.length && now - timeline[0].at > Math.max(config.churnWindowMs, config.massLeaveWindowMs)) timeline.shift();
    while (timeline.length > config.maxHistory) timeline.shift();
  }

  async function evaluate(now) {
    const churn = timeline.filter(x => now - x.at <= config.churnWindowMs);
    const rapid = churn.length >= config.churnThreshold;
    const leaves = timeline.filter(x => x.type === 'leave' && now - x.at <= config.massLeaveWindowMs);
    const before = present.size + leaves.length;
    const massLeave = leaves.length >= config.massLeaveMinimum && before > 0 &&
      leaves.length / before >= config.massLeaveRatio;
    if (!rapid && !massLeave) return;
    const reason = massLeave ? 'mass-departure' : 'rapid-room-churn';
    const candidates = [...present.entries()]
      .filter(([id]) => !scanned.has(id) && !isWhitelisted(id))
      .sort((a, b) => massLeave
        ? (b[1].joinedAt || 0) - (a[1].joinedAt || 0)
        : (a[1].joinedAt || 0) - (b[1].joinedAt || 0))
      .slice(0, 5);
    emit({ action: 'anomaly-rescan', reason, candidates: candidates.length });
    for (const [id] of candidates) await scan(id, reason);
  }

  async function playerJoined(player = {}) {
    const rawId = player.userId || player.id || '';
    const id = normalizeUserId(rawId);
    if (!id) {
      emit({
        action: 'player-join-skipped',
        displayName: String(player.displayName || ''),
        reason: 'missing-or-invalid-user-id'
      });
      return { action: 'ignored', reason: 'missing-or-invalid-user-id' };
    }
    if (id === selfId) {
      emit({ action: 'player-join-skipped', userId: id, reason: 'current-user' });
      return { action: 'ignored', reason: 'current-user' };
    }
    if (isWhitelisted(id)) {
      emit({ action: 'whitelisted-skipped', userId: id, reason: 'formal-whitelist-exemption' });
      return { action: 'whitelisted', userId: id };
    }
    if (present.has(id)) {
      // VRCX may replay an event while restoring the Game Log tail. Treat it
      // as the same occupant, not as a second arrival or churn signal.
      return scan(id, 'duplicate-vrcx-player-event');
    }
    emit({ action: 'player-joined', userId: id, displayName: String(player.displayName || '') });
    const now = Number.isFinite(player.timestamp) ? player.timestamp : Date.now();
    present.set(id, { ...player, joinedAt: now, __presenceToken: ++nextPresenceToken });
    timeline.push({ id, type: 'join', at: now }); trim(now);
    const addedAt = friendAddedAt.get(id);
    const recentFriend = Number.isFinite(addedAt) && now >= addedAt &&
      now - addedAt <= config.recentFriendWindowMs;
    const result = await scan(id, recentFriend ? 'recent-friend-in-world' : 'world-player-joined');
    await evaluate(now);
    return result;
  }

  async function playerLeft(userId, timestamp = Date.now()) {
    const id = normalizeUserId(userId);
    if (!id || !present.has(id)) return { action: 'ignored' };
    present.delete(id);
    timeline.push({ id, type: 'leave', at: timestamp }); trim(timestamp);
    emit({ action: 'player-left', userId: id });
    await evaluate(timestamp);
    return { action: 'left', userId: id };
  }

  function exitWorld() {
    location = ''; present.clear(); scanned.clear(); pending.clear(); inFlight.clear(); timeline.length = 0; session++;
  }

  return {
    setFriendAdded, enterWorld, scanInitialRoster, syncRoster, playerJoined, playerLeft, profileAvailable, exitWorld,
    isInCurrentWorld: id => present.has(normalizeUserId(id)),
    getStats: () => ({ location, present: present.size, scanned: scanned.size, pending: pending.size, inFlight: inFlight.size })
  };
}
