// Builds the plugin and packs it as dist/print-advisor-<version>.physcadplugin, a zip with plugin.json at the top.
// Entries carry a fixed date and order, so the same files always give the same bytes.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PACKAGE_FILES = ["plugin.json", "main.js", "panel.html", "panel.js", "icon.svg", "LICENSE", "NOTICE"];

const DOS_DATE = (1 << 5) | 1; // 1980-01-01, the earliest a zip can say
const ZIP_VERSION = 20;
const UTF8_NAMES = 0x800;
const DEFLATE = 8;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The files the manifest names; each has to be in the package. */
function manifestFiles(manifest) {
  const panels = (manifest.ui || []).map((u) => u.html);
  const features = (manifest.features || []).map((f) => f.build);
  return [manifest.main, manifest.icon, manifest.iconDark, ...panels, ...features].filter(Boolean);
}

/** The fields the local and the central header of an entry have in common. */
function entryFields({ name, crc, packed, size }) {
  const h = Buffer.alloc(26);
  h.writeUInt16LE(ZIP_VERSION, 0);
  h.writeUInt16LE(UTF8_NAMES, 2);
  h.writeUInt16LE(DEFLATE, 4);
  h.writeUInt16LE(0, 6);
  h.writeUInt16LE(DOS_DATE, 8);
  h.writeUInt32LE(crc, 10);
  h.writeUInt32LE(packed.length, 14);
  h.writeUInt32LE(size, 18);
  h.writeUInt16LE(name.length, 22);
  return h;
}

/** A zip of [{name, bytes}] in the given order. */
export function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const entry = { name: Buffer.from(f.name, "utf8"), crc: crc32(f.bytes), packed: deflateRawSync(f.bytes, { level: 9 }), size: f.bytes.length };
    const fields = entryFields(entry);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), fields, entry.name, entry.packed]);
    const tail = Buffer.alloc(14); // comment length, disk, attributes: all zero
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([ZIP_VERSION, 0]), fields, tail, entry.name]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** The package of the plugin in `root` as {name, bytes}; throws when an allowlisted or manifest-named file is missing. */
export function packPlugin(root = ROOT) {
  const manifest = JSON.parse(readFileSync(resolve(root, "plugin.json"), "utf8"));
  const unlisted = manifestFiles(manifest).filter((f) => !PACKAGE_FILES.includes(f));
  if (unlisted.length) throw new Error(`plugin.json names ${unlisted.join(", ")}, which scripts/package.mjs does not pack`);
  const missing = PACKAGE_FILES.filter((f) => !existsSync(resolve(root, f)));
  if (missing.length) throw new Error(`Missing: ${missing.join(", ")}`);
  const files = PACKAGE_FILES.map((name) => ({ name, bytes: readFileSync(resolve(root, name)) }));
  return { name: `print-advisor-${manifest.version}.physcadplugin`, bytes: zip(files) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  execFileSync(process.execPath, [resolve(ROOT, "scripts/build.mjs")], { stdio: "inherit" });
  const { name, bytes } = packPlugin();
  mkdirSync(resolve(ROOT, "dist"), { recursive: true });
  writeFileSync(resolve(ROOT, "dist", name), bytes);
  console.log(`dist/${name}: ${PACKAGE_FILES.length} files, ${bytes.length} bytes`);
}
