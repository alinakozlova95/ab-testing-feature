"use strict";

globalThis.ABAssignment = (() => {
  const SHARE_TOTAL = 10000;
  const HASH_RANGE = 2 ** 32;
  const utf8 = new TextEncoder();

  function failure(field, code) {
    return { ok: false, error: { field, code } };
  }

  function normalizeId(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function parseShare(value, field) {
    const match = typeof value === "string" && /^([0-9]+)(?:[.,]([0-9]{1,2}))?$/.exec(value.trim());
    if (!match) return failure(field, "invalid-share");

    const points = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
    if (points > SHARE_TOTAL) return failure(field, "share-out-of-range");
    return { ok: true, points };
  }

  function validateSettings(input) {
    const { experimentId, shareA, shareB } = input ?? {};
    const experiment = normalizeId(experimentId);
    if (!experiment) return failure("experimentId", "invalid-id");

    const a = parseShare(shareA, "shareA");
    if (!a.ok) return a;
    const b = parseShare(shareB, "shareB");
    if (!b.ok) return b;
    if (a.points + b.points !== SHARE_TOTAL) return failure("shares", "share-sum");

    return { ok: true, experimentId: experiment, shareA: a.points, shareB: b.points };
  }

  function validateAssignment(input) {
    const userId = normalizeId(input?.userId);
    if (!userId) return failure("userId", "invalid-id");

    const settings = validateSettings(input);
    if (!settings.ok) return settings;
    return { ...settings, userId };
  }

  function encodeKey(experimentId, userId) {
    return utf8.encode(JSON.stringify([experimentId, userId]));
  }

  function rotateLeft(value, bits) {
    return (value << bits) | (value >>> (32 - bits));
  }

  function mixWord(word) {
    const product = Math.imul(word, 0xcc9e2d51);
    return Math.imul(rotateLeft(product, 15), 0x1b873593);
  }

  function murmurHash3(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const blockEnd = bytes.length - bytes.length % 4;
    let hash = 0;

    for (let offset = 0; offset < blockEnd; offset += 4) {
      hash ^= mixWord(view.getUint32(offset, true));
      hash = (Math.imul(rotateLeft(hash, 13), 5) + 0xe6546b64) | 0;
    }

    if (blockEnd < bytes.length) {
      let tail = 0;
      for (let offset = bytes.length - 1; offset >= blockEnd; offset--) {
        tail = (tail << 8) | bytes[offset];
      }
      hash ^= mixWord(tail);
    }

    hash ^= bytes.length;
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    return (hash ^ (hash >>> 16)) >>> 0;
  }

  function assignmentValue(experimentId, userId) {
    const hash = murmurHash3(encodeKey(experimentId, userId));
    return Math.floor(hash * SHARE_TOTAL / HASH_RANGE);
  }

  function groupForValue(value, shareA) {
    return value < shareA ? "A" : "B";
  }

  function groupForUser(experimentId, userId, shareA) {
    return groupForValue(assignmentValue(experimentId, userId), shareA);
  }

  function assign(input) {
    const settings = validateAssignment(input);
    if (!settings.ok) return settings;
    return { ok: true, group: groupForUser(settings.experimentId, settings.userId, settings.shareA) };
  }

  return Object.freeze({
    SHARE_TOTAL,
    validateSettings,
    validateAssignment,
    encodeKey,
    murmurHash3,
    assignmentValue,
    groupForValue,
    groupForUser,
    assign,
  });
})();
