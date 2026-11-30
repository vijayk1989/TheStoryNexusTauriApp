import { describe, expect, test } from "vitest";
import {
  applyResponseRules,
  createBrailleSpaceRule,
  createEmDashRule,
  createAsteriskItalicRule,
  getResponseRules,
  responseRuleError,
} from "@/features/response-rules/responseRules";

describe("response rules", () => {
  test('replaces em dashes and adjacent spaces with comma-space without changing hyphens', () => {
    expect(applyResponseRules('The risk was real—a girl—yet safe. sun-faded — still.', [createEmDashRule()], 'sceneBeat')).toBe('The risk was real, a girl, yet safe. sun-faded, still.');
  });

  test('italic rules retain Markdown in textual responses and respect target switches', () => {
    const rule = { ...createAsteriskItalicRule(), pattern: '\\[(.+?)\\]', brainstorm: false };
    expect(applyResponseRules('[quiet words]', [rule], 'sceneBeat')).toBe('*quiet words*');
    expect(applyResponseRules('[quiet words]', [rule], 'brainstorm')).toBe('[quiet words]');
  });
  test("replaces every braille blank without changing other whitespace", () => {
    expect(
      applyResponseRules(
        "A\u2800\u2800B\nC\tD\u00a0E",
        getResponseRules(),
        "sceneBeat",
      ),
    ).toBe("A  B\nC\tD\u00a0E");
  });

  test("runs in order with capture replacements, flags, and target selection", () => {
    const first = {
      ...createBrailleSpaceRule(),
      pattern: "(hello)",
      flags: "gi",
      replacement: "$1 world",
    };
    const second = {
      ...first,
      id: "second",
      pattern: "world",
      replacement: "there",
      brainstorm: false,
    };
    expect(
      applyResponseRules("Hello HELLO", [first, second], "sceneBeat"),
    ).toBe("Hello there HELLO there");
    expect(applyResponseRules("Hello", [first, second], "brainstorm")).toBe(
      "Hello world",
    );
    expect(
      applyResponseRules("Hello", [{ ...first, enabled: false }], "sceneBeat"),
    ).toBe("Hello");
  });

  test("handles empty replacements and skips invalid patterns or flags", () => {
    const rule = { ...createBrailleSpaceRule(), pattern: ".", replacement: "" };
    expect(applyResponseRules("abc", [rule], "sceneBeat")).toBe("");
    expect(responseRuleError({ ...rule, pattern: "[" })).toBeTruthy();
    expect(responseRuleError({ ...rule, flags: "gg" })).toBeTruthy();
    expect(
      applyResponseRules("abc", [{ ...rule, pattern: "[" }], "sceneBeat"),
    ).toBe("abc");
  });

  test("preserves an intentionally empty list and snapshots rule edits", () => {
    expect(getResponseRules([])).toEqual([]);
    const original = [createBrailleSpaceRule()];
    const snapshot = getResponseRules(original);
    original[0].replacement = "changed";
    expect(applyResponseRules("\u2800", snapshot, "brainstorm")).toBe(" ");
  });
});
