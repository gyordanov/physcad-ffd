import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(readFileSync(resolve(root, "plugin.json"), "utf8"));

const ALLOWED = new Set([
  "id", "name", "version", "author", "description", "apiVersion", "main", "icon", "iconDark", "permissions",
  "network", "ui", "features", "translations", "homepage", "license", "copyright", "devIgnore",
]);
const PERMISSIONS = new Set(["model.read", "model.write", "cam", "view", "files", "ui", "network"]);

test("only allowed top-level fields", () => {
  for (const k of Object.keys(manifest)) assert.ok(ALLOWED.has(k), `unknown field ${k}`);
});

test("id: reverse-domain, lower case, >= 3 parts, not a reserved prefix", () => {
  assert.equal(manifest.id, "com.platformis.print-advisor");
  assert.match(manifest.id, /^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/);
  assert.ok(!/^(physcad\.|com\.physcad\.|io\.physcad\.)/.test(manifest.id));
});

test("name, version, description, apiVersion, main, icon", () => {
  assert.equal(manifest.name, "Print Advisor");
  assert.ok(manifest.name.length <= 60);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.description.length <= 600);
  assert.equal(manifest.apiVersion, 1);
  assert.match(manifest.main, /\.js$/);
  assert.match(manifest.icon, /\.svg$/);
  assert.ok(existsSync(resolve(root, manifest.icon)));
  assert.equal(manifest.license, "LGPL-2.1-or-later");
});

test("permissions are valid and minimal for what the plugin uses", () => {
  assert.deepEqual([...manifest.permissions].sort(), ["model.read", "model.write", "ui", "view"]);
  for (const p of manifest.permissions) assert.ok(PERMISSIONS.has(p), p);
});

test("no plugin-owned timeline features", () => assert.equal(manifest.features, undefined));

test("ui panel: id, title, html exists, place, size within 120..1600", () => {
  assert.equal(manifest.ui.length, 1);
  for (const u of manifest.ui) {
    assert.ok(u.id && u.title && u.html);
    assert.ok(["right", "floating"].includes(u.place));
    assert.ok(existsSync(resolve(root, u.html)));
    for (const k of ["width", "height"]) if (u[k] != null) assert.ok(u[k] >= 120 && u[k] <= 1600, k);
  }
});

test("devIgnore keeps sources out of the dev load (<= 50 globs)", () => {
  assert.ok(manifest.devIgnore.length <= 50);
  for (const g of ["src/**", "tests/**", "scripts/**", "docs/**", ".cache/**"]) assert.ok(manifest.devIgnore.includes(g), g);
  assert.ok(!manifest.devIgnore.some((g) => /main\.js|panel|plugin\.json|icon/.test(g)));
});
