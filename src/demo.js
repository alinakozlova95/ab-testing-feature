"use strict";

(() => {
  const { assign } = globalThis.ABAssignment;
  const { run } = globalThis.ABSimulation;
  const byId = id => document.getElementById(id);
  const form = byId("assignment-form");
  const alert = byId("form-error");
  const groupResult = byId("group-result");
  const assignmentContext = byId("assignment-context");
  const simulationContext = byId("simulation-context");
  const distribution = byId("distribution-bar");
  const sampleLabel = simulationContext.textContent;
  const integer = new Intl.NumberFormat("ru-RU");
  const decimal = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero",
  });
  const fields = {
    userId: [byId("user-id")],
    experimentId: [byId("experiment-id")],
    shareA: [byId("share-a")],
    shareB: [byId("share-b")],
    shares: [byId("share-a"), byId("share-b")],
  };
  const shareNames = { shareA: "A", shareB: "B" };
  const messages = {
    "invalid-id": field => field === "userId" ? "Введите идентификатор пользователя." : "Введите идентификатор эксперимента.",
    "invalid-share": field => `Введите долю группы ${shareNames[field]} от 0 до 100, до двух знаков после запятой.`,
    "share-out-of-range": field => `Доля группы ${shareNames[field]} должна быть от 0 до 100%.`,
    "share-sum": () => "Сумма долей A и B должна составлять 100%.",
  };
  const groups = ["A", "B"].map(name => {
    const id = name.toLowerCase();
    return {
      name, count: byId(`count-${id}`), actual: byId(`actual-${id}`),
      deviation: byId(`deviation-${id}`), bar: byId(`distribution-${id}`),
    };
  });

  function values() {
    return Object.fromEntries(new FormData(form));
  }

  function clearError() {
    for (const field of form.querySelectorAll("[aria-invalid]")) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-errormessage");
    }
    alert.hidden = true;
    alert.textContent = "";
  }

  function showError({ field, code }) {
    alert.textContent = messages[code](field);
    alert.hidden = false;
    const inputs = fields[field];
    for (const input of inputs) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-errormessage", alert.id);
    }
    inputs[0].focus();
  }

  function displayGroup(group, inputs) {
    groupResult.textContent = group ?? "—";
    groupResult.dataset.group = group ?? "";
    assignmentContext.hidden = !group;
    assignmentContext.textContent = group
      ? `${inputs.userId.trim()} · ${inputs.experimentId.trim()}`
      : "";
  }

  function displayStatistics(result, inputs) {
    distribution.dataset.ready = String(Boolean(result));
    for (const { name, count, actual, deviation, bar } of groups) {
      const stats = result?.groups[name];
      count.textContent = stats ? integer.format(stats.count) : "—";
      actual.textContent = stats ? `${decimal.format(stats.actualPercent)}%` : "—";
      deviation.textContent = stats ? signed.format(stats.deviationPp) : "—";
      bar.style.flexBasis = `${stats?.actualPercent ?? 0}%`;
    }
    if (result) {
      const { A, B } = result.groups;
      simulationContext.textContent = `${sampleLabel} · ${inputs.experimentId.trim()} · цель ${A.targetPercent}% / ${B.targetPercent}%`;
    } else {
      simulationContext.textContent = sampleLabel;
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    clearError();
    const inputs = values();
    const result = assign(inputs);
    displayGroup(result.group, inputs);
    if (!result.ok) showError(result.error);
  });

  byId("simulate").addEventListener("click", () => {
    clearError();
    const inputs = values();
    const result = run(inputs);
    displayStatistics(result.ok ? result : null, inputs);
    if (!result.ok) showError(result.error);
  });
})();
