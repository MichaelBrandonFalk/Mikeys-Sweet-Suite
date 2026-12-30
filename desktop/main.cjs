const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, protocol, shell } = require("electron");
const { readFileSync, writeFileSync, renameSync, unlinkSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { access, mkdir, mkdtemp, rm } = require("node:fs/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const catalog = require("./catalog.json");
const { platforms: platformNames, platformLabel } = require("./catalog-labels.cjs");
const { releaseSources, projectRelease, releaseForApp, latestDesktopRelease, newerVersion, selectAsset, versionParts } = require("./releases.cjs");
const { discover } = require("./discovery.cjs");
const { configureStartup, startsInBackground, backgroundFlag } = require("./startup.cjs");
const { downloadVerified, markInternetDownload, linuxDesktopFile, versionedFilename,
  installLinuxDeb, installMacRelease } = require("./install.cjs");
const { prepareMacUpdate, startMacUpdate } = require("./self-update.cjs");
const exec = promisify(execFile);

const platform = { darwin: "mac", win32: "windows", linux: "linux" }[process.platform];
const selfTest = process.argv.includes("--self-test");
const bundledAssets = app.isPackaged ? path.join(process.resourcesPath, "suite-assets") : path.join(__dirname, "../assets");
const assets = new Map([...new Set(catalog.map((entry) => entry.icon ?? "github-link.svg"))].map((icon) => [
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
let installing = false;
let selfUpdating = false;
let selfUpdateProgress = "";
let selfUpdateStatus = "";
const installProgress = {};
const pendingInstallVersions = new Map();
let tray;
let timer;
let quitting = false;
let opening;
let ready = false;
let showRequested = false;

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
    const comparable = installed && latest && (!entry.direct || asset || release.assets?.length === 0);
    return {
      ...entry,
      icon: `suite-assets://icons/${entry.icon ?? "github-link.svg"}`,
      platformLabels: entry.platforms.map((platform) => platformLabel(entry, platform)),
      latest,
      installed,
      detected: Boolean(found),
      manual: Boolean(tracked),
      download: Boolean(asset),
      canInstall: Boolean(asset?.sha256),
      canLaunch: Boolean(found?.launchPath || found?.desktopFile),
      update: Boolean(comparable && newerVersion(latest, installed)),
      current: Boolean(comparable && !newerVersion(latest, installed) && !newerVersion(installed, latest)),
    };
  });
  const desktopVersion = app.getVersion();
  return { entries, platform, platformName: platformNames[platform], arch: process.arch, checked: state.checked, installing, installProgress,
    canSelfUpdate: platform === "mac" && app.isPackaged,
    selfUpdating, selfUpdateProgress, selfUpdateStatus,
    error: [checkError, discoveryError, startupError].filter(Boolean).join(" "),
    version: desktopVersion, settings: state.settings,
    desktopLatest: state.desktopRelease?.version ?? "",
    desktopUpdate: newerVersion(state.desktopRelease?.version, desktopVersion) };
}

async function scan() {
  if (!scanning && !selfTest) {
    scanning = discover(catalog, platform).then(async (result) => {
      if (platform === "linux") {
        await Promise.all(Object.values(result).map(async (record) => {
          record.desktopFile = await linuxDesktopFile(record.packageName).catch(() => "");
        }));
      }
      detected = result;
      for (const [id, expected] of pendingInstallVersions) {
        const current = detected[id]?.version;
        if (current && !newerVersion(expected, current)) {
          pendingInstallVersions.delete(id);
          reportInstall(id, `Installed ${current}`);
        }
      }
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
    const sources = releaseSources(catalog);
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

function publishState() {
  const current = view();
  if (window && !window.isDestroyed()) window.webContents.send("suite:state", current);
  if (!tray) return;
  const count = current.entries.filter((entry) => entry.update).length + Number(current.desktopUpdate);
  const label = count === 1 ? "1 update available" : `${count} updates available`;
  tray.setToolTip(count ? "Sweet Suite: " + label : "Mikey's Sweet Suite");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Sweet Suite", click: requestWindow },
    { label: "Check for updates", click: checkInBackground },
    ...(count ? [{ label, enabled: false }] : []),
    { type: "separator" },
    { label: "Quit Sweet Suite", click: () => app.quit() },
  ]));
}

async function checkInBackground() {
  try {
    await refresh();
  } catch {
    checkError = "Could not check for updates. Try again later.";
  }
  if (!quitting) publishState();
}

function scheduleChecks() {
  clearInterval(timer);
  if (state.settings.automaticChecks && !selfTest) {
    timer = setInterval(checkInBackground, 6 * 60 * 60 * 1000);
    void checkInBackground();
  }
}

function requestWindow() {
  showRequested = true;
  if (!ready || quitting) return;
  void showWindow().catch((error) => console.error(error));
}

async function showWindow() {
  if (opening) return opening;
  opening = (async () => {
    if (!window || window.isDestroyed()) await openWindow();
    if (quitting || !window || window.isDestroyed()) return;
    if (app.dock) await app.dock.show();
    window.setSkipTaskbar(false);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  })();
  try {
    await opening;
  } finally {
    opening = undefined;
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

async function openPath(file) {
  const error = await shell.openPath(file);
  if (error) throw Error(error);
}

async function launchApp(id) {
  await scan();
  const found = detected[id];
  if (found?.launchPath) {
    await access(found.launchPath);
    return openPath(found.launchPath);
  }
  const desktopFile = found?.desktopFile;
  if (!desktopFile) throw Error("No launcher was found for this installation.");
  await exec("/usr/bin/gtk-launch", [path.basename(desktopFile, ".desktop")], { timeout: 10000 });
}

async function installApp(entry) {
  let directory;
  let keepFile = false;
  try {
    await scan();
    const installed = detected[entry.id];
    const { asset, version } = releaseForApp(entry, state.releases[entry.id], platform, process.arch, installed?.variant);
    if (!asset?.sha256) throw Error("A verified installer is unavailable. Check for updates or open the project site.");
    if (installed?.version && newerVersion(installed.version, version)) throw Error("A newer version is already installed.");
    const downloads = path.join(app.getPath("downloads"), "Sweet Suite");
    await mkdir(downloads, { recursive: true });
    directory = await mkdtemp(path.join(downloads, entry.id + "-"));
    const file = path.join(directory, versionedFilename(asset, version));
    reportInstall(entry.id, "Downloading", 0, 0);
    await downloadVerified(asset, file, (received, total, label = "Downloading") =>
      reportInstall(entry.id, label, received, total));
    reportInstall(entry.id, "Verifying package");
    await markInternetDownload(file, platform);
    keepFile = true;
    if (platform === "mac" && ["zip", "dmg", "tar.gz"].includes(asset.format)) {
      reportInstall(entry.id, "Installing in Applications");
      await installMacRelease(file, entry, version, installed);
      return "Installed in Applications · macOS may ask for approval on first open";
    }
    if (platform === "linux" && asset.format === "deb") {
      reportInstall(entry.id, "Installing · approve the administrator prompt if shown");
      if (await installLinuxDeb(file)) {
        await scan();
        const current = detected[entry.id]?.version;
        if (!current || newerVersion(version, current)) {
          throw Error(`APT completed, but Sweet Suite could not confirm ${entry.name} ${version} is installed.`);
        }
        return `Installed ${current}`;
      }
    }
    if (["exe", "msi", "deb", "pkg"].includes(asset.format)) {
      reportInstall(entry.id, "Opening system installer");
      try {
        await openPath(file);
        pendingInstallVersions.set(entry.id, version);
        return platform === "mac" ? "Ready · finish in the system window and move the app to Applications if prompted"
          : "Ready · finish in the system installer";
      } catch {
        shell.showItemInFolder(file);
        return "The system did not open the package. The verified file is in Downloads.";
      }
    }
    shell.showItemInFolder(file);
    return `Verified ${entry.name} ${version}. The portable download is in Downloads.`;
  } finally {
    if (directory && !keepFile) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

function reportInstall(id, label, received, total) {
  installProgress[id] = { label, received, total };
  if (window && !window.isDestroyed()) window.webContents.send("suite:progress", id, installProgress[id]);
}

async function runInstallQueue(id) {
  if (selfTest || installing || selfUpdating) throw Error("Installation is unavailable right now.");
  installing = true;
  try {
    await scan();
    const entries = id ? [findEntry(id)] : view().entries.filter((entry) => entry.update && entry.canInstall);
    if (!entries.length) return "No verified app updates are available.";
    for (const entry of entries) {
      pendingInstallVersions.delete(entry.id);
      reportInstall(entry.id, "Queued");
    }
    publishState();
    let failed = 0;
    for (const entry of entries) {
      try {
        reportInstall(entry.id, await installApp(entry));
      } catch (error) {
        failed++;
        reportInstall(entry.id, "Failed · " + error.message);
      }
      publishState();
    }
    await scan();
    if (failed) return `Queue finished with ${failed} failed. See the app status for details.`;
    return entries.some((entry) => installProgress[entry.id]?.label.startsWith("Ready"))
      ? "Queue finished. Review any packages marked Ready." : "Queue finished. See the app status for details.";
  } finally {
    installing = false;
    publishState();
  }
}

async function launch() {
  const background = startsInBackground();
  if (background) app.dock?.hide();
  stateFile = path.join(app.getPath("userData"), "library.json");
  const updateStatusFile = path.join(app.getPath("userData"), "self-update-status");
  if (!selfTest) {
    try {
      selfUpdateStatus = readFileSync(updateStatusFile, "utf8").trim();
      unlinkSync(updateStatusFile);
    } catch (error) {
      if (error.code !== "ENOENT") console.error(error);
    }
  }
  state = { installed: {}, releases: {}, checked: 0, desktopRelease: null,
    settings: { startup: true, automaticChecks: true } };
  if (selfTest) {
    const gracenote = catalog.find((entry) => entry.id === "gracenote-episode-lookup");
    if (!releaseSources(catalog).includes(gracenote)) throw Error("Gracenote is missing from the update scan");
    state.releases[gracenote.id] = await projectRelease(gracenote, platform, process.arch, async () => Response.json({
      schemaVersion: 1, appId: gracenote.id, name: gracenote.name, downloads: [{
        version: "2.0.3", os: "macos", arch: "arm64", format: "zip", sha256: "a".repeat(64),
        url: "https://github.com/MichaelBrandonFalk/Gracenote-Lookup-Episodes/releases/download/v2.0.3/Gracenote_Episode_Lookup_v2.0.3_macOS_arm64.zip",
      }],
    }));
  }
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
    } catch (error) {
      startupError = error.message.startsWith("Move Sweet Suite") ? error.message :
        "Could not apply the launch-at-login setting.";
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
  handle("suite:refresh", async () => {
    if (selfTest) return view();
    await checkInBackground();
    return view();
  });
  handle("suite:settings", async (key, enabled) => {
    if (!["startup", "automaticChecks"].includes(key) || typeof enabled !== "boolean") throw Error("Invalid setting");
    if (key === "startup" && app.isPackaged && !selfTest) {
      await configureStartup(app, enabled);
      startupError = "";
    }
    state.settings[key] = enabled;
    if (!selfTest) saveState();
    if (key === "automaticChecks") scheduleChecks();
    return view();
  });
  handle("suite:desktop-update", async () => {
    if (selfTest || installing || selfUpdating) throw Error("An installation is already in progress.");
    const release = state.desktopRelease;
    if (!newerVersion(release?.version, app.getVersion())) throw Error("No Sweet Suite update is available.");
    const asset = selectAsset({ repo: "Mikeys-Sweet-Suite", direct: true },
      { assets: [release.asset] }, platform, process.arch);
    if (!asset) throw Error("No update package is available for this computer.");
    if (platform !== "mac" || !app.isPackaged) return shell.openExternal(asset.url);
    selfUpdating = true;
    selfUpdateStatus = "";
    selfUpdateProgress = "Preparing Sweet Suite update…";
    publishState();
    let staged;
    try {
      staged = await prepareMacUpdate(release, process.execPath, (message) => {
        selfUpdateProgress = message;
        if (window && !window.isDestroyed()) window.webContents.send("suite:self-update-progress", message);
      });
      selfUpdateProgress = "Restarting Sweet Suite…";
      publishState();
      await startMacUpdate(staged, updateStatusFile);
      setImmediate(() => app.quit());
    } catch (error) {
      if (staged) await rm(staged.stage, { recursive: true, force: true }).catch(() => {});
      selfUpdating = false;
      selfUpdateProgress = "";
      publishState();
      throw error;
    }
  });
  handle("suite:open", (id, kind) => {
    const entry = findEntry(id);
    if (kind === "site") return shell.openExternal(entry.site);
    if (kind === "launch") return launchApp(id);
    if (kind === "download") {
      const { asset } = releaseForApp(entry, state.releases[id], platform, process.arch, detected[id]?.variant);
      return shell.openExternal(asset?.url ?? entry.site);
    }
    throw Error("Unknown action");
  });
  handle("suite:install", (id) => runInstallQueue(findEntry(id).id));
  handle("suite:update-all", () => runInstallQueue());
  handle("suite:installed", (id, version) => {
    const entry = findEntry(id);
    if (!entry.platforms.includes(platform) || typeof version !== "string" ||
        (version && !versionParts(version))) throw Error("Enter a version such as 1.2.0.");
    if (version) state.installed[id] = version;
    else delete state.installed[id];
    if (!selfTest) saveState();
    return view();
  });
  ready = true;
  if (selfTest && !background) {
    await openWindow();
    return;
  }
  try {
    const icon = nativeImage.createFromPath(assets.get("suite-assets://icons/sweet-suite.png"));
    tray = new Tray(icon.resize({ width: platform === "mac" ? 18 : 24 }));
    tray.on("click", requestWindow);
    publishState();
  } catch (error) {
    console.error("Could not create the Sweet Suite tray:", error);
    tray?.destroy();
    tray = undefined;
  }
  scheduleChecks();
  if (selfTest && background) {
    const passed = Boolean(tray && BrowserWindow.getAllWindows().length === 0);
    console.log(passed ? "Sweet Suite background smoke test passed" : "Sweet Suite background smoke test failed");
    app.exit(passed ? 0 : 1);
    return;
  }
  if (!background || showRequested || !tray) await showWindow();
  const receiptIndex = process.argv.indexOf("--sweet-suite-update-receipt");
  if (receiptIndex !== -1) {
    const receipt = process.argv[receiptIndex + 1];
    const bundle = path.resolve(path.dirname(process.execPath), "../..");
    if (receipt && path.dirname(path.dirname(receipt)) === path.dirname(bundle) &&
        path.basename(path.dirname(receipt)).startsWith(".sweet-suite-update-") && path.basename(receipt) === "restarted") {
      try {
        writeFileSync(receipt, "", { flag: "wx", mode: 0o600 });
        selfUpdateStatus = "Sweet Suite updated successfully.";
        publishState();
      } catch (error) {
        console.error("Could not acknowledge the restart:", error);
      }
    }
  }
}

async function openWindow() {
  window = new BrowserWindow({
    width: 1100, height: 760, minWidth: 660, minHeight: 480, show: false,
    backgroundColor: "#edf6f2",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.on("close", (event) => {
    if (!tray || quitting) return;
    event.preventDefault();
    window.hide();
    window.setSkipTaskbar(true);
    app.dock?.hide();
  });
  window.on("closed", () => { window = undefined; });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  await window.loadURL(pathToFileURL(path.join(__dirname, "ui/index.html")).href);
  if (selfTest) {
    const catalogWorks = await window.webContents.executeJavaScript(`(async () => {
      const library = document.querySelector("#library");
      const initial = await window.suite.scan();
      const search = document.querySelector("#search");
      const platform = document.querySelector("#platform");
      const matches = () => Array.from(library.querySelectorAll(".entry"), (entry) => entry.dataset.appId);
      const gracenote = initial.entries.find((entry) => entry.id === "gracenote-episode-lookup");
      const compatible = initial.platform === "mac" && initial.arch === "arm64";
      if (!gracenote || gracenote.canInstall !== compatible) return false;
      search.value = "Gracenote";
      search.dispatchEvent(new Event("input"));
      if (matches().join() !== gracenote.id) return false;
      const buttons = () => [...library.querySelectorAll(".actions button")];
      const action = (text) => buttons().find((button) => button.textContent === text);
      if (Boolean(action("Install")) !== compatible) return false;
      if (compatible) {
        const versionDialog = document.querySelector("#version-dialog");
        const waitFor = async (predicate) => {
          for (let attempt = 0; attempt < 100; attempt++) {
            if (predicate()) return true;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          return false;
        };
        action("Track version").click();
        document.querySelector("#version").value = "2.0.2";
        versionDialog.close("save");
        if (!await waitFor(() => action("Update"))) return false;
        const update = (await window.suite.view()).entries.find((entry) => entry.id === gracenote.id);
        if (!update.update || !update.canInstall || update.latest !== "2.0.3") return false;
        action("Edit version").click();
        versionDialog.close("remove");
        if (!await waitFor(() => action("Install") && !action("Update"))) return false;
      }
      search.value = "Iconik Lite";
      search.dispatchEvent(new Event("input"));
      const lite = library.querySelector(".entry");
      if (matches().join() !== "te-tool-iconik-lite-version" || lite.querySelector(".edition")?.textContent !== "Lite") return false;
      platform.value = "windows";
      platform.dispatchEvent(new Event("change"));
      if (matches().length) return false;
      platform.value = "";
      search.value = "";
      search.dispatchEvent(new Event("input"));
      const icons = [...library.querySelectorAll(".app-icon")];
      return icons.length === initial.entries.length && (await Promise.all(icons.map(async (icon) => {
        try { await icon.decode(); return icon.naturalWidth > 0; } catch { return false; }
      }))).every(Boolean);
    })()`);
    await window.webContents.executeJavaScript(`document.querySelector('[data-view="updates"]').click()`);
    const passed = await window.webContents.executeJavaScript(`(async () => {
      const initial = await window.suite.view();
      const entry = initial.entries.find((app) => app.id === "little-brain");
      const stayAwake = initial.entries.find((app) => app.id === "stay-awake");
      const updated = await window.suite.installed(entry.id, "0.4.0");
      const settings = await window.suite.settings("automaticChecks", false);
      const startup = await window.suite.settings("startup", false);
      const approvalNote = document.querySelector("#approval-note");
      const approvalDialog = document.querySelector("#approval-dialog");
      if (initial.platform === "mac") {
        document.querySelector("#approval-help").click();
      }
      const approvalGuideWorks = initial.platform === "mac"
        ? !approvalNote.hidden && approvalDialog.open && approvalDialog.textContent.includes("Open Anyway")
        : approvalNote.hidden && !approvalDialog.open;
      if (approvalDialog.open) approvalDialog.close();
      const versionShown = document.querySelector(".brand #build").textContent === "Version " + initial.version;
      return approvalGuideWorks && versionShown && document.querySelector("#update-all").disabled &&
        initial.entries.length === ${catalog.length} && stayAwake?.platforms.join() === "mac" &&
        stayAwake.icon === "suite-assets://icons/stay-awake.png" &&
        initial.settings.startup && initial.settings.automaticChecks &&
        !settings.settings.automaticChecks && !startup.settings.startup &&
        updated.entries.find((app) => app.id === entry.id).installed === "0.4.0";
    })()`);
    console.log(passed && catalogWorks ? "Sweet Suite packaged smoke test passed" : "Sweet Suite smoke test failed");
    app.exit(passed && catalogWorks ? 0 : 1);
  }
}

if (!selfTest && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (!argv.includes(backgroundFlag)) requestWindow();
  });
  app.on("activate", (_event, hasVisibleWindows) => {
    if (ready && !hasVisibleWindows) requestWindow();
  });
  app.whenReady().then(launch).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
app.on("before-quit", () => {
  quitting = true;
  clearInterval(timer);
});
app.on("window-all-closed", () => { if (!tray) app.quit(); });
