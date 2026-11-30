import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useParallelGeneration } from "@/features/agents/hooks/useParallelGeneration";
import { aiService } from "@/services/ai/AIService";
import { db } from "@/services/database";
import { createBrailleSpaceRule } from "@/features/response-rules/responseRules";
import { resetTestDb } from "./testDb";

const messages = [{ role: "user" as const, content: "x\u2800x" }];
vi.mock("@/features/prompts/services/promptParser", () => ({
  createPromptParser: () => ({ parse: async () => ({ messages }) }),
}));

beforeEach(resetTestDb);
afterEach(cleanup);

test("finalizes each parallel response once without rewriting the shared prompt", async () => {
  const model = {
    id: "local/fixture",
    name: "Fixture",
    provider: "local" as const,
  };
  await db.prompts.put({
    id: "parallel",
    name: "Parallel",
    createdAt: new Date(),
    promptType: "scene_beat",
    messages,
    allowedModels: [model],
  });
  vi.spyOn(aiService, "getSettings").mockReturnValue({
    id: "settings",
    createdAt: new Date(),
    availableModels: [],
    responseRules: [
      createBrailleSpaceRule(),
      {
        ...createBrailleSpaceRule(),
        id: "expand",
        pattern: "x",
        replacement: "xx",
      },
    ],
  });
  vi.spyOn(aiService, "getGenerationModel").mockReturnValue(model);
  const generate = vi
    .spyOn(aiService, "generateWithLocalModel")
    .mockResolvedValue(new Response(""));
  vi.spyOn(aiService, "processStreamedResponse").mockImplementation(
    async (_response, token, complete) => {
      token("x\u2800");
      token("x");
      complete();
    },
  );
  const { result } = renderHook(useParallelGeneration);
  await act(async () =>
    result.current.generateParallel(
      { promptId: "parallel", storyId: "story" },
      [model, model],
    ),
  );
  expect(result.current.responses.map((reply) => reply.text)).toEqual([
    "xx xx",
    "xx xx",
  ]);
  expect(result.current.allComplete).toBe(true);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls[0][0]).toEqual(messages);
  expect(messages[0].content).toBe("x\u2800x");
});
