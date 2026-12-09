const { app, BrowserWindow, ipcMain, protocol, shell } = require("electron");
const { readFileSync, writeFileSync, renameSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const catalog = require("./catalog.json");
const { projectRelease, releaseForApp, latestDesktopRelease, newerVersion, selectAsset, versionParts } = require("./releases.cjs");
const { discover } = require("./discovery.cjs");
const { configureStartup } = require("./startup.cjs");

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
let discoveryError = "";
let startupError = "";
let detected = {};
let scanning;
const pageSources = new Set(["s3-organizer", "rally-connect-input-csv-maker-downloads"]);

function saveState() {
  writeFileSync(stateFile + ".tmp", JSON.stringify(state), { mode: 0o600 });
  renameSync(stateFile + ".tmp", stateFile);
}

function view() {
  const entries = catalog.map((entry) => {
    const release = state.releases[entry.id];
    const found = detected[entry.id];
    const tracked = state.installed[entry.id] ?? "";
    const installed = found?.version || tracked;
    const { version: latest, asset } = releaseForApp(entry, release, platform, process.arch, found?.variant);
    const comparable = installed && latest && (!entry.direct || asset || release.assets.length === 0);
    return {
      ...entry,
      icon: entry.icon ? `suite-assets://icons/${entry.icon}` : null,
      latest,
      installed,
      detected: Boolean(found),
      manual: Boolean(tracked),
      download: Boolean(asset),
      update: Boolean(comparable && newerVersion(latest, installed)),
      current: Boolean(comparable && !newerVersion(latest, installed) && !newerVersion(installed, latest)),
    };
  });
  const desktopVersion = app.getVersion();
  return { entries, platform, arch: process.arch, checked: state.checked,
    error: [checkError, discoveryError, startupError].filter(Boolean).join(" "),
    version: desktopVersion, settings: state.settings,
    desktopLatest: state.desktopRelease?.version ?? "",
    desktopUpdate: newerVersion(state.desktopRelease?.version, desktopVersion) };
}

async function scan() {
  if (!scanning && !selfTest) {
    scanning = discover(catalog, platform).then((result) => {
      detected = result;
      discoveryError = "";
    }, () => {
      discoveryError = "Could not read the installed-app inventory.";
    }).finally(() => { scanning = null; });
  }
  await scanning;
  return view();
}

async function refresh() {
  await scan();
  if (checking) return checking;
  if (Date.now() - lastAttempt < 60000) return view();
  lastAttempt = Date.now();
  checking = (async () => {
    const sources = catalog.filter((entry) => entry.repo || pageSources.has(entry.id));
    const [desktop, ...results] = await Promise.allSettled([
      latestDesktopRelease(platform, process.arch),
      ...sources.map(async (entry) => {
        const fresh = await projectRelease(entry, platform, process.arch);
        if (state.releases[entry.id]?.manifest && !fresh?.manifest) throw Error("Manifest unavailable");
        return fresh;
      }),
    ]);
    let failures = 0;
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") {
        state.releases[sources[index].id] = result.value;
      } else {
        failures++;
      }
    }
    if (desktop.status === "fulfilled") state.desktopRelease = desktop.value;
    else failures++;
    if (failures < results.length + 1) state.checked = Date.now();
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
  state = { installed: {}, releases: {}, checked: 0, desktopRelease: null,
    settings: { startup: true, automaticChecks: true } };
  if (!selfTest) {
    try {
      const stored = JSON.parse(readFileSync(stateFile, "utf8"));
      state = { ...state, ...stored, settings: { ...state.settings, ...stored.settings } };
    } catch (error) {
      if (error.code !== "ENOENT") checkError = "The local library could not be read.";
    }
  }
  if (app.isPackaged && !selfTest) {
    try {
      await configureStartup(app, state.settings.startup);
    } catch {
      startupError = "Could not apply the launch-at-login setting.";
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
  handle("suite:scan", scan);
  handle("suite:refresh", () => selfTest ? view() : refresh());
  handle("suite:settings", async (key, enabled) => {
    if (!["startup", "automaticChecks"].includes(key) || typeof enabled !== "boolean") throw Error("Invalid setting");
    if (key === "startup" && app.isPackaged && !selfTest) {
      await configureStartup(app, enabled);
      startupError = "";
    }
    state.settings[key] = enabled;
    if (!selfTest) saveState();
    return view();
  });
  handle("suite:desktop-update", () => {
    if (newerVersion(state.desktopRelease?.version, app.getVersion())) {
      const release = state.desktopRelease;
      const asset = selectAsset({ repo: "Mikeys-Sweet-Suite", direct: true },
        { assets: [release.asset] }, platform, process.arch);
      if (asset) return shell.openExternal(asset.url);
    }
  });
  handle("suite:open", (id, kind) => {
    const entry = findEntry(id);
    if (kind === "site") return shell.openExternal(entry.site);
    if (kind === "download") {
      const { asset } = releaseForApp(entry, state.releases[id], platform, process.arch, detected[id]?.variant);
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
      const settings = await window.suite.settings("automaticChecks", false);
      const startup = await window.suite.settings("startup", false);
      return initial.entries.length === 19 && initial.settings.startup && initial.settings.automaticChecks &&
        !settings.settings.automaticChecks && !startup.settings.startup &&
        updated.entries.find((app) => app.id === entry.id).installed === "0.4.0";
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
