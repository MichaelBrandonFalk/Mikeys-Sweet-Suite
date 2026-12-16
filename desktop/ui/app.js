const library = document.querySelector("#library");
const search = document.querySelector("#search");
const platform = document.querySelector("#platform");
const status = document.querySelector("#status");
const refreshButton = document.querySelector("#refresh");
const updateAll = document.querySelector("#update-all");
const desktopUpdateButton = document.querySelector("#download-desktop");
const selfUpdateStatus = document.querySelector("#self-update-status");
const approvalDialog = document.querySelector("#approval-dialog");
const dialog = document.querySelector("#version-dialog");
const versionField = document.querySelector("#version");
const names = { mac: "macOS", windows: "Windows", linux: "Linux", web: "Web" };
let state;
let selected = "apps";
let editing;
let installing = false;
window.suite.onProgress((id, progress) => {
  if (!state) return;
  state.installProgress[id] = progress;
  const row = document.getElementById("progress-" + id);
  if (row) drawProgress(row, progress);
});

function drawProgress(row, progress) {
  row.hidden = !progress;
  if (!progress) return;
  const { label, received, total } = progress;
  const text = element("span", label + (received ? ` · ${Math.floor(received / 1024 ** 2)} MB` : ""));
  row.replaceChildren(text);
  if (label === "Downloading") {
    const meter = element("progress");
    meter.setAttribute("aria-label", "Download progress");
    if (total > 0) {
      meter.max = total;
      meter.value = Math.min(received, total);
    }
    row.append(meter);
  }
}

async function showApprovalGuide(label = "") {
  if (state.platform !== "mac") return true;
  if (approvalDialog.open) return false;
  document.querySelector("#approval-proceed").textContent = label || "Done";
  document.querySelector("#approval-cancel").hidden = !label;
  approvalDialog.returnValue = "cancel";
  approvalDialog.showModal();
  await new Promise((resolve) => approvalDialog.addEventListener("close", resolve, { once: true }));
  return approvalDialog.returnValue === "proceed";
}

document.querySelector("#approval-help").addEventListener("click", () => showApprovalGuide());

async function runUpdate(id, label) {
  if (!await showApprovalGuide(label)) return;
  installing = true;
  render();
  try {
    status.textContent = await (id ? window.suite.install(id) : window.suite.updateAll());
  } catch (error) {
    status.textContent = error.message;
  } finally {
    installing = false;
    render();
  }
}

updateAll.addEventListener("click", () => runUpdate(undefined, "Update All"));

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(label, callback, primary = false) {
  const button = element("button", label, primary ? "primary" : "");
  button.type = "button";
  button.addEventListener("click", async () => {
    try {
      await callback();
    } catch (error) {
      status.textContent = error.message;
    }
  });
  return button;
}

function card(entry) {
  const row = element("article", "", "entry");
  const icon = element(entry.icon ? "img" : "span", entry.icon ? "" : "GH", "app-icon");
  if (entry.icon) {
    icon.src = entry.icon;
    icon.alt = "";
  } else {
    icon.setAttribute("aria-hidden", "true");
  }
  const details = element("div");
  const info = entry.platforms.map((item) => item === "mac" && entry.macPlatformLabel ? entry.macPlatformLabel : names[item]);
  if (entry.latest) info.push("Latest " + entry.latest);
  if (entry.detected) info.push(entry.installed ? "Installed " + entry.installed : "Installed · version unknown");
  else if (entry.installed) info.push("Tracked " + entry.installed);
  if (entry.update) info.push("Update available");
  if (entry.current) info.push("Up to date");
  details.append(element("h2", entry.name), element("p", entry.description, "description"),
    element("p", info.join(" · "), "metadata"));
  const progress = element("div", "", "install-progress");
  progress.id = "progress-" + entry.id;
  drawProgress(progress, state.installProgress[entry.id]);
  details.append(progress);
  const actions = element("div", "", "actions");
  if (entry.canLaunch) {
    actions.append(action("Open", () => window.suite.open(entry.id, "launch"), !entry.update));
  }
  if (entry.canInstall && (!entry.detected || entry.update || !entry.installed)) {
    const label = entry.update ? "Update" : "Install";
    const install = action(label, () => runUpdate(entry.id, label), true);
    install.disabled = installing || state.installing || state.selfUpdating;
    actions.append(install);
  } else if (entry.download && !entry.canInstall) {
    actions.append(action("Download", async () => {
      if (await showApprovalGuide("Download")) await window.suite.open(entry.id, "download");
    }));
  }
  actions.append(action("Project site", () => window.suite.open(entry.id, "site"), !actions.childElementCount));
  if (entry.platforms.includes(state.platform) && (!entry.detected || !entry.installed || entry.manual)) {
    actions.append(action(entry.installed ? "Edit version" : "Track version", () => {
      editing = entry;
      document.querySelector("#version-title").textContent = entry.name;
      versionField.value = entry.installed;
      dialog.querySelector('[value="remove"]').hidden = !entry.manual;
      dialog.returnValue = "cancel";
      dialog.showModal();
    }));
  }
  row.append(icon, details, actions);
  return row;
}

