// The .env reading and writing behind the Environment tabs: secrets, markers, and leaving the rest of a file alone.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readEnv, writeEnv, deleteEnv, describeEnv, resourcePath, SECRET_KEY } from "../src/services/EnvLayers.js";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ezp-env-")), ".env");

describe("readEnv", () => {
  test("values, quotes, export, comments and the secret rule", () => {
    const f = tmp();
    fs.writeFileSync(f, ['# a comment', 'export NODE_ENV=production', 'APP_URL="https://x.test/a b"', "SINGLE='q'", 'API_TOKEN=abc # trailing', '# @secret', 'REGION=eu-west', 'NOEQ', ''].join("\n"));
    assert.deepEqual(readEnv(f), [
      { key: "NODE_ENV", value: "production", secret: false },
      { key: "APP_URL", value: "https://x.test/a b", secret: false },
      { key: "SINGLE", value: "q", secret: false },
      { key: "API_TOKEN", value: "abc", secret: true },
      { key: "REGION", value: "eu-west", secret: true },
    ]);
  });

  test("a missing file is empty", () => assert.deepEqual(readEnv("/nonexistent/.env"), []));

  test("secret-looking names", () => {
    for (const k of ["AZURE_CLIENT_SECRET", "DB_PASSWORD", "GITHUB_TOKEN", "SSH_KEY", "SENTRY_DSN", "SLACK_WEBHOOK", "DATABASE_URL"]) assert.ok(SECRET_KEY.test(k), k);
    for (const k of ["NODE_ENV", "APP_URL", "REGION", "KEYBOARD"]) assert.ok(!SECRET_KEY.test(k), k);
  });
});

describe("writeEnv / deleteEnv", () => {
  test("adds, updates in place, keeps other lines and comments", () => {
    const f = tmp();
    fs.writeFileSync(f, "# keep me\nA=1\nB=2\n");
    writeEnv(f, "B", "two words", false);
    writeEnv(f, "C", "3", false);
    assert.equal(fs.readFileSync(f, "utf8"), '# keep me\nA=1\nB="two words"\nC=3\n');
  });

  test("a marker is added for a secret that does not look like one, and removed when it is no longer secret", () => {
    const f = tmp();
    writeEnv(f, "REGION", "eu", true);
    assert.equal(fs.readFileSync(f, "utf8"), "# @secret\nREGION=eu\n");
    assert.equal(readEnv(f)[0].secret, true);
    writeEnv(f, "REGION", "us", false);
    assert.equal(fs.readFileSync(f, "utf8"), "REGION=us\n");
    writeEnv(f, "API_TOKEN", "x", true);
    assert.ok(!fs.readFileSync(f, "utf8").includes("# @secret"), "names that already read as secret need no marker");
  });

  test("a description is a comment above its key: set, kept, changed and removed", () => {
    const f = tmp();
    writeEnv(f, "AZURE_REGION", "eastus2", false, "Where every resource is created");
    assert.equal(fs.readFileSync(f, "utf8"), "# @description Where every resource is created\nAZURE_REGION=eastus2\n");
    assert.deepEqual(readEnv(f), [{ key: "AZURE_REGION", value: "eastus2", secret: false, description: "Where every resource is created" }]);
    // No description given: the one it has stays.
    writeEnv(f, "AZURE_REGION", "westus", true);
    assert.equal(fs.readFileSync(f, "utf8"), "# @description Where every resource is created\n# @secret\nAZURE_REGION=westus\n");
    writeEnv(f, "AZURE_REGION", "westus", true, "Line one\nline two");
    assert.equal(readEnv(f)[0].description, "Line one line two", "one line in the file, whatever was typed");
    writeEnv(f, "AZURE_REGION", "westus", false, "");
    assert.equal(fs.readFileSync(f, "utf8"), "AZURE_REGION=westus\n");
  });

  test("a description belongs to its key only", () => {
    const f = tmp();
    fs.writeFileSync(f, "# A plain comment is not a description\nA=1\n# @description For B\nB=2\n\nC=3\n");
    assert.deepEqual(readEnv(f).map((v) => [v.key, v.description]), [["A", undefined], ["B", "For B"], ["C", undefined]]);
    // Deleting B must not hand its description to C (or leave it lying above nothing).
    assert.equal(deleteEnv(f, "B"), true);
    assert.equal(fs.readFileSync(f, "utf8"), "# A plain comment is not a description\nA=1\n\nC=3\n");
  });

  test("delete takes the marker with it", () => {
    const f = tmp();
    writeEnv(f, "A", "1", false);
    writeEnv(f, "REGION", "eu", true);
    assert.equal(deleteEnv(f, "REGION"), true);
    assert.deepEqual(readEnv(f).map((v) => v.key), ["A"]);
    assert.equal(deleteEnv(f, "NOPE"), false);
  });

  test("bad names are refused", () => {
    assert.throws(() => writeEnv(tmp(), "1BAD", "x", false), /letters, digits/);
    assert.throws(() => writeEnv(tmp(), "A B", "x", false), /letters, digits/);
  });

  test("values that need quoting survive a round trip", () => {
    const f = tmp();
    const v = 'has "quotes", a # and\na newline';
    writeEnv(f, "X", v, false);
    assert.equal(readEnv(f)[0].value, v);
  });
});

