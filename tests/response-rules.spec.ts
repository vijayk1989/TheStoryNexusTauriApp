/// <reference path="./e2e-globals.d.ts" />
import { expect, test } from "@playwright/test";
import { installPaidProviderGuard } from "./local-llm";

const RAW = "Mara\u2800opens the door.";
const CLEAN = "Mara opens the door.";

test.beforeEach(async ({ page }) => {
  await installPaidProviderGuard(page);
  await page.route("http://localhost:1234/**", (route) =>
    route.fulfill({
      json: { data: [{ id: "fixture-rules", object: "model" }] },
    }),
  );
  await page.goto("/");
  await page.waitForFunction(
    () => !!window.__STORY_NEXUS_E2E__?.getEditorSnapshot().currentChapterId,
  );
  await page.evaluate(() =>
    window.__STORY_NEXUS_E2E__!.configureLocalLLM({
      apiUrl: "http://localhost:1234/v1",
      modelId: "fixture-rules",
    }),
  );
  await page.evaluate((raw) => {
    const original = window.fetch.bind(window);
    const requests: unknown[] = [];
    Object.assign(window, { responseRuleRequests: requests });
    window.fetch = async (input, init) => {
      if (
        String(input).startsWith("http://localhost:1234/") &&
        String(input).endsWith("/chat/completions")
      ) {
        requests.push(JSON.parse(String(init?.body)));
        return new Response(
          new ReadableStream({
            start(controller) {
              const content =
                (window as unknown as { responseRuleFixtureText?: string })
                  .responseRuleFixtureText || raw;
              for (const part of [content.slice(0, 5), content.slice(5)]) {
                controller.enqueue(
                  new TextEncoder().encode(
                    `data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`,
                  ),
                );
              }
              controller.close();
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return original(input, init);
    };
  }, RAW);
});

test("presets format completed responses and selection cleanup supports undo without generation", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Response Rules", exact: true })
    .click();
  const panel = page.getByRole("dialog", {
    name: "Response Rules",
    exact: true,
  });
  await expect(panel.getByRole('group')).toHaveCount(3);
  await panel
    .getByLabel("Test text", { exact: true })
    .fill("The risk—*a quiet thought*—yet safe.");
  await expect(panel.getByLabel("Result", { exact: true })).toHaveValue(
    "The risk, *a quiet thought*, yet safe.",
  );
  await expect(panel.getByLabel("Formatted result").locator("em")).toHaveText(
    "a quiet thought",
  );
  await panel.getByRole("button", { name: "Save rules" }).click();
  await expect(
    page.getByText("Response rules saved", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    Object.assign(window, {
      responseRuleFixtureText: "The risk—*a quiet thought*—yet safe.",
    });
    return window.__STORY_NEXUS_E2E__!.placeCursorAtTopLevelNode(0, "end");
  });
  await page.keyboard.press("Alt+S");
  const beat = page.getByTestId("scene-beat-block").filter({ visible: true });
  await beat
    .getByTestId("scene-beat-command")
    .fill("Write *unchanged*—prompt.");
  await beat.getByTestId("scene-beat-generate").click();
  await expect(beat.getByTestId("scene-beat-accept")).toBeVisible();
  await expect(beat.getByTestId("scene-beat-output").locator("em")).toHaveText(
    "a quiet thought",
  );
  await beat.getByTestId("scene-beat-accept").click();
  const prose = page.locator(
    ".sn-generated-prose:visible .sn-generated-prose-content",
  );
  await expect(prose).toHaveText("The risk, a quiet thought, yet safe.");
  await expect(prose.locator(".sn-main-editor-text-italic")).toHaveText(
    "a quiet thought",
  );

  // Insert existing manuscript text, then select its interior using the editor's keyboard behavior.
  await page.evaluate(() =>
    window.__STORY_NEXUS_E2E__!.placeCursorAtTopLevelNode(0, "start"),
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  const text = "Outside—keep. Selected—*italic words*. Outside—keep.";
  await page.keyboard.insertText(text);
  await page.evaluate(() => {
    const editor = document.querySelector('[aria-label="Chapter editor"]')!;
    const walker = document.createTreeWalker(editor.firstElementChild!, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode()!;
    const start = 'Outside—keep. '.length;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + 'Selected—*italic words*.'.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Selected—*italic words*.');
  await page
    .getByRole("button", { name: "Apply response rules", exact: true })
    .click();
  const editor = page.locator('[aria-label="Chapter editor"]:visible');
  await expect(editor).toContainText(
    "Outside—keep. Selected, italic words. Outside—keep.",
  );
  await expect(
    editor
      .locator(".sn-main-editor-text-italic")
      .filter({ hasText: "italic words" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { responseRuleRequests: unknown[] })
          .responseRuleRequests.length,
    ),
  ).toBe(1);
  await page.keyboard.press("Control+z");
  await expect(editor).toContainText(text);
  await page.keyboard.press("Control+y");
  await expect(editor).toContainText(
    "Outside—keep. Selected, italic words. Outside—keep.",
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__STORY_NEXUS_E2E__!.getPersistedChapterContent(),
      ),
    )
    .toContain("italic words");
  await page.reload();
  await expect(
    page.locator('[aria-label="Chapter editor"]:visible'),
  ).toContainText("Outside—keep. Selected, italic words. Outside—keep.");
  await expect(
    page.locator(".sn-generated-prose:visible .sn-main-editor-text-italic"),
  ).toHaveText("a quiet thought");
});

test("cleans SceneBeat generation and regeneration, preserves sent prompts, and accepts persisted clean prose", async ({
  page,
}) => {
  await page.evaluate(() =>
    window.__STORY_NEXUS_E2E__!.placeCursorAtTopLevelNode(0, "end"),
  );
  await page.keyboard.press("Alt+S");
  const beat = page.getByTestId("scene-beat-block").filter({ visible: true });
  await beat.getByTestId("scene-beat-command").fill(RAW);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__STORY_NEXUS_E2E__!.getPersistedChapterContent(),
      ),
    )
    .toContain("scene-beat");
  await beat.getByTestId("scene-beat-generate").click();
  await expect(beat.getByTestId("scene-beat-accept")).toBeVisible();
  await expect(beat.getByTestId("scene-beat-output")).toHaveText(CLEAN);
  expect(
    await page.evaluate(() =>
      JSON.stringify(
        (window as unknown as { responseRuleRequests: unknown[] })
          .responseRuleRequests,
      ),
    ),
  ).toContain(RAW);
  await beat.getByRole("button", { name: "Regenerate", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Regenerate Response" });
  await dialog.getByRole("textbox").fill(`Expand ${RAW}`);
  await dialog.getByRole("button", { name: "Regenerate", exact: true }).click();
  await expect(beat.getByTestId("scene-beat-accept")).toBeVisible();
  await expect(beat.getByTestId("scene-beat-output")).toHaveText(CLEAN);
  expect(
    await page.evaluate(() =>
      JSON.stringify(
        (window as unknown as { responseRuleRequests: unknown[] })
          .responseRuleRequests,
      ),
    ),
  ).toContain(`Expand ${RAW}`);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__STORY_NEXUS_E2E__!.getPersistedChapterContent(),
      ),
    )
    .toContain(`"generatedContent":"${CLEAN}"`);
  await page.reload();
  await expect(beat.getByTestId("scene-beat-output")).toHaveText(CLEAN);
  await beat.getByTestId("scene-beat-accept").click();
  await expect(
    page.locator(".sn-generated-prose:visible .sn-generated-prose-content"),
  ).toHaveText(CLEAN);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__STORY_NEXUS_E2E__!.getPersistedChapterContent(),
      ),
    )
    .toContain(CLEAN);
});

test("cleans only Brainstorm assistant replies and preserves them after reload", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Brainstorm", exact: true });
  await panel
    .getByRole("button", { name: "Start New Brainstorm", exact: true })
    .click();
  const title = await panel
    .getByRole("button", { name: /^New Chat / })
    .innerText();
  await panel.getByPlaceholder("Type your message...").fill(RAW);
  await panel
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Regen", exact: true }),
  ).toBeEnabled();
  await expect(panel).toContainText(CLEAN);
  await expect(panel).toContainText(RAW);
  expect(
    await page.evaluate(() =>
      JSON.stringify(
        (window as unknown as { responseRuleRequests: unknown[] })
          .responseRuleRequests,
      ),
    ),
  ).toContain(RAW);
  await page.reload();
  await page.waitForFunction(
    () => !!window.__STORY_NEXUS_E2E__?.getEditorSnapshot().currentChapterId,
  );
  await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
  await page
    .getByRole("button", { name: "Select a chat", exact: true })
    .click();
  await page.getByRole("menuitem").filter({ hasText: title }).click();
  await expect(panel).toContainText(CLEAN);
  await expect(panel).toContainText(RAW);
});
