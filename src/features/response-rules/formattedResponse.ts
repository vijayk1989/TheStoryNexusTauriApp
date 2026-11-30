import type { ResponseRule } from "@/types/story";
import { IS_ITALIC } from "lexical";
import {
  createAsteriskItalicRule,
  responseRuleError,
  type ResponseRuleTarget,
} from "./responseRules";

export interface ResponseTextRun {
  text: string;
  format: number;
  style: string;
}

function sliceRuns(
  runs: ResponseTextRun[],
  start: number,
  end: number,
): ResponseTextRun[] {
  let offset = 0;
  return runs.flatMap((run) => {
    const text = run.text.slice(
      Math.max(0, start - offset),
      Math.max(0, end - offset),
    );
    offset += run.text.length;
    return text ? [{ ...run, text }] : [];
  });
}

/** Keeps untouched text styles while applying each rule within one paragraph. */
export function transformResponseRuns(
  runs: ResponseTextRun[],
  rules: ResponseRule[],
  target: ResponseRuleTarget,
): ResponseTextRun[] {
  return rules.reduce((current, rule) => {
    if (!rule.enabled || !rule[target] || responseRuleError(rule))
      return current;
    const text = current.map((run) => run.text).join("");
    const flags = rule.flags.includes("g") ? rule.flags : `${rule.flags}g`;
    const matches = Array.from(text.matchAll(new RegExp(rule.pattern, flags)));
    if (!rule.flags.includes("g")) matches.splice(1);
    const result: ResponseTextRun[] = [];
    let cursor = 0;
    for (const match of matches) {
      const start = match.index!;
      const end = start + match[0].length;
      result.push(...sliceRuns(current, cursor, start));
      // Sticky replacement uses the full input so lookarounds and $`/$' retain JS semantics.
      const regex = new RegExp(
        rule.pattern,
        rule.flags.replace(/[gy]/g, "") + "y",
      );
      regex.lastIndex = start;
      const replaced = text.replace(regex, rule.replacement);
      const replacement = replaced.slice(
        start,
        replaced.length - (text.length - end),
      );
      if (replacement) {
        const source = sliceRuns(current, start, Math.max(end, start + 1))[0] ||
          current[current.length - 1] || { format: 0, style: "" };
        if (
          rule.action === "italic" &&
          rule.replacement === "$1" &&
          match[1] !== undefined
        ) {
          const captureStart = start + match[0].indexOf(match[1]);
          result.push(
            ...sliceRuns(
              current,
              captureStart,
              captureStart + match[1].length,
            ).map((run) => ({ ...run, format: run.format | IS_ITALIC })),
          );
        } else {
          result.push({
            text: replacement,
            style: source.style,
            format:
              rule.action === "italic"
                ? source.format | IS_ITALIC
                : source.format,
          });
        }
      }
      cursor = end;
    }
    result.push(...sliceRuns(current, cursor, text.length));
    return result;
  }, runs);
}

export function parseResponseItalics(text: string): ResponseTextRun[] {
  return transformResponseRuns(
    [{ text, format: 0, style: "" }],
    [createAsteriskItalicRule()],
    "sceneBeat",
  );
}
