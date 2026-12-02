// @ts-nocheck
/**
 * Adapter for VRCX's native coordinator pipeline.
 *
 * VRCX calls these methods only after it has committed the corresponding state
 * to its own stores. AutoGuard therefore receives the same normalized room,
 * player and profile objects that VRCX has already accepted; it does not poll,
 * watch, or reconstruct a parallel view of VRCX state.
 */
export function createVrcxNativePipeline({
  onRoomCommitted = async () => {},
  onPlayerCommitted = async () => {},
  onPlayerRemoved = async () => {},
  onPublicProfileCached = async () => {},
  onStatus = () => {},
  onError = () => {}
} = {}) {
  let activeLocation = '';
  let pausedReason = '';
  let disposed = false;

  function status(value, reason = '') {
    onStatus({
      status: value,
      source: 'VRCX native coordinator pipeline',
      reason
    });
  }

  async function dispatch(action, callback, ...args) {
    if (disposed) return { action: 'disposed' };
    try {
      return await callback(...args);
    } catch (error) {
      onError(error, { action, location: activeLocation });
      return { action: 'error', error };
    }
  }

  function roomCommitted(location, players = []) {
    if (disposed) return Promise.resolve({ action: 'disposed' });
    // Only a non-empty committed room snapshot resumes the pipeline after Game Log re-enablement.
    const nextLocation = String(location || '');
    if (nextLocation) pausedReason = '';
    activeLocation = nextLocation;
    const roster = Array.isArray(players) ? players : [];
    status(
      pausedReason ? 'paused' : activeLocation ? 'connected' : 'waiting',
      pausedReason || (activeLocation
        ? '已接收 VRCX 房間狀態與已整理的玩家名單'
        : 'VRCX 目前沒有作用中的房間')
    );
    return dispatch('room-committed', onRoomCommitted, activeLocation, roster);
  }

  function playerCommitted(player = {}) {
    if (disposed) return Promise.resolve({ action: 'disposed' });
    if (pausedReason) {
      return Promise.resolve({ action: 'paused', reason: pausedReason });
    }
    if (!activeLocation) {
      return Promise.resolve({ action: 'ignored', reason: 'no-vrcx-room-committed' });
    }

    const eventLocation = String(player.location || activeLocation);
    if (eventLocation !== activeLocation) {
      onError(new Error('Player event location does not match the committed VRCX room.'), {
        action: 'stale-player-event',
        activeLocation,
        eventLocation,
        userId: String(player.userId || player.id || '')
      });
      return Promise.resolve({ action: 'ignored', reason: 'stale-room-event' });
    }

    status('connected', '已接收 VRCX 玩家進房事件');
    return dispatch('player-committed', onPlayerCommitted, {
      ...player,
      location: activeLocation
    });
  }

  function playerRemoved(userId, timestamp = Date.now()) {
    if (disposed) return Promise.resolve({ action: 'disposed' });
    if (pausedReason) {
      return Promise.resolve({ action: 'paused', reason: pausedReason });
    }
    if (!activeLocation) {
      return Promise.resolve({ action: 'ignored', reason: 'no-vrcx-room-committed' });
    }
    status('connected', '已接收 VRCX 玩家離房事件');
    return dispatch('player-removed', onPlayerRemoved, userId, timestamp);
  }

  function publicProfileCached(profile) {
    if (disposed) return Promise.resolve({ action: 'disposed' });
    if (pausedReason) return Promise.resolve({ action: 'paused', reason: pausedReason });
    if (!profile?.id) return Promise.resolve({ action: 'ignored', reason: 'profile-id-missing' });
    return dispatch('public-profile-cached', onPublicProfileCached, profile);
  }

  function paused(reason) {
    if (disposed) return;
    pausedReason = reason || 'VRCX 已暫停相關事件流程';
    status('paused', pausedReason);
  }

  function dispose() {
    disposed = true;
    activeLocation = '';
    pausedReason = '';
    status('disposed', 'VRCX native pipeline adapter disposed');
  }

  return {
    roomCommitted,
    playerCommitted,
    playerRemoved,
    publicProfileCached,
    paused,
    dispose,
    getActiveLocation: () => activeLocation
  };
}
