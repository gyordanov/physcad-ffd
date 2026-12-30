import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { PACKAGE_FILES, crc32, packPlugin } from "../../scripts/package.mjs";

const root = resolve(import.meta.dirname, "../..");

/** Reads a zip through its central directory: name -> bytes, checking sizes and checksums. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    assert.equal(buf.toString("latin1", at, at + 4), "PK\x01\x02");
    const [crc, packed, size, nameLength] = [buf.readUInt32LE(at + 16), buf.readUInt32LE(at + 20), buf.readUInt32LE(at + 24), buf.readUInt16LE(at + 28)];
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    assert.equal(buf.toString("latin1", local, local + 4), "PK\x03\x04");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const bytes = inflateRawSync(buf.subarray(start, start + packed));
    assert.deepEqual([bytes.length, crc32(bytes)], [size, crc], name);
    files.set(name, bytes);
    at += 46 + nameLength;
  }
  return files;
}

/** A copy of the packed files in a folder of its own, so that other tests building main.js do not matter. */
function copyOfPlugin(t) {
  const dir = mkdtempSync(join(tmpdir(), "print-advisor-"));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const f of PACKAGE_FILES) copyFileSync(resolve(root, f), join(dir, f));
  return dir;
}

test("crc32 matches the standard check value", () => assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926));

test("the package reads back as exactly the allowlisted files, the same bytes each time", (t) => {
  const dir = copyOfPlugin(t);
  const { name, bytes } = packPlugin(dir);
  const manifest = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8"));
  assert.equal(name, `print-advisor-${manifest.version}.physcadplugin`);
  const files = unzip(bytes);
  assert.deepEqual([...files.keys()], ["plugin.json", "main.js", "panel.html", "panel.js", "icon.svg", "LICENSE", "NOTICE"]);
  for (const [f, content] of files) assert.ok(content.equals(readFileSync(join(dir, f))), f);
  assert.ok(packPlugin(dir).bytes.equals(bytes));
});

test("a missing file, or one the manifest names but the package leaves out, fails", (t) => {
  const dir = copyOfPlugin(t);
  const manifest = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8"));
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ ...manifest, iconDark: "dark.svg" }));
  assert.throws(() => packPlugin(dir), /names dark\.svg/);
  writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest));
  rmSync(join(dir, "icon.svg"));
  assert.throws(() => packPlugin(dir), /Missing: icon\.svg/);
});
