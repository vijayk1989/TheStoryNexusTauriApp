import type { ResponseRule } from "@/types/story";

export type ResponseRuleTarget = "sceneBeat" | "brainstorm";

export function createBrailleSpaceRule(): ResponseRule {
  return {
    id: "braille-spaces",
    name: "Convert braille blanks to spaces",
    pattern: "\\u2800",
    flags: "g",
    replacement: " ",
    enabled: true,
    sceneBeat: true,
    brainstorm: true,
  };
}

export function createEmDashRule(): ResponseRule {
  return {
    ...createBrailleSpaceRule(),
    id: "em-dashes",
    name: "Replace em dashes with commas",
    pattern: "[ \\t]*—[ \\t]*",
    replacement: ", ",
  };
}

export function createAsteriskItalicRule(): ResponseRule {
  return {
    ...createBrailleSpaceRule(),
    id: "asterisk-italics",
    name: "Format paired asterisks as italics",
    action: "italic",
    pattern: "(?<![\\\\*])\\*(?![\\s*])([^*\\r\\n]*?[^*\\s\\\\])\\*(?!\\*)",
    replacement: "$1",
  };
}

export function hasItalicResponseRule(
  rules: ResponseRule[],
  target: ResponseRuleTarget,
): boolean {
  return rules.some(
    (rule) =>
      rule.enabled &&
      rule[target] &&
      rule.action === "italic" &&
      !responseRuleError(rule),
  );
}

export function getResponseRules(rules?: ResponseRule[]): ResponseRule[] {
  return (rules ?? [createBrailleSpaceRule(), createEmDashRule(), createAsteriskItalicRule()]).map((rule) => ({ ...rule }));
}

export function responseRuleError(rule: ResponseRule): string | undefined {
  if (!rule.name.trim()) return "Enter a rule name.";
  if (!rule.pattern) return "Enter a find pattern.";
  if (rule.action !== undefined && !["replace", "italic"].includes(rule.action))
    return "Unknown rule action.";
  try {
    new RegExp(rule.pattern, rule.flags);
  } catch (error) {
    return error instanceof Error
      ? error.message
      : "Invalid regular expression.";
  }
}

/** Call only at the end of a user-facing response, never while building requests. */
export function applyResponseRules(
  text: string,
  rules: ResponseRule[],
  target: ResponseRuleTarget,
): string {
  return rules.reduce((result, rule) => {
    if (!rule.enabled || !rule[target] || responseRuleError(rule))
      return result;
    return result.replace(
      new RegExp(rule.pattern, rule.flags),
      rule.action === "italic" ? `*${rule.replacement}*` : rule.replacement,
    );
  }, text);
}

export function isResponseRule(value: unknown): value is ResponseRule {
  if (!value || typeof value !== "object") return false;
  const rule = value as ResponseRule;
  return (
    ["id", "name", "pattern", "flags", "replacement"].every(
      (key) => typeof rule[key as keyof ResponseRule] === "string",
    ) &&
    ["enabled", "sceneBeat", "brainstorm"].every(
      (key) => typeof rule[key as keyof ResponseRule] === "boolean",
    ) &&
    !responseRuleError(rule)
  );
}
