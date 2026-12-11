const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdir, mkdtemp, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { test } = require("node:test");
const { backgroundFlag, macLoginAgent, macLoginBundle } = require("./startup.cjs");

test("macOS login uses the installed bundle when Gatekeeper translocates the app", {
  skip: process.platform !== "darwin",
}, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "sweet-suite-login-test-"));
  const bundle = path.join(folder, "Sweet & Suite.app");
  const temporary = "/private/tmp/AppTranslocation/example/d/Sweet & Suite.app/Contents/MacOS/Sweet Suite";
  try {
    await assert.rejects(macLoginBundle(temporary, [folder]), /Move Sweet Suite to Applications/);
    await mkdir(path.join(bundle, "Contents"), { recursive: true });
    await writeFile(path.join(bundle, "Contents", "Info.plist"), `<?xml version="1.0"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.michaelbrandonfalk.sweetsuite</string></dict></plist>`);
    assert.equal(await macLoginBundle(temporary, [folder]), bundle);
    const file = path.join(folder, "agent.plist");
    await writeFile(file, macLoginAgent(bundle));
    const agent = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }));
    assert.deepEqual(agent.ProgramArguments, ["/usr/bin/open", "-g", "-a", bundle, "--args", backgroundFlag]);
    assert.equal(agent.RunAtLoad, true);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
