import { describe, expect, test } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  createEditor,
} from "lexical";
import { $applySelectionResponseRules } from "@/components/editor/mainLexicalEditor/floatingToolbar/applySelectionResponseRules";
import {
  createAsteriskItalicRule,
  createEmDashRule,
} from "@/features/response-rules/responseRules";
import {
  transformResponseRuns,
  parseResponseItalics,
} from "@/features/response-rules/formattedResponse";

describe("formatted response rules", () => {
  test("recognizes paired single asterisks and leaves bold, escapes, bullets, and unmatched markers alone", () => {
    const text =
      "*Title* and *I am mature,*; **bold**, \\*literal*, * unmatched\n* bullet";
    const runs = parseResponseItalics(text);
    expect(runs.filter((run) => run.format & 2).map((run) => run.text)).toEqual(
      ["Title", "I am mature,"],
    );
    expect(runs.map((run) => run.text).join("")).toContain(
      "**bold**, \\*literal*, * unmatched\n* bullet",
    );
  });

  test("applies standard JS captures, lookarounds, and prefix/suffix replacements", () => {
    const rule = {
      ...createEmDashRule(),
      pattern: "(?<=a)(b)",
      replacement: "$1-$`-$'",
    };
    const input = "abc";
    const result = transformResponseRuns(
      [{ text: input, format: 1, style: "" }],
      [rule],
      "sceneBeat",
    );
    expect(result.map((run) => run.text).join("")).toBe(
      input.replace(new RegExp(rule.pattern, rule.flags), rule.replacement),
    );
  });

  test("changes only selected text, preserves mixed styles and paragraphs, and creates true italic nodes", () => {
    const editor = createEditor({
      onError: (error) => {
        throw error;
      },
    });
    editor.update(
      () => {
        const first = $createTextNode("OUT— *stay* The risk—real. *Italic ");
        const bold = $createTextNode("bold")
          .toggleFormat("bold")
          .setStyle("color: red;");
        const last = $createTextNode("* ends. OUT— *stay*");
        $getRoot().append($createParagraphNode().append(first, bold, last));
        const selection = first.select(
          "OUT— *stay* ".length,
          first.getTextContentSize(),
        );
        selection.focus.set(last.getKey(), "* ends.".length, "text");
        expect(
          $applySelectionResponseRules([
            createEmDashRule(),
            createAsteriskItalicRule(),
          ]),
        ).toBe(true);
        expect($getRoot().getTextContent()).toBe(
          "OUT— *stay* The risk, real. Italic bold ends. OUT— *stay*",
        );
        const texts = $getRoot().getAllTextNodes();
        expect(
          texts.find((node) => node.getTextContent() === "bold")?.getFormat(),
        ).toBe(3);
        expect(
          texts.find((node) => node.getTextContent() === "bold")?.getStyle(),
        ).toBe("color: red;");
        const selected = $getSelection();
        expect($isRangeSelection(selected) && selected.getTextContent()).toBe(
          "The risk, real. Italic bold ends.",
        );
      },
      { discrete: true },
    );
    const snapshot = JSON.stringify(editor.getEditorState().toJSON());
    const restored = createEditor({
      onError: (error) => {
        throw error;
      },
    });
    restored.setEditorState(restored.parseEditorState(snapshot));
    expect(restored.getEditorState().toJSON()).toEqual(
      editor.getEditorState().toJSON(),
    );
  });

  test("preserves separate paragraphs in a backward selection", () => {
    const editor = createEditor({
      onError: (error) => {
        throw error;
      },
    });
    editor.update(
      () => {
        const a = $createTextNode("One—two");
        const b = $createTextNode("*Three*—four");
        $getRoot().append(
          $createParagraphNode().append(a),
          $createParagraphNode().append(b),
        );
        const selection = b.select(
          b.getTextContentSize(),
          b.getTextContentSize(),
        );
        selection.focus.set(a.getKey(), 0, "text");
        $applySelectionResponseRules([
          createEmDashRule(),
          createAsteriskItalicRule(),
        ]);
        expect($getRoot().getChildrenSize()).toBe(2);
        expect(
          $getRoot()
            .getChildren()
            .map((node) => node.getTextContent()),
        ).toEqual(["One, two", "Three, four"]);
        const selected = $getSelection();
        expect($isRangeSelection(selected) && selected.isBackward()).toBe(true);
      },
      { discrete: true },
    );
  });
});
