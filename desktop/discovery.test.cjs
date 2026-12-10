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
