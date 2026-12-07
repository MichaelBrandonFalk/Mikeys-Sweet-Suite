const { app, BrowserWindow, ipcMain, protocol, shell } = require("electron");
const { readFileSync, writeFileSync, renameSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const catalog = require("./catalog.json");
const { latestRelease, newerVersion, selectAsset, versionParts } = require("./releases.cjs");

const platform = { darwin: "mac", win32: "windows", linux: "linux" }[process.platform];
const selfTest = process.argv.includes("--self-test");
const bundledAssets = app.isPackaged ? path.join(process.resourcesPath, "suite-assets") : path.join(__dirname, "../assets");
const assets = new Map(catalog.filter((entry) => entry.icon).map(({ icon }) => [
  `suite-assets://icons/${icon}`, path.join(bundledAssets, "icons", icon),
]));
assets.set("suite-assets://icons/sweet-suite.png", path.join(bundledAssets, "icons", "sweet-suite.png"));
protocol.registerSchemesAsPrivileged([{ scheme: "suite-assets", privileges: { standard: true, secure: true } }]);

let window;
let state;
let stateFile;
let checking;
let lastAttempt = 0;
let checkError = "";

function saveState() {
  writeFileSync(stateFile + ".tmp", JSON.stringify(state), { mode: 0o600 });
  renameSync(stateFile + ".tmp", stateFile);
}

function view() {
  const entries = catalog.map((entry) => {
    const release = state.releases[entry.id];
    const installed = state.installed[entry.id] ?? "";
    return {
      ...entry,
      icon: entry.icon ? `suite-assets://icons/${entry.icon}` : null,
      latest: release?.version ?? "",
      installed,
      download: Boolean(selectAsset(entry, release, platform, process.arch)),
      update: Boolean(installed && newerVersion(release?.version, installed)),
    };
  });
  return { entries, platform, arch: process.arch, checked: state.checked, error: checkError, version: app.getVersion() };
}

async function refresh() {
  if (checking) return checking;
  if (Date.now() - lastAttempt < 60000) return view();
  lastAttempt = Date.now();
  checking = (async () => {
    const sources = catalog.filter((entry) => entry.repo);
    const results = await Promise.allSettled(sources.map(({ repo }) => latestRelease(repo)));
    let failures = 0;
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") {
        state.releases[sources[index].id] = result.value;
      } else {
        failures++;
      }
    }
    if (failures < results.length) state.checked = Date.now();
    checkError = failures ? `Could not refresh ${failures} release sources. Showing last known versions where available.` : "";
    saveState();
    return view();
  })();
  try {
    return await checking;
  } finally {
    checking = null;
  }
}

function handle(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw Error("Unrecognized app window");
    }
    return callback(...args);
  });
}

function findEntry(id) {
  const entry = catalog.find((candidate) => candidate.id === id);
  if (!entry) throw Error("Unknown app");
  return entry;
}

async function launch() {
  stateFile = path.join(app.getPath("userData"), "library.json");
  state = { installed: {}, releases: {}, checked: 0 };
  if (!selfTest) {
    try {
      const stored = JSON.parse(readFileSync(stateFile, "utf8"));
      state = { ...state, ...stored };
    } catch (error) {
      if (error.code !== "ENOENT") checkError = "The local library could not be read.";
    }
  }
  protocol.handle("suite-assets", (request) => {
    const file = assets.get(request.url);
    if (!file) return new Response(null, { status: 404 });
    return new Response(readFileSync(file), {
      headers: { "Content-Type": file.endsWith(".svg") ? "image/svg+xml" : "image/png" },
    });
  });
  handle("suite:view", () => view());
  handle("suite:refresh", () => selfTest ? view() : refresh());
  handle("suite:open", (id, kind) => {
    const entry = findEntry(id);
    if (kind === "site") return shell.openExternal(entry.site);
    if (kind === "download") {
      const asset = selectAsset(entry, state.releases[id], platform, process.arch);
      return shell.openExternal(asset?.url ?? entry.site);
    }
    throw Error("Unknown action");
  });
  handle("suite:installed", (id, version) => {
    const entry = findEntry(id);
    if (!entry.platforms.includes(platform) || typeof version !== "string" ||
        (version && !versionParts(version))) throw Error("Enter a version such as 1.2.0.");
    if (version) state.installed[id] = version;
    else delete state.installed[id];
    if (!selfTest) saveState();
    return view();
  });
  await openWindow();
}

async function openWindow() {
  window = new BrowserWindow({
    width: 1100, height: 760, minWidth: 660, minHeight: 480, show: !selfTest,
    backgroundColor: "#edf6f2",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  await window.loadURL(pathToFileURL(path.join(__dirname, "ui/index.html")).href);
  if (selfTest) {
    const passed = await window.webContents.executeJavaScript(`(async () => {
      const initial = await window.suite.view();
      const entry = initial.entries.find((app) => app.id === "little-brain");
      const updated = await window.suite.installed(entry.id, "0.4.0");
      return initial.entries.length === 19 && updated.entries.find((app) => app.id === entry.id).installed === "0.4.0";
    })()`);
    console.log(passed ? "Sweet Suite packaged smoke test passed" : "Sweet Suite smoke test failed");
    app.exit(passed ? 0 : 1);
  }
}

if (!selfTest && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(launch).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
app.on("window-all-closed", () => app.quit());
