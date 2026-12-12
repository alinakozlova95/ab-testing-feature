import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const profile = realpathSync(mkdtempSync(join(root, "tests", ".browser-profile-")));
const edge = process.argv[2] ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const browser = spawn(edge, [
  "--headless=new",
  "--remote-debugging-pipe",
  "--disable-background-networking",
  "--disable-component-update",
  "--no-first-run",
  `--user-data-dir=${profile}`,
], { cwd: root, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true });

const requests = new Set();
const pending = new Map();
let sequence = 0;
let buffer = "";
let diagnostics = "";
let browserError;

browser.stderr.setEncoding("utf8").on("data", chunk => {
  diagnostics = (diagnostics + chunk).slice(-2000);
});
browser.on("error", error => {
  browserError = error;
  for (const { reject } of pending.values()) reject(error);
});
const exited = new Promise(resolve => browser.once("close", resolve));
browser.stdio[3].on("error", error => {
  browserError = error;
  for (const { reject } of pending.values()) reject(error);
});
browser.stdio[4].setEncoding("utf8").on("data", chunk => {
  buffer += chunk;
  let end = buffer.indexOf("\0");
  while (end !== -1) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    const waiter = pending.get(message.id);
    if (waiter) {
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    }
    if (message.method === "Network.requestWillBeSent") {
      requests.add(message.params.request.url);
    }
    end = buffer.indexOf("\0");
  }
});

function command(method, params = {}, sessionId) {
  if (browserError) return Promise.reject(browserError);
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Edge: ${method} не ответил. ${diagnostics}`));
    }, 8000);
    pending.set(id, {
      resolve: result => finish(resolve, result),
      reject: error => finish(reject, error),
    });
    function finish(callback, value) {
      clearTimeout(timer);
      pending.delete(id);
      callback(value);
    }
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}

async function evaluate(sessionId, expression) {
  const result = await command("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? expression);
  return result.result.value;
}

async function waitFor(sessionId, expression) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const result = await evaluate(sessionId, expression);
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Страница не подтвердила состояние: ${expression}`);
}

async function openLocalFile(sessionId, ...segments) {
  const url = pathToFileURL(join(root, ...segments)).href;
  const navigation = await command("Page.navigate", { url }, sessionId);
  assert.equal(navigation.errorText, undefined);
  await waitFor(sessionId, `location.href === ${JSON.stringify(url)} && document.readyState === "complete"`);
  assert.equal(await evaluate(sessionId, "navigator.onLine"), false);
}

