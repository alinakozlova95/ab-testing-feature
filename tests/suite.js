"use strict";

(() => {
  const tests = [];
  const inBrowser = typeof document !== "undefined";
  const standardInput = { userId: "synthetic-42", experimentId: "demo-1", shareA: "30", shareB: "70" };
  const core = globalThis.ABAssignment;
  const simulation = globalThis.ABSimulation;

  function test(name, run) {
    tests.push({ name, run });
  }

  function equal(actual, expected) {
    if (!Object.is(actual, expected)) {
      throw new Error(`Ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(actual)}`);
    }
  }

  function expectError(result, field, code) {
    equal(result.ok, false);
    equal(result.error.field, field);
    equal(result.error.code, code);
    equal(result.group, undefined);
  }

  if (inBrowser) {
    test("Тестовая страница открыта как локальный файл", () => {
      equal(location.protocol, "file:");
    });
  }

  test("FR-01/02 — сохранение внутренних символов и регистра", () => {
    const normalized = core.validateAssignment({
      ...standardInput, userId: "  Учебный  01  ", experimentId: "\t Demo-1  ",
    });
    equal(normalized.ok, true);
    equal(normalized.userId, "Учебный  01");
    equal(normalized.experimentId, "Demo-1");
  });

  test("FR-06 — отсутствующие, нестроковые и пустые идентификаторы", () => {
    for (const value of [undefined, null, 42, "", " \t\n "]) {
      expectError(core.validateAssignment({ ...standardInput, userId: value }), "userId", "invalid-id");
      expectError(core.validateAssignment({ ...standardInput, experimentId: value }), "experimentId", "invalid-id");
      expectError(core.validateSettings({ ...standardInput, experimentId: value }), "experimentId", "invalid-id");
    }
  });

  test("FR-03 — целые числа и эквивалентные десятичные записи", () => {
    for (const [shareA, shareB, expected] of [
      ["30,25", "69.75", 3025],
      ["30.25", "69,75", 3025],
      [" 030.2 ", "69,80", 3020],
      ["30", "70", 3000],
      ["0", "100", 0],
      ["100.00", "0,00", 10000],
    ]) {
      const settings = core.validateSettings({ ...standardInput, shareA, shareB });
      equal(settings.ok, true);
      equal(settings.shareA, expected);
      equal(settings.shareB, 10000 - expected);
    }
  });

  test("FR-06 — формат и диапазон проверяются для обеих долей", () => {
    for (const field of ["shareA", "shareB"]) {
      for (const value of [undefined, "", "-1", "1e2", "NaN", "Infinity", "33.333", "2.", ".5", "1, 0"]) {
        expectError(core.validateSettings({ ...standardInput, [field]: value }), field, "invalid-share");
      }
      for (const value of ["101", "100,01"]) {
        expectError(core.validateSettings({ ...standardInput, [field]: value }), field, "share-out-of-range");
      }
    }
  });

  test("FR-03/06 — сумма проверяется точно в сотых долях", () => {
    expectError(core.validateSettings({ ...standardInput, shareA: "60", shareB: "39,99" }), "shares", "share-sum");
    expectError(core.validateSettings({ ...standardInput, shareA: "60", shareB: "40.01" }), "shares", "share-sum");
  });

  test("FR-04 — три контрольных хэша MurmurHash3 x86_32", () => {
    const utf8 = new TextEncoder();
    for (const [value, hash] of [["", 0x00000000], ["foo", 0xf6a5c420], ["hello", 0x248bfa47]]) {
      equal(core.murmurHash3(utf8.encode(value)), hash);
    }
    return "Пустая строка, foo и hello совпали с эталоном";
  });

  test("FR-04 — шесть независимых векторов JSON, UTF-8, хэша и порога", () => {
    const decode = new TextDecoder();
    // Векторы получены командой node tests/reference-vectors.js.
    const vectors = [
      ["demo-1", "Учебный-01", "[\"demo-1\",\"Учебный-01\"]", 0x26fe3f7f, 1523],
      ["demo|\"1", "synthetic,|42", "[\"demo|\\\"1\",\"synthetic,|42\"]", 0xf7003c97, 9648],
      ["demo|a", "synthetic-1", "[\"demo|a\",\"synthetic-1\"]", 0x110c2641, 665],
      ["demo", "a|synthetic-1", "[\"demo\",\"a|synthetic-1\"]", 0xe511348c, 8947],
      ["demo-2", "synthetic-é", "[\"demo-2\",\"synthetic-é\"]", 0x6bcd3a17, 4211],
      ["demo-2", "synthetic-é", "[\"demo-2\",\"synthetic-é\"]", 0xd3534328, 8254],
    ];
    for (const [experiment, user, key, hash, bucket] of vectors) {
      const encoded = core.encodeKey(experiment, user);
      equal(decode.decode(encoded), key);
      equal(core.murmurHash3(encoded), hash);
      equal(core.assignmentValue(experiment, user), bucket);
    }
    return "Совпали 6 сериализаций, хэшей и значений назначения";
  });

  test("FR-01/03 — нормализация входа сохраняет назначение группы", () => {
    const first = core.assign({ ...standardInput, userId: "  Учебный-01  ", shareA: "30,25", shareB: "69.75" });
    const second = core.assign({ ...standardInput, userId: "Учебный-01", shareA: "30.25", shareB: "69,75" });
    equal(first.group, "A");
    equal(second.group, first.group);
    return "Обе записи дали группу A";
  });

  test("FR-03 — назначение при долях 0% и 100%", () => {
    for (const [experimentId, userId] of [["demo-1", "synthetic-42"], ["demo-2", "synthetic-1"], ["demo-1", "Учебный-01"]]) {
      equal(core.assign({ experimentId, userId, shareA: "0", shareB: "100" }).group, "B");
      equal(core.assign({ experimentId, userId, shareA: "100", shareB: "0" }).group, "A");
    }
    return "3 пары дали B при 0% A и A при 100% A";
  });

  test("FR-04 — строгое сравнение на границе порога", () => {
    equal(core.groupForValue(2999, 3000), "A");
    equal(core.groupForValue(3000, 3000), "B");
    equal(core.groupForValue(3001, 3000), "B");
    equal(core.groupForValue(0, 0), "B");
    equal(core.groupForValue(0, 1), "A");
    equal(core.groupForValue(9999, 9999), "B");
    equal(core.groupForValue(9999, 10000), "A");
    return "2999 / 3000 / 3001 → A / B / B";
  });

  test("FR-04 — переходы при 30% → 60% → 30% на той же выборке", () => {
    let moved = 0;
    for (let index = 1; index <= 10000; index++) {
      const input = { ...standardInput, userId: `synthetic-${index}` };
      const value = core.assignmentValue(input.experimentId, input.userId);
      const initialGroup = core.assign(input).group;
      const newGroup = core.assign({ ...input, shareA: "60", shareB: "40" }).group;
      const returnedGroup = core.assign(input).group;
      if (value >= 3000 && value < 6000) {
        equal(initialGroup, "B");
        equal(newGroup, "A");
        moved++;
      } else {
        equal(newGroup, initialGroup);
      }
      equal(returnedGroup, initialGroup);
    }
    if (moved === 0) throw new Error("Выборка не затронула диапазон перехода");
    return `${moved} переходов B → A → B, вне диапазона переходов нет`;
  });

  test("FR-04 — назначение работает при запрете Math.random()", () => {
    const original = Math.random;
    try {
      Math.random = () => { throw new Error("Math.random вызван"); };
      equal(core.assign(standardInput).ok, true);
    } finally {
      Math.random = original;
    }
  });

  test("FR-05 — повторяемость одиночного назначения", () => {
    const first = core.assign(standardInput);
    equal(first.ok, true);
    for (let run = 0; run < 10; run++) {
      equal(core.assign(standardInput).group, first.group);
    }
    return `11 вызовов дали группу ${first.group}`;
  });

  test("FR-01/07 — обе группы представлены, счётчики повторяемы", () => {
    const input = { experimentId: "demo-1", shareA: "50", shareB: "50" };
    const result = simulation.run(input);
    const repeated = simulation.run(input);
    equal(result.total, 10000);
    equal(result.groups.A.count + result.groups.B.count, 10000);
    if (!result.groups.A.count || !result.groups.B.count) throw new Error("Одна из групп пуста");
    equal(repeated.groups.A.count, result.groups.A.count);
    equal(repeated.groups.B.count, result.groups.B.count);
    return `A: ${result.groups.A.count}, B: ${result.groups.B.count}; повтор совпал`;
  });

  test("FR-02 — одна выборка даёт разные назначения в двух экспериментах", () => {
    let different = 0;
    for (let index = 1; index <= 10000; index++) {
      const userId = `synthetic-${index}`;
      const first = core.assign({ userId, experimentId: "demo-1", shareA: "50", shareB: "50" });
      const second = core.assign({ userId, experimentId: "demo-2", shareA: "50", shareB: "50" });
      equal(first.ok && second.ok, true);
      if (first.group !== second.group) different++;
    }
    if (!different) throw new Error("Назначения в экспериментах совпали для всей выборки");
    return `${different} из 10000 пользователей получили разные группы`;
  });

  test("FR-07 — расчёт долей и отклонений по счётчикам 3025 и 6975", () => {
    const { A, B } = simulation.summarize(3025, 6975, 3000, 7000);
    equal(A.count, 3025);
    equal(B.count, 6975);
    equal(A.actualPercent, 30.25);
    equal(B.actualPercent, 69.75);
    equal(A.deviationPp, 0.25);
    equal(B.deviationPp, -0.25);
    return "30,25% / 69,75%, отклонения +0,25 / −0,25 п. п.";
  });

  test("FR-07 — точные результаты моделирования при крайних долях", () => {
    for (const [shareA, shareB, countA, countB] of [["0", "100", 0, 10000], ["100", "0", 10000, 0]]) {
      const { total, groups } = simulation.run({ experimentId: "demo-1", shareA, shareB });
      equal(total, 10000);
      equal(groups.A.count, countA);
      equal(groups.B.count, countB);
      equal(groups.A.deviationPp, 0);
      equal(groups.B.deviationPp, 0);
    }
    return "0 / 10000 и 10000 / 0, все отклонения нулевые";
  });

  test("FR-06 — обе операции возвращают ошибку ввода без результата", () => {
    for (const use of [core.assign, simulation.run]) {
      for (const [field, value, code] of [
        ["experimentId", undefined, "invalid-id"],
        ["shareA", "", "invalid-share"],
        ["shareA", "-1", "invalid-share"],
        ["shareA", "101", "share-out-of-range"],
        ["shareB", "1e2", "invalid-share"],
        ["shareB", "NaN", "invalid-share"],
        ["shareB", "Infinity", "invalid-share"],
        ["shareB", "33.333", "invalid-share"],
      ]) {
        const result = use({ ...standardInput, [field]: value });
        expectError(result, field, code);
        equal(result.groups, undefined);
      }
      const result = use({ ...standardInput, shareA: "60", shareB: "39,99" });
      expectError(result, "shares", "share-sum");
      equal(result.groups, undefined);
    }
  });

  for (const experimentId of ["demo-1", "demo-2"]) {
    for (const [shareA, shareB] of [["50", "50"], ["30", "70"], ["90", "10"]]) {
      test(`FR-07 — ${experimentId}, доли ${shareA}% / ${shareB}%`, () => {
        const input = { experimentId, shareA, shareB };
        const first = simulation.run(input);
        const second = simulation.run(input);
        equal(first.ok, true);
        equal(first.total, 10000);
        equal(first.groups.A.count + first.groups.B.count, 10000);
        equal(JSON.stringify(second), JSON.stringify(first));

        for (const [group, share] of [["A", shareA], ["B", shareB]]) {
          const stats = first.groups[group];
          equal(stats.actualPercent, stats.count / 100);
          equal(stats.deviationPp, (stats.count - Number(share) * 100) / 100);
          if (Math.abs(stats.deviationPp) > 2) throw new Error(`Отклонение группы ${group} больше 2 п. п.`);
        }
        const { A, B } = first.groups;
        return `A: ${A.count}, B: ${B.count}; отклонения ${A.deviationPp.toFixed(2)} / ${B.deviationPp.toFixed(2)} п. п.; повтор совпал`;
      });
    }
  }

  const results = tests.map(({ name, run }) => {
    try {
      return { name, passed: true, detail: run() ?? "" };
    } catch (error) {
      return { name, passed: false, detail: error.message };
    }
  });
  const passed = results.filter(result => result.passed).length;
  globalThis.ABTestReport = { passed, failed: results.length - passed, results };

  if (!inBrowser) {
    console.log(JSON.stringify(globalThis.ABTestReport, null, 2));
    if (globalThis.ABTestReport.failed) process.exitCode = 1;
    return;
  }

  const list = document.getElementById("test-results");
  for (const result of results) {
    const item = document.createElement("li");
    item.textContent = `${result.passed ? "Пройдено" : "Сбой"} — ${result.name}${result.detail ? `. ${result.detail}` : ""}`;
    list.append(item);
  }
  document.getElementById("test-summary").textContent =
    `Пройдено ${passed} из ${results.length}. Сбоев: ${results.length - passed}.`;
})();
