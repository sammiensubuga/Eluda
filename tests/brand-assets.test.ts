import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { contrastRatio } from "../app/profile/profile-copy";
import manifest from "../app/manifest";
import { metadata as termsMetadata } from "../app/terms/page";
import { metadata as privacyMetadata } from "../app/privacy/page";

const root = process.cwd();

function read(relativePath: string) {
  return readFileSync(path.join(root, relativePath));
}

function appSourceFiles(directory: string, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = path.posix.join(prefix, entry.name);
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return appSourceFiles(absolutePath, relativePath);
    return /\.(?:ts|tsx|css)$/.test(entry.name) ? [relativePath] : [];
  });
}

describe("Eluda brand assets and public pages", () => {
  it("keeps the homepage server-rendered and uses the inline mark", () => {
    const homepage = read("app/page.tsx").toString("utf8");
    expect(homepage).not.toMatch(/^\s*["']use client["']/);
    expect(homepage).not.toContain("use client");
    expect(homepage).not.toContain(["eluda", "logo"].join("_"));
    expect(homepage).not.toContain("next/image");
    expect(homepage).not.toContain("<img");
  });

  it("generates the required dimensions and opaque full-bleed PNGs", async () => {
    const expected = [
      ["app/apple-icon.png", 180, false],
      ["public/icons/icon-192.png", 192, true],
      ["public/icons/icon-512.png", 512, true],
      ["public/icons/maskable-512.png", 512, false],
    ] as const;

    for (const [file, dimension, hasAlpha] of expected) {
      const metadata = await sharp(read(file)).metadata();
      expect(metadata.width, file).toBe(dimension);
      expect(metadata.height, file).toBe(dimension);
      expect(metadata.hasAlpha, file).toBe(hasAlpha);
    }
  });

  it("writes an ICO header with three PNG entries", () => {
    const favicon = read("app/favicon.ico");
    expect(favicon.subarray(0, 4)).toEqual(Buffer.from([0, 0, 1, 0]));
    expect(favicon.readUInt16LE(4)).toBe(3);
    expect([0, 1, 2].map((index) => favicon.readUInt8(6 + index * 16))).toEqual([16, 32, 48]);
  });

  it("exposes the specified manifest icons and colors", () => {
    const data = manifest();
    expect(data.theme_color).toBe("#4A2148");
    expect(data.background_color).toBe("#FBF6F0");
    expect(data.icons).toEqual([
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
  });

  it("keeps the Terms and Privacy placeholders noindex", () => {
    expect(termsMetadata.robots).toEqual({ index: false, follow: false });
    expect(privacyMetadata.robots).toEqual({ index: false, follow: false });
  });

  it("keeps the approved foreground colors above AA contrast", () => {
    expect(contrastRatio("#FFFFFF", "#7A3F6E")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#6B5A69", "#FBF6F0")).toBeGreaterThanOrEqual(4.5);
  });

  it("finds no legacy muted colors anywhere under app", () => {
    const files = appSourceFiles(path.join(root, "app"));
    const matches: Array<{ file: string; color: string }> = [];
    for (const file of files) {
      const source = read(path.join("app", file)).toString("utf8");
      for (const match of source.matchAll(/#(?:9a8998|806e7e|8b7988)\b/gi)) {
        matches.push({ file, color: match[0].toLowerCase() });
      }
    }

    expect(matches).toEqual([]);
  });

  it("uses the shared server-rendered brand header on public and auth pages", () => {
    const header = read("app/brand-header.tsx").toString("utf8");
    const homepage = read("app/page.tsx").toString("utf8");
    const authPage = read("app/auth-page.tsx").toString("utf8");

    expect(header).not.toContain("use client");
    for (const file of ["app/page.tsx", "app/auth-page.tsx", "app/terms/page.tsx", "app/privacy/page.tsx"]) {
      expect(read(file).toString("utf8"), file).toContain("BrandHeader");
    }
    expect(homepage.match(/href="\/sign-in"/g)).toHaveLength(1);
    expect(homepage.indexOf('href="/sign-in"')).toBeGreaterThan(homepage.indexOf('href="/sign-up"'));
    expect(authPage).not.toContain('<Link href="/" aria-label="Eluda home" className="mb-8 self-center">');
  });
});
