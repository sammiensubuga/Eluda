import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const plum = "#4A2148";
const ivory = "#FBF6F0";
const rose = "#C4476F";

function mainMarkSvg(radius = 30) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="${radius}" fill="${plum}"/><g fill="${ivory}"><rect x="30" y="30" width="12" height="68" rx="6"/><rect x="30" y="30" width="46" height="12" rx="6"/><rect x="30" y="58" width="36" height="12" rx="6"/><rect x="30" y="86" width="46" height="12" rx="6"/></g><circle cx="90" cy="64" r="7.5" fill="${rose}"/></svg>`;
}

function simpleFaviconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="26" fill="${plum}"/><g fill="${ivory}"><rect x="32" y="28" width="18" height="72" rx="6"/><rect x="32" y="28" width="62" height="16" rx="6"/><rect x="32" y="56" width="48" height="16" rx="6"/><rect x="32" y="84" width="62" height="16" rx="6"/></g></svg>`;
}

async function pngFromSvg(svg, size, { opaque = false } = {}) {
  let image = sharp(Buffer.from(svg)).resize(size, size);
  if (opaque) image = image.flatten({ background: plum });
  return image.png().toBuffer();
}

function makeIco(pngEntries) {
  const headerLength = 6 + pngEntries.length * 16;
  const header = Buffer.alloc(headerLength);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngEntries.length, 4);

  let offset = headerLength;
  pngEntries.forEach(({ size, data }, index) => {
    const position = 6 + index * 16;
    header.writeUInt8(size, position);
    header.writeUInt8(size, position + 1);
    header.writeUInt8(0, position + 2);
    header.writeUInt8(0, position + 3);
    header.writeUInt16LE(1, position + 4);
    header.writeUInt16LE(32, position + 6);
    header.writeUInt32LE(data.length, position + 8);
    header.writeUInt32LE(offset, position + 12);
    offset += data.length;
  });

  return Buffer.concat([header, ...pngEntries.map(({ data }) => data)]);
}

const appDir = path.join(root, "app");
const publicIconsDir = path.join(root, "public", "icons");
await mkdir(publicIconsDir, { recursive: true });
await writeFile(path.join(appDir, "icon.svg"), simpleFaviconSvg(), "utf8");

const generated = [];
const outputPng = async (relativePath, svg, size, options) => {
  const filePath = path.join(root, relativePath);
  const data = await pngFromSvg(svg, size, options);
  await writeFile(filePath, data);
  const metadata = await sharp(data).metadata();
  generated.push({ file: relativePath, width: metadata.width, height: metadata.height, hasAlpha: metadata.hasAlpha });
};

await outputPng("app/apple-icon.png", mainMarkSvg(0), 180, { opaque: true });
await outputPng("public/icons/icon-192.png", mainMarkSvg(30), 192);
await outputPng("public/icons/icon-512.png", mainMarkSvg(30), 512);
await outputPng("public/icons/maskable-512.png", mainMarkSvg(0), 512, { opaque: true });

const faviconSvg = simpleFaviconSvg();
const faviconEntries = [];
for (const size of [16, 32, 48]) {
  faviconEntries.push({ size, data: await pngFromSvg(faviconSvg, size) });
}
await writeFile(path.join(appDir, "favicon.ico"), makeIco(faviconEntries));

console.log(JSON.stringify({
  generated: ["app/icon.svg", "app/favicon.ico", ...generated.map(({ file }) => file)],
  pngMetadata: generated,
  faviconPngEntrySizes: faviconEntries.map(({ size }) => size),
}, null, 2));
