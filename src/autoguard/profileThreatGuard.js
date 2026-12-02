// @ts-nocheck
import { normalizeUserId, createModerationQueue } from "./core.js";
import { detectProfileSignals } from "./accountRiskAssessment.js";

function collectProfileText(profile) {
  const links = Array.isArray(profile?.bioLinks) ? profile.bioLinks.map(link =>
    typeof link === "string" ? link : [link?.url, link?.uri, link?.text, link?.displayName].filter(Boolean).join(" ")
  ) : [];
  return [profile?.bio, ...links].filter(Boolean).join("\n");
}

/**
 * Profile checks always run. The execution switch and preview-only switch affect
 * moderation only; a confirmed match can override the whitelist only when
 * protection is enabled and preview-only mode is off.
 */
export function createProfileThreatGuard({
  sendBlock,
  onLog = () => {},
  isEnabled = () => true,
  isPreviewOnly = () => false,
  getEnabledDomains = () => ["hexed.cc", "oversee.lol"],
  onScan = () => {},
  ensureReady = async () => {},
  isWhitelisted = () => false,
  confirmProfile = async (_userId, profile) => profile
}) {
  if (typeof sendBlock !== "function") throw new TypeError("sendBlock must be a function");
  const blocked = new Set();
  const inFlight = new Map();
  const queue = createModerationQueue({
    sendBlock,
    maxRetries: 3,
    baseDelayMs: 1000,
    onLog: entry => onLog({ source: "profile-bio-domain", ...entry })
  });

  async function inspect(profile, currentUserId = "", context = {}) {
    const userId = normalizeUserId(profile?.id);
    if (!userId || userId === normalizeUserId(currentUserId)) {
      return { action: "ignore", reason: "invalid-or-current-user" };
    }

    await ensureReady();
    const source = String(context.source || "profile-scan");
    if (isWhitelisted(userId)) {
      const entry = {
        action: "whitelisted",
        userId,
        displayName: String(profile?.displayName || ""),
        source,
        reason: "whitelist-exempt"
      };
      onLog(entry);
      return entry;
    }

    onScan({
      userId,
      displayName: String(profile?.displayName || ""),
      source,
      eventId: String(context.eventId || "")
    });

    const initialSignals = detectProfileSignals(collectProfileText(profile), getEnabledDomains());
    if (!initialSignals.length) {
      const entry = {
        action: whitelisted ? "whitelisted" : "no-match",
        userId,
        displayName: String(profile?.displayName || ""),
        source
      };
      onLog(entry);
      return entry;
    }

    if (blocked.has(userId)) return { action: "already-blocked", userId, signals: initialSignals };
    if (inFlight.has(userId)) return inFlight.get(userId);

    const task = (async () => {
      let confirmedProfile;
      try {
        confirmedProfile = await confirmProfile(userId, profile);
      } catch (error) {
        const entry = {
          action: "error",
          userId,
          displayName: String(profile?.displayName || ""),
          source,
          reason: "profile-recheck-failed",
          matchedDomains: initialSignals.map(signal => signal.domain),
          error: String(error?.message || error)
        };
        onLog(entry);
        return entry;
      }

      if (!confirmedProfile || normalizeUserId(confirmedProfile.id) !== userId) {
        const entry = {
          action: "error",
          userId,
          displayName: String(profile?.displayName || ""),
          source,
          reason: "profile-recheck-returned-invalid-profile",
          matchedDomains: initialSignals.map(signal => signal.domain)
        };
        onLog(entry);
        return entry;
      }

      // A whitelist update may happen while the independent confirmation request is in flight.
      // Re-check immediately before any enforcement decision so a newly trusted user is never blocked.
      if (isWhitelisted(userId)) {
        const entry = {
          action: "whitelisted",
          userId,
          displayName: String(confirmedProfile.displayName || profile?.displayName || ""),
          source,
          reason: "whitelist-exempt-after-confirmation"
        };
        onLog(entry);
        return entry;
      }

      const confirmedSignals = detectProfileSignals(
        collectProfileText(confirmedProfile),
        getEnabledDomains()
      );
      if (!confirmedSignals.length) {
        const entry = {
          action: "match-not-confirmed",
          userId,
          displayName: String(confirmedProfile.displayName || profile?.displayName || ""),
          source,
          firstPassDomains: initialSignals.map(signal => signal.domain),
          message: "The second profile fetch did not confirm the initial domain match."
        };
        onLog(entry);
        return entry;
      }

      const match = {
        userId,
        displayName: String(confirmedProfile.displayName || profile?.displayName || ""),
        source,
        matchedDomains: confirmedSignals.map(signal => signal.domain),
        matchedRules: confirmedSignals.map(signal => signal.id)
      };

      if (!isEnabled()) {
        const entry = {
          action: "match-disabled",
          ...match,
          message: "The profile match was confirmed, but protection execution is disabled."
        };
        onLog(entry);
        return entry;
      }

      if (isPreviewOnly()) {
        const entry = {
          action: "preview",
          ...match,
          message: "Preview mode is enabled; no block request was sent."
        };
        onLog(entry);
        return entry;
      }

      if (blocked.has(userId)) return { action: "already-blocked", ...match };

      try {
        await queue.enqueue(userId);
        blocked.add(userId);
        const entry = {
          action: "blocked",
          ...match
        };
        onLog(entry);
        return entry;
      } catch (error) {
        const entry = {
          action: "error",
          ...match,
          reason: "moderation-request-failed",
          error: String(error?.message || error)
        };
        onLog(entry);
        return entry;
      }
    })().finally(() => inFlight.delete(userId));

    inFlight.set(userId, task);
    return task;
  }

  return { inspect, getBlockedIds: () => [...blocked], dispose: () => queue.dispose() };
}
