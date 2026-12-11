import "server-only";

import type { Intent } from "../../prisma/generated/enums";

export type PresetDefinition = { key: string; appliesTo: "ANY" | Intent; text: string };

export const PRESETS: readonly PresetDefinition[] = Object.freeze([
  { key: "ANY_01", appliesTo: "ANY", text: "Hi! Your profile caught my eye. How's your day going?" },
  { key: "ANY_02", appliesTo: "ANY", text: "Oli otya? I'd love to get to know you a little." },
  { key: "ANY_03", appliesTo: "ANY", text: "Hello! What's the best part of your week so far?" },
  { key: "ANY_04", appliesTo: "ANY", text: "Hi there! If you could be anywhere in Uganda right now, where would it be?" },
  { key: "ANY_05", appliesTo: "ANY", text: "Hey! What's something you're really enjoying lately?" },
  { key: "ANY_06", appliesTo: "ANY", text: "Hi! You seem like someone with good stories. What's one you love telling?" },
  { key: "ANY_07", appliesTo: "ANY", text: "Hello! Tea, coffee or juice: where do you stand?" },
  { key: "DAT_01", appliesTo: "DATING", text: "Hi! I'd love to take things slowly and see where a conversation goes." },
  { key: "DAT_02", appliesTo: "DATING", text: "Hey! What does a perfect weekend look like for you?" },
  { key: "DAT_03", appliesTo: "DATING", text: "Hello! What's something small that always makes you smile?" },
  { key: "DAT_04", appliesTo: "DATING", text: "Hi! What are you looking for here? I'm looking for someone genuine." },
  { key: "MAR_01", appliesTo: "MARRIAGE", text: "Hello! I'm here looking for something serious and lasting. What about you?" },
  { key: "MAR_02", appliesTo: "MARRIAGE", text: "Hi! What do you value most in a life partner?" },
  { key: "MAR_03", appliesTo: "MARRIAGE", text: "Hey! Family matters a lot to me. How about you?" },
  { key: "MAR_04", appliesTo: "MARRIAGE", text: "Hi! I'd like to get to know you with a serious future in mind. Can we talk?" },
  { key: "FRI_01", appliesTo: "FRIENDS", text: "Hi! I'm here to meet good people. What do you like doing for fun?" },
  { key: "FRI_02", appliesTo: "FRIENDS", text: "Hello! What kind of music are you into these days?" },
  { key: "FRI_03", appliesTo: "FRIENDS", text: "Hey! Any good place in Kampala you'd recommend?" },
  { key: "FRI_04", appliesTo: "FRIENDS", text: "Hi! What's the last thing that made you laugh properly?" },
  { key: "MEE_01", appliesTo: "MEETUPS", text: "Hi! I'd like to meet up soon if we get along. Are you free this week?" },
  { key: "MEE_02", appliesTo: "MEETUPS", text: "Hello! I'm not one for long chatting. Coffee sometime if we click?" },
  { key: "MEE_03", appliesTo: "MEETUPS", text: "Hey! Would you be up for meeting in person soon?" },
  { key: "MEE_04", appliesTo: "MEETUPS", text: "Hi! I'd rather meet than text for days. What area are you in?" },
]);

export function getPreset(key: string): PresetDefinition | undefined {
  return PRESETS.find((preset) => preset.key === key);
}

export function presetAppliesToIntent(key: string, intent: Intent): boolean {
  const preset = getPreset(key);
  return Boolean(preset && (preset.appliesTo === "ANY" || preset.appliesTo === intent));
}

export function listPresetsForIntent(intent: Intent): PresetDefinition[] {
  return PRESETS.filter((preset) => preset.appliesTo === "ANY" || preset.appliesTo === intent);
}

export function resolvePresetText(key: string): string | undefined {
  return getPreset(key)?.text;
}
