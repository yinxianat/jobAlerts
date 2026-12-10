/**
 * Regenerate the home-screen and favicon PNGs from assets/brand/logo-mark.svg.
 * Run by hand after changing the mark: `node scripts/make-icons.mjs`. The PNGs are committed, so neither
 * the build nor Railway runs this. sharp comes with Next.js (an optional dependency), so nothing extra is installed.
 */
import { readFileSync } from "node:fs";
import sharp from "sharp";

const square = readFileSync("assets/brand/logo-mark.svg");
const rounded = readFileSync("src/app/icon.svg");

const out = [
  // iOS "Add to Home Screen": a full square, iOS rounds the corners itself.
  ["src/app/apple-icon.png", square, 180],
  // Android / desktop install: "any" icons keep the rounded corners; "maskable" is full-bleed so the OS can crop it.
  ["public/icons/icon-192.png", rounded, 192],
  ["public/icons/icon-512.png", rounded, 512],
  ["public/icons/icon-maskable-512.png", square, 512],
];
for (const [path, svg, size] of out) {
  await sharp(svg, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(path);
  console.log(`[make-icons] ${path} (${size}×${size})`);
}
