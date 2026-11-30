import {
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type TextNode,
} from "lexical";
import type { ResponseRule } from "@/types/story";
import { transformResponseRuns } from "@/features/response-rules/formattedResponse";
import { $isInDisabledProse } from "../utils/activeProse";

/** Explicit local edit; never used by prompt construction. */
export function $applySelectionResponseRules(rules: ResponseRule[]): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || selection.isCollapsed()) return false;
  if (
    selection
      .getNodes()
      .some(
        (node) => node.getType() === "scene-beat" || $isInDisabledProse(node),
      )
  )
    return false;
  const backward = selection.isBackward();
  const groups: TextNode[][] = [];
  let group: TextNode[] = [];
  for (const node of selection.extract()) {
    if (!$isTextNode(node) || !node.isSimpleText()) {
      group = [];
      continue;
    }
    if (
      !group.length ||
      group[0].getParent()?.getKey() !== node.getParent()?.getKey()
    ) {
      group = [];
      groups.push(group);
    }
    group.push(node);
  }
  let changed = false;
  let first: TextNode | undefined;
  let last: TextNode | undefined;
  for (const nodes of groups) {
    const original = nodes.map((node) => ({
      text: node.getTextContent(),
      format: node.getFormat(),
      style: node.getStyle(),
    }));
    const result = transformResponseRuns(original, rules, "sceneBeat");
    if (JSON.stringify(original) === JSON.stringify(result)) {
      first ??= nodes[0];
      last = nodes[nodes.length - 1];
      continue;
    }
    changed = true;
    for (const run of result) {
      const replacement = $createTextNode(run.text)
        .setFormat(run.format)
        .setStyle(run.style);
      nodes[0].insertBefore(replacement);
      first ??= replacement;
      last = replacement;
    }
    for (const node of nodes) node.remove();
  }
  if (first?.isAttached() && last?.isAttached()) {
    selection.setTextNodeRange(
      backward ? last : first,
      backward ? last.getTextContentSize() : 0,
      backward ? first : last,
      backward ? 0 : last.getTextContentSize(),
    );
    $setSelection(selection);
  }
  return changed;
}
