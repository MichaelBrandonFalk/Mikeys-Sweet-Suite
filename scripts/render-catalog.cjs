const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const path = require("node:path");
const catalog = require("../desktop/catalog.json");
const { platforms, platformLabel } = require("../desktop/catalog-labels.cjs");

const root = path.resolve(__dirname, "..");
const file = path.join(root, "index.html");
const before = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const arrow = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const linkLabels = { repo: "Open repo", profile: "Open profile" };
const escape = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const ids = new Set();

function renderCard(entry) {
  const { id, name, description, site, icon, badge, linkKind } = entry;
  const iconFile = icon ?? "github-link.svg";
  if (!/^[a-z0-9_-]+$/.test(id) || ids.has(id) || new URL(site).protocol !== "https:" ||
      !/^[a-z0-9_-]+\.(png|svg)$/.test(iconFile) || !existsSync(path.join(root, "assets/icons", iconFile)) ||
      entry.platforms.some((platform) => !Object.hasOwn(platforms, platform))) {
    throw Error("Invalid catalog entry: " + id);
  }
  ids.add(id);
  const platformImages = entry.platforms.map((platform) =>
    `                <img src="assets/platforms/${platform === "mac" ? "apple" : platform}.svg" alt="" title="${escape(platformLabel(entry, platform))}">`).join("\n");
  return `          <article class="card">
            <div class="card-top">
              <span class="icon" aria-hidden="true">
                <img src="assets/icons/${iconFile}" alt="">
              </span>
              <span class="badge">${escape(badge)}</span>
            </div>
            <h3 id="app-${id}">${escape(name)}</h3>
            <p>${escape(description)}</p>
            <span class="card-footer">
              <a class="card-link" href="${escape(site)}" aria-label="${linkLabels[linkKind] ?? "Open site"} for ${escape(name)}">${linkLabels[linkKind] ?? "Open site"} ${arrow}</a>
              <span class="platforms" role="img" aria-label="${escape(entry.platforms.map((platform) => platformLabel(entry, platform)).join(", "))}">
${platformImages}
              </span>
            </span>
          </article>`;
}

function replaceSection(html, name, content) {
  const pattern = new RegExp(`(<!-- ${name}:start -->\\n)[\\s\\S]*?(^ +<!-- ${name}:end -->)`, "m");
  if (!pattern.test(html)) throw Error("Missing generated catalog section: " + name);
  return html.replace(pattern, (_, start, end) => start + content + "\n" + end);
}

const cards = catalog.map(renderCard).join("\n\n");
const recent = catalog.filter((entry) => entry.recentOrder).sort((a, b) => a.recentOrder - b.recentOrder)
  .map(({ site, name }) => `            <a href="${escape(site)}">${escape(name)}</a>`).join("\n");
const after = replaceSection(replaceSection(before, "app-list", cards), "recent-links", recent);
if (process.argv.includes("--check")) {
  if (before !== after) throw Error("Run node scripts/render-catalog.cjs and commit the generated index.html.");
} else {
  writeFileSync(file, after);
}
