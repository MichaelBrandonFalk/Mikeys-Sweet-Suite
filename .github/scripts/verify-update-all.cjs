const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require("node:fs/promises");
const { createServer } = require("node:net");
const { homedir, tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const catalog = require("../../desktop/catalog.json");
const { projectRelease, releaseForApp } = require("../../desktop/releases.cjs");

const windows = process.platform === "win32";
const platform = windows ? "windows" : "linux";
const ids = ["subtitle-converter", "cussbuster2000"];

async function until(check, description, timeout = 90000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(400);
  } while (Date.now() < end);
  throw Error("Timed out waiting for " + description);
}

async function debugPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function connect(port) {
  const target = await until(async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      return (await response.json()).find((item) => item.url.startsWith("file:"));
    } catch {
      return null;
    }
  }, "the Sweet Suite window");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  return {
    close: () => ws.close(),
    evaluate: async (expression) => {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        function onMessage(event) {
          const message = JSON.parse(event.data);
          if (id !== message.id) return;
          ws.removeEventListener("message", onMessage);
          if (message.error || message.result.exceptionDetails) reject(Error(JSON.stringify(message.error || message.result.exceptionDetails)));
          else resolve(message.result.result.value);
        }
        ws.addEventListener("message", onMessage);
        ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
      });
    },
  };
}

async function main() {
  const releases = {};
  const installed = {};
  for (const id of ids) {
    const entry = catalog.find((item) => item.id === id);
    releases[id] = await projectRelease(entry, platform, process.arch);
    assert.ok(releaseForApp(entry, releases[id], platform, process.arch).asset?.sha256, id + " has a verified installer");
    installed[id] = "0.0.1";
  }

  const data = await mkdtemp(path.join(tmpdir(), "suite-queue-test-"));
  const port = await debugPort();
  let child;
  let client;
  try {
    const library = JSON.stringify({ releases, installed, settings: { startup: true, automaticChecks: false } });
    const config = windows ? process.env.APPDATA : (process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"));
    for (const directory of [data, path.join(config, "mikeys-sweet-suite"), path.join(config, "Mikey's Sweet Suite")]) {
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, "library.json"), library);
    }
    child = spawn(process.argv[2], [
      "--remote-debugging-port=" + port, "--user-data-dir=" + data, ...process.argv.slice(3),
    ], { stdio: "inherit" });
    client = await connect(port);
    await until(() => client.evaluate('document.querySelector("#update-all").textContent === "Update All (2)" && !document.querySelector("#update-all").hidden'), "both available updates");
    const startup = await client.evaluate('(async () => window.suite.view())()');
    assert.equal(startup.settings.startup, true);
    assert.doesNotMatch(startup.error, /launch-at-login/);
    await client.evaluate('document.querySelector("#update-all").click()');
    const result = await until(() => client.evaluate(`(() => {
      const value = document.querySelector("#status").textContent;
      return value.startsWith("Queue finished") ? value : null;
    })()`), "Update All", 240000);
    assert.equal(result, "Queue finished. Review any packages marked Ready.");

    const downloads = await client.evaluate('(async () => (await window.suite.scan()).installProgress)()');
    for (const id of ids) {
      const entry = catalog.find((item) => item.id === id);
      const { asset } = releaseForApp(entry, releases[id], platform, process.arch);
      assert.match(downloads[id].label, windows ? /portable download/ : /Ready|verified file is in Downloads/);
      const root = path.join(homedir(), "Downloads", "Sweet Suite");
      const folders = await readdir(root);
      const matching = folders.filter((name) => name.startsWith(id + "-"));
      assert.equal(matching.length, 1);
      const folder = path.join(root, matching[0]);
      const files = (await readdir(folder)).filter((name) => name.endsWith("." + asset.format));
      assert.equal(files.length, 1);
      const hash = createHash("sha256").update(await readFile(path.join(folder, files[0]))).digest("hex");
      assert.equal(hash, asset.sha256);
      console.log(platform, id, downloads[id].label, "checksum verified");
    }
  } finally {
    client?.close();
    if (child?.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    await rm(data, { recursive: true, force: true, maxRetries: 4 });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
