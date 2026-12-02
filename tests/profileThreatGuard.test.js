import test from "node:test";
import assert from "node:assert/strict";
import { createProfileThreatGuard } from "../src/autoguard/profileThreatGuard.js";

const id = "usr_12345678-1234-1234-1234-123456789abc";

test("sends a block when a designated domain appears in Bio", async () => {
  const calls = [];
  const guard = createProfileThreatGuard({ sendBlock: async userId => { calls.push(userId); return { ok: true }; } });
  const result = await guard.inspect({ id, displayName: "test", bio: "hexed.cc - millions of ripped avatars" });
  assert.deepEqual(calls, [id]);
  assert.equal(result.action, "blocked");
});

test("scans Bio links as well as Bio text", async () => {
  const calls = [];
  const guard = createProfileThreatGuard({ sendBlock: async userId => { calls.push(userId); return { ok: true }; } });
  const result = await guard.inspect({ id, bio: "hello", bioLinks: [{ url: "https://oversee.lol" }] });
  assert.deepEqual(calls, [id]);
  assert.ok(result.matchedDomains.includes("oversee.lol"));
});

test("does not block the current user", async () => {
  let called = false;
  const guard = createProfileThreatGuard({ sendBlock: async () => { called = true; } });
  const result = await guard.inspect({ id, bio: "hexed.cc" }, id);
  assert.equal(result.action, "ignore");
  assert.equal(called, false);
});

test("deduplicates repeated profile loads", async () => {
  let calls = 0;
  const guard = createProfileThreatGuard({ sendBlock: async () => { calls++; return { ok: true }; } });
  await guard.inspect({ id, bio: "hexed.cc" });
  const result = await guard.inspect({ id, bio: "hexed.cc" });
  assert.equal(calls, 1);
  assert.equal(result.action, "already-blocked");
});

test("formal whitelist exempts a user from profile scanning and blocking", async () => {
  let calls = 0;
  let scans = 0;
  let confirmations = 0;
  const guard = createProfileThreatGuard({
    sendBlock: async () => { calls++; return { ok: true }; },
    isWhitelisted: userId => userId === id,
    isEnabled: () => true,
    isPreviewOnly: () => false,
    onScan: () => { scans++; },
    confirmProfile: async () => { confirmations++; return { id, bio: "hexed.cc" }; }
  });
  const result = await guard.inspect({ id, bio: "hexed.cc" }, "", { source: "group-invite" });
  assert.equal(result.action, "whitelisted");
  assert.equal(result.reason, "whitelist-exempt");
  assert.equal(calls, 0);
  assert.equal(scans, 0);
  assert.equal(confirmations, 0);
});

test("a first-pass domain match is not enforced when the second profile fetch does not confirm it", async () => {
  let calls = 0;
  const entries = [];
  const guard = createProfileThreatGuard({
    sendBlock: async () => { calls++; return { ok: true }; },
    confirmProfile: async userId => ({ id: userId, displayName: "clean", bio: "ordinary profile" }),
    onLog: entry => entries.push(entry)
  });
  const result = await guard.inspect({ id, displayName: "changed", bio: "hexed.cc" });
  assert.equal(result.action, "match-not-confirmed");
  assert.equal(calls, 0);
  assert.equal(entries.at(-1).action, "match-not-confirmed");
});

test("records the social event source when a profile is inspected", async () => {
  const entries = [];
  const guard = createProfileThreatGuard({
    sendBlock: async () => ({ ok: true }),
    onLog: entry => entries.push(entry)
  });
  await guard.inspect({ id, bio: "ordinary profile" }, "", { source: "group-recommendation", eventId: "event-42" });
  assert.equal(entries.at(-1).source, "group-recommendation");
});

test("preview-only mode records a matching domain without sending a block request", async () => {
  let calls = 0;
  const entries = [];
  const guard = createProfileThreatGuard({
    sendBlock: async () => { calls++; return { ok: true }; },
    isPreviewOnly: () => true,
    onLog: entry => entries.push(entry)
  });
  const result = await guard.inspect({ id, displayName: "preview", bio: "hexed.cc" });
  assert.equal(result.action, "preview");
  assert.deepEqual(result.matchedDomains, ["hexed.cc"]);
  assert.equal(calls, 0);
  assert.equal(entries.at(-1).action, "preview");
});


test("whitelisting during second-pass confirmation prevents enforcement", async () => {
  let whitelisted = false;
  let blocks = 0;
  const guard = createProfileThreatGuard({
    sendBlock: async () => { blocks++; },
    isWhitelisted: () => whitelisted,
    confirmProfile: async userId => {
      whitelisted = true;
      return { id: userId, bio: "hexed.cc" };
    },
    isEnabled: () => true,
    isPreviewOnly: () => false
  });
  const result = await guard.inspect({ id, bio: "hexed.cc" });
  assert.equal(result.action, "whitelisted");
  assert.equal(result.reason, "whitelist-exempt-after-confirmation");
  assert.equal(blocks, 0);
});
