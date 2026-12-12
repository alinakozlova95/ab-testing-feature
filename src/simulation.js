"use strict";

globalThis.ABSimulation = (() => {
  const { SHARE_TOTAL, groupForUser, validateSettings } = globalThis.ABAssignment;
  const SAMPLE_SIZE = 10000;

  function groupStatistics(count, total, target) {
    const actual = count * SHARE_TOTAL / total;
    return {
      count,
      targetPercent: target / 100,
      actualPercent: actual / 100,
      deviationPp: (actual - target) / 100,
    };
  }

  function summarize(countA, countB, targetA, targetB) {
    const total = countA + countB;
    return {
      A: groupStatistics(countA, total, targetA),
      B: groupStatistics(countB, total, targetB),
    };
  }

  function run(input) {
    const settings = validateSettings(input);
    if (!settings.ok) return settings;

    let countA = 0;
    for (let index = 1; index <= SAMPLE_SIZE; index++) {
      const userId = `synthetic-${index}`;
      if (groupForUser(settings.experimentId, userId, settings.shareA) === "A") {
        countA++;
      }
    }

    return {
      ok: true,
      total: SAMPLE_SIZE,
      groups: summarize(countA, SAMPLE_SIZE - countA, settings.shareA, settings.shareB),
    };
  }

  return Object.freeze({ run, summarize });
})();
