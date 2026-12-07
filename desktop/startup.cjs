const { mkdir, unlink, writeFile } = require("node:fs/promises");
const { homedir } = require("node:os");
const path = require("node:path");

async function configureStartup(app, enabled) {
  if (process.platform !== "linux") {
    app.setLoginItemSettings({ openAtLogin: enabled });
    return;
  }
  const directory = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "autostart");
  const file = path.join(directory, "mikeys-sweet-suite.desktop");
  if (!enabled) {
    await unlink(file).catch((error) => { if (error.code !== "ENOENT") throw error; });
    return;
  }
  const executable = process.execPath.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&").replaceAll("\\", "\\\\");
  await mkdir(directory, { recursive: true });
  await writeFile(file, `[Desktop Entry]\nType=Application\nName=Mikey's Sweet Suite\nExec="${executable}"\nTerminal=false\n`,
    { mode: 0o600 });
}

module.exports = { configureStartup };
