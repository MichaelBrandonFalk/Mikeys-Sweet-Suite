const library = document.querySelector("#library");
const search = document.querySelector("#search");
const platform = document.querySelector("#platform");
const status = document.querySelector("#status");
const refreshButton = document.querySelector("#refresh");
const dialog = document.querySelector("#version-dialog");
const versionField = document.querySelector("#version");
const names = { mac: "macOS", windows: "Windows", linux: "Linux", web: "Web" };
let state;
let selected = "apps";
let editing;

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
  const info = entry.platforms.map((item) => names[item]);
  if (entry.latest) info.push("Latest " + entry.latest);
  if (entry.installed) info.push("Installed " + entry.installed);
  if (entry.update) info.push("Update available");
  details.append(element("h2", entry.name), element("p", entry.description, "description"),
    element("p", info.join(" · "), "metadata"));
  const actions = element("div", "", "actions");
  if (entry.download) {
    actions.append(action(entry.update ? "Download update" : "Download", () => window.suite.open(entry.id, "download"), true));
  }
  const siteLabel = entry.download ? "Project site" : entry.platforms.includes(state.platform) ? "Get app" : "Open site";
  actions.append(action(siteLabel, () => window.suite.open(entry.id, "site"), !entry.download));
  if (entry.platforms.includes(state.platform)) {
    actions.append(action(entry.installed ? "Edit version" : "Track version", () => {
      editing = entry;
      document.querySelector("#version-title").textContent = entry.name;
      versionField.value = entry.installed || entry.latest;
      dialog.querySelector('[value="remove"]').hidden = !entry.installed;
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
    (selected !== "installed" || entry.installed) &&
    (selected !== "updates" || entry.update) &&
    (!platform.value || entry.platforms.includes(platform.value)) &&
    terms.every((term) => (entry.name + " " + entry.description).toLowerCase().includes(term)));
  const updates = state.entries.filter((entry) => entry.update).length;
  document.querySelector("#update-count").textContent = updates || "";
  document.querySelector("#build").textContent = `v${state.version} · ${names[state.platform]} · ${state.arch}`;
  const emptyMessage = search.value.trim() || platform.value ? "No matching apps." :
    selected === "updates" ? "No updates for tracked apps." : "No installed versions tracked yet.";
  library.replaceChildren(...(entries.length ? entries.map(card) : [element("p", emptyMessage, "empty")]));
}

async function refresh() {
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
window.suite.view().then((initial) => {
  state = initial;
  render();
  return refresh();
}).catch(() => { status.textContent = "Could not open the app library."; });