async function exerciseDemo(sessionId) {
  await openLocalFile(sessionId, "index.html");
  const notes = [];
  const run = script => evaluate(sessionId, `(() => {
    const element = id => document.getElementById(id);
    const text = id => element(id).textContent.trim().replace(/\\s+/g, " ");
    const submit = () => document.querySelector("button[type=submit]").click();
    const simulate = () => element("simulate").click();
    const error = () => element("form-error").hidden ? "" : text("form-error");
    const statistics = () => ["count-a", "count-b", "actual-a", "actual-b", "deviation-a", "deviation-b"].map(text);
    ${script}
  })()`);

  const first = await run(`
    element("experiment-id").value = "demo-1";
    element("user-id").value = "synthetic-42";
    element("share-a").value = "30";
    element("share-b").value = "70";
    submit();
    return {
      labels: [...document.querySelectorAll("form label")].map(label => label.textContent.trim()),
      group: text("group-result"),
      error: error(),
    };
  `);
  assert.deepEqual(first.labels, ["Идентификатор эксперимента", "Идентификатор пользователя", "Группа A", "Группа B"]);
  assert.equal(first.error, "");
  assert.equal(first.group, "B");
  notes.push({ name: "Одиночное назначение офлайн", labels: first.labels, group: first.group });

  const model = await run(`
    element("user-id").value = "";
    simulate();
    return { statistics: statistics(), error: error() };
  `);
  assert.equal(model.error, "");
  assert.deepEqual(model.statistics, ["2 984", "7 016", "29,84%", "70,16%", "-0,16", "+0,16"]);
  notes.push({ name: "Моделирование с пустым полем пользователя", statistics: model.statistics });

  const badAssignment = await run(`
    element("user-id").value = "synthetic-42";
    element("share-b").value = "69,99";
    submit();
    return { alert: error(), group: text("group-result"), focused: document.activeElement.id };
  `);
  assert.deepEqual(badAssignment, {
    alert: "Сумма долей A и B должна составлять 100%.", group: "—", focused: "share-a",
  });
  const fixedAssignment = await run(`
    element("share-b").value = "70";
    submit();
    return { alert: error(), group: text("group-result") };
  `);
  assert.deepEqual(fixedAssignment, { alert: "", group: "B" });
  notes.push({ name: "Ошибка и повтор одиночного назначения", invalid: badAssignment, corrected: fixedAssignment });

  const badSimulation = await run(`
    element("share-b").value = "69,99";
    simulate();
    return { alert: error(), statistics: statistics() };
  `);
  assert.equal(badSimulation.alert, badAssignment.alert);
  assert.deepEqual(badSimulation.statistics, ["—", "—", "—", "—", "—", "—"]);
  const fixedSimulation = await run(`
    element("share-b").value = "70";
    simulate();
    return { alert: error(), statistics: statistics() };
  `);
  assert.deepEqual(fixedSimulation, { alert: "", statistics: model.statistics });
  notes.push({ name: "Ошибка и повтор моделирования", invalid: badSimulation, corrected: fixedSimulation });

  await evaluate(sessionId, 'document.documentElement.dataset.beforeReload = "yes"');
  await command("Page.reload", { ignoreCache: true }, sessionId);
  await waitFor(sessionId, 'document.readyState === "complete" && !document.documentElement.dataset.beforeReload');
  assert.equal(await evaluate(sessionId, "navigator.onLine"), false);
  const afterReload = await run(`
    element("experiment-id").value = "demo-1";
    element("user-id").value = "synthetic-42";
    element("share-a").value = "30";
    element("share-b").value = "70";
    submit();
    return { group: text("group-result"), error: error() };
  `);
  assert.deepEqual(afterReload, { group: first.group, error: "" });
  notes.push({ name: "Повтор назначения после перезагрузки офлайн", before: first.group, after: afterReload.group });

  await command("Emulation.setDeviceMetricsOverride", {
    width: 375, height: 812, deviceScaleFactor: 1, mobile: true,
  }, sessionId);
  const mobile = await run(`
    return {
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      singleColumn: document.querySelector(".results").getBoundingClientRect().top >
        document.querySelector(".setup").getBoundingClientRect().bottom,
    };
  `);
  assert.deepEqual(mobile, { width: 375, scrollWidth: 375, singleColumn: true });
  notes.push({ name: "Узкий экран без горизонтальной прокрутки", ...mobile });
  return notes;
}

try {
  const browserVersion = await command("Browser.getVersion");
  const { targetId } = await command("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });
  await command("Network.enable", {}, sessionId);
  await command("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  }, sessionId);

  await openLocalFile(sessionId, "tests", "index.html");
  const suite = await waitFor(sessionId, "globalThis.ABTestReport");
  assert.equal(await evaluate(sessionId, "document.querySelectorAll('#test-results li').length"), suite.results.length);
  assert.equal(suite.failed, 0);

  const demo = await exerciseDemo(sessionId);
  const externalRequests = [...requests].filter(request => /^https?:/.test(request));
  assert.deepEqual(externalRequests, []);
  console.log(JSON.stringify({ browser: browserVersion.product, offline: true, externalRequests, suite, demo }, null, 2));
} finally {
  if (browser.exitCode === null && !browserError) {
    try {
      await command("Browser.close");
    } catch {
      browser.kill();
    }
  }
  await exited;
  const inside = relative(root, profile);
  assert.ok(inside.startsWith(`tests${sep}.browser-profile-`) && !isAbsolute(inside));
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
