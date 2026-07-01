import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import dotenv from "dotenv";

dotenv.config({ quiet: true });

const sourceDir = resolve("extensions/item-snapshot");
const outputDir = resolve("dist/extensions/item-snapshot");
const serverOrigin = normalizeOrigin(process.env.ITEM_SNAPSHOT_SERVER_ORIGIN ?? "http://localhost:3000");

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await cp(sourceDir, outputDir, { recursive: true });
await writeFile(
  resolve(outputDir, "config.js"),
  `window.ITEM_SNAPSHOT_SERVER_ORIGIN = ${JSON.stringify(serverOrigin)};\n`,
  "utf8"
);

console.log(`item-snapshot built: ${outputDir}`);
console.log(`ITEM_SNAPSHOT_SERVER_ORIGIN=${serverOrigin}`);

function normalizeOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`ITEM_SNAPSHOT_SERVER_ORIGIN 不是有效 URL: ${value}`);
  }
}
