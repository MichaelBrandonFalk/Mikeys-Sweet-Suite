const { mkdir, unlink, writeFile } = require("node:fs/promises");
const { homedir } = require("node:os");
const path = require("node:path");
const backgroundFlag = "--sweet-suite-background";

function startsInBackground(argv = process.argv) {
  return argv.includes(backgroundFlag);
}

async function setStartupFile(file, enabled, contents) {
  if (enabled) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, { mode: 0o600 });
  } else {
    await unlink(file).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }
}

async function configureStartup(app, enabled) {
  if (process.platform === "win32") {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [backgroundFlag] });
    return;
  }
  if (process.platform === "darwin") {
    // Migrate the old foreground login item to a per-user agent with an explicit argument.
    if (app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false });
    const label = "com.michaelbrandonfalk.sweetsuite.background";
    const file = path.join(homedir(), "Library", "LaunchAgents", label + ".plist");
    const executable = process.execPath.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    await setStartupFile(file, enabled,
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${executable}</string><string>${backgroundFlag}</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>
`);
    return;
  }
  const directory = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "autostart");
  const file = path.join(directory, "mikeys-sweet-suite.desktop");
  const executable = process.execPath.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&").replaceAll("\\", "\\\\");
  await setStartupFile(file, enabled,
    `[Desktop Entry]\nType=Application\nName=Mikey's Sweet Suite\nExec="${executable}" ${backgroundFlag}\nTerminal=false\n`);
}

module.exports = { configureStartup, startsInBackground, backgroundFlag };