describe("describeEnv", () => {
  // A value sent back through writeEnv could change (encode() escapes \ and ", which dotenv
  // does not unescape), so a description alone must not touch the KEY= line at all.
  test("a secret's line and mark stay byte for byte; only the description changes", () => {
    const f = tmp();
    const before = '# keep me\r\n# @secret\r\nWEIRD="a\\b \\"q\\""   \r\nAPI_TOKEN=xyz\r\n';
    fs.writeFileSync(f, before);
    assert.equal(describeEnv(f, "WEIRD", "What it is for"), true);
    assert.equal(fs.readFileSync(f, "utf8"), '# keep me\r\n# @description What it is for\r\n# @secret\r\nWEIRD="a\\b \\"q\\""   \r\nAPI_TOKEN=xyz\r\n');
    assert.equal(describeEnv(f, "WEIRD", "Changed,\nand one line"), true);
    assert.equal(readEnv(f)[0].description, "Changed, and one line");
    assert.equal(describeEnv(f, "WEIRD", ""), true);
    assert.equal(fs.readFileSync(f, "utf8"), before, "removed, the file is as it was");
    assert.equal(describeEnv(f, "API_TOKEN", null), true);
    assert.equal(fs.readFileSync(f, "utf8"), before, "no description to remove: nothing written");
  });

  test("a key the file does not set is false, and so is no file", () => {
    const f = tmp();
    fs.writeFileSync(f, "A=1\n");
    assert.equal(describeEnv(f, "B", "x"), false);
    assert.equal(describeEnv(f, "A_LONGER", "x"), false);
    assert.equal(describeEnv(path.join(path.dirname(f), "none.env"), "A", "x"), false);
    assert.equal(fs.readFileSync(f, "utf8"), "A=1\n");
    assert.throws(() => describeEnv(f, "1BAD", "x"), /letters, digits/);
  });

  test("an export line and a missing last newline are kept", () => {
    const f = tmp();
    fs.writeFileSync(f, "# @description old\nexport A=1");
    assert.equal(describeEnv(f, "A", "new"), true);
    assert.equal(fs.readFileSync(f, "utf8"), "# @description new\nexport A=1");
  });
});

test("resourcePath stays inside the folder", () => {
  assert.equal(resourcePath("/r", "a/b.txt"), path.resolve("/r/a/b.txt"));
  assert.equal(resourcePath("/r", "../x"), null);
  assert.equal(resourcePath("/r", "/etc/passwd"), null);
  assert.equal(resourcePath("/r", ""), null);
});
