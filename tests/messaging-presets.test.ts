import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Intent } from "../prisma/generated/enums";
import { getPreset, listPresetsForIntent, presetAppliesToIntent, PRESETS, resolvePresetText } from "../lib/messaging/presets";
import { kampalaDay } from "../lib/messaging/time";

vi.mock("server-only", () => ({}));

const INTENTS: Intent[] = ["DATING", "MARRIAGE", "FRIENDS", "MEETUPS"];

describe("message presets", () => {
  it("matches every key and exact text in Appendix A", () => {
    const docs = readFileSync(path.resolve(process.cwd(), "docs/DATA_MODEL_AND_AUTHORIZATION.md"), "utf8");
    const category: Record<string, "ANY" | Intent> = {
      Any: "ANY", Dating: "DATING", Marriage: "MARRIAGE", "Make New Friends": "FRIENDS", Meetups: "MEETUPS",
    };
    const rows = [...docs.matchAll(/^\| ([A-Z]{3}_\d{2}|ANY_\d{2}) \| (Any|Dating|Marriage|Make New Friends|Meetups) \| (.+) \|$/gm)]
      .map(([, key, appliesTo, text]) => ({ key, appliesTo: category[appliesTo!], text }));
    expect(rows).toHaveLength(23);
    expect(PRESETS).toEqual(rows);
  });

  it("has 23 unique presets in the expected groups", () => {
    expect(PRESETS).toHaveLength(23);
    expect(new Set(PRESETS.map(({ key }) => key)).size).toBe(23);
    expect(PRESETS.filter(({ appliesTo }) => appliesTo === "ANY")).toHaveLength(7);
    for (const intent of INTENTS) expect(PRESETS.filter(({ appliesTo }) => appliesTo === intent)).toHaveLength(4);
  });

  it("applies ANY presets to every intent and intent presets only to their intent", () => {
    for (const intent of INTENTS) expect(presetAppliesToIntent("ANY_01", intent)).toBe(true);
    expect(presetAppliesToIntent("DAT_01", "DATING")).toBe(true);
    expect(presetAppliesToIntent("DAT_01", "MARRIAGE")).toBe(false);
    expect(presetAppliesToIntent("MAR_01", "DATING")).toBe(false);
    expect(presetAppliesToIntent("UNKNOWN", "DATING")).toBe(false);
  });

  it("lists the seven ANY presets before the four matching intent presets", () => {
    for (const intent of INTENTS) {
      const list = listPresetsForIntent(intent);
      expect(list).toHaveLength(11);
      expect(list.slice(0, 7).map(({ appliesTo }) => appliesTo)).toEqual(Array(7).fill("ANY"));
      expect(list.slice(7).map(({ appliesTo }) => appliesTo)).toEqual(Array(4).fill(intent));
    }
  });

  it("looks up preset definitions and text", () => {
    expect(getPreset("ANY_01")).toEqual(PRESETS[0]);
    expect(resolvePresetText("ANY_01")).toBe(PRESETS[0]?.text);
    expect(resolvePresetText("UNKNOWN")).toBeUndefined();
  });

  it("uses the Africa/Kampala day boundaries including month and year rollover", () => {
    expect(kampalaDay(new Date("2026-12-10T20:59:59.999Z"))).toBe("2026-12-10");
    expect(kampalaDay(new Date("2026-12-10T21:00:00.000Z"))).toBe("2026-12-11");
    expect(kampalaDay(new Date("2026-12-31T21:00:00.000Z"))).toBe("2027-01-01");
    expect(kampalaDay(new Date("2026-12-10T00:00:00.000Z"))).toBe("2026-12-10");
  });

  it("does not opt into Next.js caching in the messaging sources", () => {
    const directory = path.resolve(process.cwd(), "lib/messaging");
    const source = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
      .map((entry) => readFileSync(path.join(directory, entry.name), "utf8"))
      .join("\n");
    expect(source).not.toContain("use cache");
  });
});
