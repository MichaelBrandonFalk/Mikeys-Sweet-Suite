const assert = require("node:assert/strict");
const { test } = require("node:test");
const { matchInventory } = require("./discovery.cjs");
const catalog = require("./catalog.json");

test("recognizes Mac bundle versions and versioned filenames with placeholder metadata", () => {
  const found = matchInventory([
    { name: "Little Brain.app", version: "0.4.0" },
    { name: "Local File Renamer V1_9.app", version: "0.0.0" },
    { name: "Local File Renamer V1_12.app", version: "0.0.0" },
    { name: "Iconik Locator 7.0.10_arm64.app", version: "0.0.0" },
    { name: "PowerS3Browser_v1_32.app", version: "0.0.0" },
    { name: "Rally Connect Input CSV Maker Lite V1.1.app", version: "1.1" },
    { name: "Rally Connect Input CSV Maker V1.60.app", version: "1.60" },
  ], catalog, "mac");
  assert.equal(found["little-brain"].version, "0.4.0");
  assert.equal(found["local-file-renamer"].version, "1.12");
  assert.equal(found["iconik-locator"].version, "7.0.10");
  assert.equal(found["s3-organizer"].variant, "power");
  assert.equal(found["rally-connect-input-csv-maker-lite-downloads"].version, "1.1");
  assert.equal(matchInventory([{ name: "Rally Connect Input CSV Maker V1.60.app", version: "1.60" }],
    catalog, "mac")["rally-connect-input-csv-maker-lite-downloads"], undefined);
});

test("recognizes Windows installer records and Linux packages without inventing versions", () => {
  assert.equal(matchInventory([{ name: "Caption Converter", version: "1.1.1" }], catalog, "windows")["subtitle-converter"].version, "1.1.1");
  assert.equal(matchInventory([{ name: "description-shortener-desktop", version: "1:1.5.0-1" }], catalog, "linux")["description-shortener"].version, "1.5.0");
  assert.equal(matchInventory([{ name: "Little Brain", version: "" }], catalog, "windows")["little-brain"].version, "");
});

test("matches Stay Awake by its macOS bundle ID and rejects a same-name bundle", () => {
  const record = { name: "Stay Awake.app", version: "1.0.0", launchPath: "/Applications/Stay Awake.app" };
  assert.equal(matchInventory([record], catalog, "mac")["stay-awake"], undefined);
  record.identifier = "com.michaelbrandonfalk.stay-awake";
  assert.equal(matchInventory([record], catalog, "mac")["stay-awake"].launchPath, record.launchPath);
  assert.equal(matchInventory([record], catalog, "windows")["stay-awake"], undefined);
});

test("discovers both old and stable Gracenote names by the preserved bundle ID", () => {
  for (const name of ["Gracenote Episode Lookup v2.0.2.app", "Gracenote Episode Lookup.app"]) {
    const record = { name, identifier: "com.michaelbrandonfalk.gracenote-episode-lookup", version: "2.0.3",
      launchPath: "/Applications/" + name };
    assert.equal(matchInventory([record], catalog, "mac")["gracenote-episode-lookup"].version, "2.0.3");
    record.identifier = "unrelated.app";
    assert.equal(matchInventory([record], catalog, "mac")["gracenote-episode-lookup"], undefined);
  }
});
