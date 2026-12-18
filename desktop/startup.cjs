const { mkdir, rename, unlink, writeFile } = require("node:fs/promises");
const { homedir } = require("node:os");
const path = require("node:path");
const { readMacBundle } = require("./discovery.cjs");
const backgroundFlag = "--sweet-suite-background";
const macBundleId = "com.michaelbrandonfalk.sweetsuite";
const macAgentLabel = macBundleId + ".background";

function startsInBackground(argv = process.argv) {
  return argv.includes(backgroundFlag);
}

async function setStartupFile(file, enabled, contents) {
  if (enabled) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file + ".tmp", contents, { mode: 0o600 });
    await rename(file + ".tmp", file);
  } else {
    await unlink(file).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }
}

function macLoginAgent(bundle) {
  const escaped = bundle.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${macAgentLabel}</string>
<key>ProgramArguments</key><array>
<string>/usr/bin/open</string><string>-g</string><string>-a</string><string>${escaped}</string>
<string>--args</string><string>${backgroundFlag}</string>
</array>
<key>RunAtLoad</key><true/>
</dict></plist>
`;
}

async function macLoginBundle(executable, folders = ["/Applications", path.join(homedir(), "Applications")]) {
  const bundle = await resolveMacBundle(executable, folders);
  if (bundle) return bundle;
  throw Error("Move Sweet Suite to Applications before enabling Launch at login.");
}

async function resolveMacBundle(executable, folders = ["/Applications", path.join(homedir(), "Applications")]) {
  const bundle = path.resolve(path.dirname(executable), "../..");
  if (!bundle.includes("/AppTranslocation/")) return bundle;
  for (const folder of folders) {
    const installed = path.join(folder, path.basename(bundle));
    if ((await readMacBundle(installed))?.identifier === macBundleId) return installed;
  }
  return null;
}

async function configureStartup(app, enabled) {
  if (process.platform === "win32") {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [backgroundFlag] });
    return;
  }
  if (process.platform === "darwin") {
    // Migrate the old foreground login item to a per-user agent with an explicit argument.
    if (app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false });
    const file = path.join(homedir(), "Library", "LaunchAgents", macAgentLabel + ".plist");
    await setStartupFile(file, enabled, enabled ? macLoginAgent(await macLoginBundle(process.execPath)) : "");
    return;
  }
  const directory = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "autostart");
  const file = path.join(directory, "mikeys-sweet-suite.desktop");
  const executable = process.execPath.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&").replaceAll("\\", "\\\\");
  await setStartupFile(file, enabled,
    `[Desktop Entry]\nType=Application\nName=Mikey's Sweet Suite\nExec="${executable}" ${backgroundFlag}\nTerminal=false\n`);
}

module.exports = { configureStartup, startsInBackground, backgroundFlag, macLoginAgent, macLoginBundle, resolveMacBundle };