function render() {
  const terms = search.value.trim().toLowerCase().split(/\s+/);
  const entries = state.entries.filter((entry) =>
    (selected !== "installed" || entry.detected || entry.installed) &&
    (selected !== "updates" || entry.update || state.installProgress[entry.id]) &&
    (!platform.value || entry.platforms.includes(platform.value)) &&
    terms.every((term) => (entry.name + " " + entry.description).toLowerCase().includes(term)));
  const updates = state.entries.filter((entry) => entry.update).length + Number(state.desktopUpdate);
  const applicable = state.entries.filter((entry) => entry.update && entry.canInstall).length;
  updateAll.hidden = !(selected === "updates" || (selected === "apps" && applicable > 1));
  updateAll.disabled = !applicable || installing || state.installing || state.selfUpdating;
  updateAll.textContent = applicable ? `Update All (${applicable})` : "Update All";
  document.querySelector("#update-count").textContent = updates || "";
  document.querySelector("#desktop-update").hidden = !state.desktopUpdate;
  document.querySelector("#desktop-update-label").textContent = state.selfUpdateProgress ||
    "Sweet Suite " + state.desktopLatest.replace("desktop-", "") + " is available";
  desktopUpdateButton.textContent = state.canSelfUpdate ? "Update & Restart" : "Download update";
  desktopUpdateButton.disabled = installing || state.installing || state.selfUpdating;
  selfUpdateStatus.textContent = state.selfUpdateStatus;
  selfUpdateStatus.hidden = !state.selfUpdateStatus;
  document.querySelector("#approval-note").hidden = state.platform !== "mac";
  const build = document.querySelector("#build");
  build.textContent = `Version ${state.version}`;
  build.title = `${names[state.platform]} · ${state.arch}`;
  const emptyMessage = search.value.trim() || platform.value ? "No matching apps." :
    selected === "updates" ? "No app updates found." : "No installed Sweet Suite apps found.";
  library.replaceChildren(...(entries.length ? entries.map(card) : [element("p", emptyMessage, "empty")]));
}

async function refresh() {
  if (refreshButton.disabled) return;
  refreshButton.disabled = true;
  status.textContent = "Checking GitHub releases…";
  try {
    state = await window.suite.refresh();
    render();
    status.textContent = state.error || (state.checked ? "Last checked " + new Date(state.checked).toLocaleString() : "");
  } catch {
    status.textContent = "Could not check for updates. Try again later.";
  } finally {
    refreshButton.disabled = false;
  }
}

const settingsDialog = document.querySelector("#settings-dialog");
const settingsStatus = document.querySelector("#settings-status");
document.querySelector("#open-settings").addEventListener("click", () => {
  for (const key of ["startup", "automaticChecks"]) {
    document.getElementById(key).checked = state.settings[key];
  }
  settingsStatus.textContent = "";
  settingsDialog.showModal();
});
for (const key of ["startup", "automaticChecks"]) {
  const input = document.getElementById(key);
  input.addEventListener("change", async () => {
    input.disabled = true;
    try {
      state = await window.suite.settings(key, input.checked);
      settingsStatus.textContent = "";
    } catch (error) {
      input.checked = state.settings[key];
      const message = error.message.match(/Move Sweet Suite to Applications before enabling Launch at login\./);
      settingsStatus.textContent = message?.[0] ?? "Could not save the setting.";
    } finally {
      input.disabled = false;
    }
  });
}
window.suite.onSelfUpdateProgress((message) => {
  state.selfUpdateProgress = message;
  document.querySelector("#desktop-update-label").textContent = message;
});
desktopUpdateButton.addEventListener("click", async () => {
  if (!await showApprovalGuide(desktopUpdateButton.textContent)) return;
  desktopUpdateButton.disabled = true;
  try {
    await window.suite.desktopUpdate();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    render();
  }
});
window.addEventListener("focus", async () => {
  if (!state || refreshButton.disabled) return;
  state = await window.suite.scan();
  render();
});

for (const button of document.querySelectorAll("[data-view]")) {
  button.addEventListener("click", () => {
    document.querySelector("[aria-current]").removeAttribute("aria-current");
    button.setAttribute("aria-current", "page");
    selected = button.dataset.view;
    document.querySelector("h1").textContent = { apps: "All apps", installed: "Installed", updates: "Updates" }[selected];
    render();
  });
}
search.addEventListener("input", render);
platform.addEventListener("change", render);
refreshButton.addEventListener("click", refresh);
dialog.addEventListener("close", async () => {
  if (!["save", "remove"].includes(dialog.returnValue)) return;
  try {
    state = await window.suite.installed(editing.id, dialog.returnValue === "save" ? versionField.value.trim() : "");
    render();
  } catch (error) {
    status.textContent = error.message;
  }
});
window.suite.scan().then((initial) => {
  state = initial;
  render();
  status.textContent = state.error || (state.checked ? "Last checked " + new Date(state.checked).toLocaleString() : "");
}).catch(() => { status.textContent = "Could not open the app library."; });
window.suite.onState((next) => {
  state = next;
  render();
  if (!installing) status.textContent = state.error || (state.checked ? "Last checked " + new Date(state.checked).toLocaleString() : "");
});
