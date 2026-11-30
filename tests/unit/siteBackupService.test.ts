import { beforeEach, describe, expect, test } from "vitest";

import { db } from "@/services/database";
import { createSiteBackupPayload, siteBackupService } from "@/services/siteBackupService";
import type { AgentPreset, PipelinePreset } from "@/types/story";
import { resetTestDb } from "./testDb";
import { createBrailleSpaceRule } from '@/features/response-rules/responseRules';

describe("siteBackupService", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  test('backs up response rules without secrets and merges them without duplicating rules', async () => {
    await seedBackupGraph();
    const rule = { ...createBrailleSpaceRule(), id: 'custom', name: 'Custom cleanup', pattern: 'x', replacement: 'y', action: 'italic' as const };
    await db.aiSettings.update('unit-settings', { responseRules: [rule] });
    const { backup } = await createSiteBackupPayload();
    expect(backup.data.responseRules).toEqual([rule]);
    expect(JSON.stringify(backup)).not.toContain('should-not-export');
    await db.aiSettings.update('unit-settings', { responseRules: [] });
    await siteBackupService.importSiteBackup(JSON.stringify(backup));
    await siteBackupService.importSiteBackup(JSON.stringify(backup));
    const settings = await db.aiSettings.get('unit-settings');
    expect(settings?.responseRules).toHaveLength(1);
    expect(settings?.responseRules?.[0]).toMatchObject({ pattern: 'x', replacement: 'y', action: 'italic' });
    expect(settings?.openaiKey).toBe('should-not-export');
  });

  test('rejects malformed imported response rules before adding content', async () => {
    await seedBackupGraph();
    const { backup } = await createSiteBackupPayload();
    backup.data.responseRules = [{ ...createBrailleSpaceRule(), pattern: '[' }];
    await expect(siteBackupService.importSiteBackup(JSON.stringify(backup))).rejects.toThrow('Invalid response rules');
    expect(await db.stories.count()).toBe(1);
  });

  test('restores an empty rule list and preserves intentionally repeated rules', async () => {
    await seedBackupGraph();
    await db.aiSettings.update('unit-settings', { responseRules: [] });
    const { backup } = await createSiteBackupPayload();
    await db.aiSettings.update('unit-settings', { responseRules: undefined });
    await siteBackupService.importSiteBackup(JSON.stringify(backup));
    expect((await db.aiSettings.get('unit-settings'))?.responseRules).toEqual([]);
    backup.data.responseRules = [createBrailleSpaceRule(), { ...createBrailleSpaceRule(), id: 'repeat' }];
    await siteBackupService.importSiteBackup(JSON.stringify(backup));
    await siteBackupService.importSiteBackup(JSON.stringify(backup));
    expect((await db.aiSettings.get('unit-settings'))?.responseRules).toHaveLength(2);
  });

  test("exports written content while excluding API settings and image bytes", async () => {
    await seedBackupGraph();

    const { backup, summary } = await createSiteBackupPayload();
    const serialized = JSON.stringify(backup);

    expect(summary).toMatchObject({
      stories: 1,
      chapters: 1,
      lorebookEntries: 2,
      sceneBeats: 1,
      drafts: 1,
      aiChats: 1,
      notes: 1,
      prompts: 1,
      agentPresets: 1,
      pipelinePresets: 1,
      pipelineExecutions: 1,
      skippedImages: 1,
    });
    expect(serialized).not.toContain("should-not-export");
    expect(serialized).not.toContain("mediaBlobs");
    expect(backup.data.prompts.every((prompt) => !prompt.isSystem)).toBe(true);
    expect(backup.data.pipelinePresets.every((pipeline) => !pipeline.isSystem)).toBe(true);
  });

  test("imports as new content, remaps references, and preserves AI settings on delete", async () => {
    await seedBackupGraph();
    const { backup } = await createSiteBackupPayload();
    backup.data.lorebookEntries = backup.data.lorebookEntries.map((entry) => {
      const legacyEntry = { ...entry, tags: entry.aliases } as any;
      delete legacyEntry.aliases;
      return legacyEntry;
    });

    await siteBackupService.deleteAllUserContent();

    expect((await db.aiSettings.get("unit-settings"))?.openaiKey).toBe("should-not-export");
    expect(await db.prompts.get("scene-beat-system")).toBeTruthy();
    expect(await db.stories.count()).toBe(0);

    const result = await siteBackupService.importSiteBackup(JSON.stringify(backup));
    const importedStoryId = result.importedStoryIds[0];
    const importedStory = await db.stories.get(importedStoryId);
    const importedChapter = await db.chapters.where("storyId").equals(importedStoryId).first();
    const importedLore = await db.lorebookEntries
      .where("storyId")
      .equals(importedStoryId)
      .and((entry) => entry.name === "Unit Lore")
      .first();
    const importedPrompt = await db.prompts.where("name").equals("Unit Prompt (Imported)").first();
    const importedAgent = await db.agentPresets.where("name").equals("Unit Agent (Imported)").first();
    const importedPipeline = await db.pipelinePresets.where("name").equals("Unit Pipeline (Imported)").first();
    const importedExecution = await db.pipelineExecutions.where("storyId").equals(importedStoryId).first();
    const importedDraft = await db.drafts.where("storyId").equals(importedStoryId).first();

    expect(result.stories).toBe(1);
    expect(importedStory).toMatchObject({
      title: "Unit Story (Imported)",
      author: "Unit",
    });
    expect(importedStory?.id).not.toBe("unit-story");
    expect(importedChapter?.storyId).toBe(importedStoryId);
    expect(importedLore?.metadata?.relationships?.[0]?.targetId).not.toBe("unit-related-lore");
    expect(importedLore?.aliases).toEqual(["unit-lore"]);
    expect(importedLore?.tags).toEqual([]);
    expect(importedPipeline?.steps[0]?.agentPresetId).toBe(importedAgent?.id);
    expect(importedAgent?.id).not.toBe("unit-agent");
    expect(importedExecution?.pipelinePresetId).toBe(importedPipeline?.id);
    expect(importedPipeline?.id).not.toBe("unit-pipeline");
    expect(importedDraft?.promptId).toBe(importedPrompt?.id);
    expect(importedPrompt?.id).not.toBe("unit-prompt");
    expect(await db.mediaAssets.count()).toBe(0);
  });

  test('remaps universal prompt selections in SceneBeats, chapter snapshots, and Brainstorm chats', async () => {
    await seedBackupGraph();
    await db.prompts.add({
      id: 'universal', name: 'Universal', createdAt: new Date(), promptType: 'universal_system',
      messages: [{ role: 'system', content: 'Write vividly.' }], allowedModels: [],
    });
    const metadata = { universalSystemPromptId: 'universal', useMatchedChapter: true };
    await db.sceneBeats.update('unit-scene-beat', { metadata });
    await db.aiChats.update('unit-chat', { universalSystemPromptId: 'universal' });
    await db.chapters.update('unit-chapter', {
      content: JSON.stringify({ root: { type: 'root', children: [
        { type: 'scene-beat', sceneBeatId: 'unit-scene-beat', metadata },
      ] } }),
    });
    const { backup } = await createSiteBackupPayload();
    const result = await siteBackupService.importSiteBackup(JSON.stringify(backup));
    const importedPrompt = await db.prompts.where('name').equals('Universal (Imported)').first();
    const beat = await db.sceneBeats.where('storyId').equals(result.importedStoryIds[0]).first();
    const chapter = await db.chapters.where('storyId').equals(result.importedStoryIds[0]).first();
    const chat = await db.aiChats.where('storyId').equals(result.importedStoryIds[0]).first();
    expect(importedPrompt?.id).not.toBe('universal');
    expect(beat?.metadata?.universalSystemPromptId).toBe(importedPrompt?.id);
    expect(chat?.universalSystemPromptId).toBe(importedPrompt?.id);
    expect(JSON.parse(chapter!.content).root.children[0].metadata.universalSystemPromptId).toBe(importedPrompt?.id);
    expect(beat?.metadata?.useMatchedChapter).toBe(true);
  });

  test('rejects malformed universal prompts before importing a site backup', async () => {
    await seedBackupGraph();
    const { backup } = await createSiteBackupPayload();
    backup.data.prompts.push({
      id: 'invalid', name: 'Invalid', createdAt: new Date(), promptType: 'universal_system',
      messages: [{ role: 'user', content: 'Wrong role' }], allowedModels: [],
    });
    await expect(siteBackupService.importSiteBackup(JSON.stringify(backup))).rejects.toThrow('exactly one non-empty system message');
    expect(await db.stories.count()).toBe(1);
  });
});

async function seedBackupGraph(): Promise<void> {
  const storyId = "unit-story";
  const chapterId = "unit-chapter";
  const promptId = "unit-prompt";
  const agentId = "unit-agent";
  const pipelineId = "unit-pipeline";

  const agent: AgentPreset = {
    id: agentId,
    createdAt: new Date(),
    name: "Unit Agent",
    role: "prose_writer",
    model: { id: "local", name: "local", provider: "local" },
    systemPrompt: "Write.",
    temperature: 0.7,
    maxTokens: 256,
    isSystem: false,
    storyId,
  };
  const pipeline: PipelinePreset = {
    id: pipelineId,
    createdAt: new Date(),
    name: "Unit Pipeline",
    steps: [{ agentPresetId: agentId, order: 1, streamOutput: true }],
    isSystem: false,
    storyId,
  };

  await db.aiSettings.add({
    id: "unit-settings",
    createdAt: new Date(),
    openaiKey: "should-not-export",
    availableModels: [],
    lastModelsFetch: new Date(),
  });

  await db.transaction(
    "rw",
    [
      db.stories,
      db.chapters,
      db.lorebookEntries,
      db.sceneBeats,
      db.drafts,
      db.aiChats,
      db.notes,
      db.prompts,
      db.agentPresets,
      db.pipelinePresets,
      db.pipelineExecutions,
      db.mediaAssets,
    ],
    async () => {
      await db.stories.add({
        id: storyId,
        createdAt: new Date(),
        title: "Unit Story",
        author: "Unit",
        language: "English",
      });
      await db.chapters.add({
        id: chapterId,
        createdAt: new Date(),
        storyId,
        title: "Unit Chapter",
        order: 1,
        content: JSON.stringify({
          root: {
            type: "root",
            children: [{ type: "paragraph", children: [{ type: "text", text: "Backup prose." }] }],
          },
        }),
        wordCount: 2,
      });
      await db.lorebookEntries.bulkAdd([
        {
          id: "unit-lore",
          createdAt: new Date(),
          storyId,
          name: "Unit Lore",
          description: "Lore entry",
          category: "character",
          aliases: ["unit-lore"],
          tags: [],
          metadata: {
            relationships: [{ targetId: "unit-related-lore", type: "knows" }],
          },
        },
        {
          id: "unit-related-lore",
          createdAt: new Date(),
          storyId,
          name: "Unit Related Lore",
          description: "Related lore entry",
          category: "character",
          aliases: ["unit-related-lore"],
          tags: [],
        },
      ]);
      await db.sceneBeats.add({
        id: "unit-scene-beat",
        createdAt: new Date(),
        storyId,
        chapterId,
        command: "Write the backup scene.",
      });
      await db.drafts.add({
        id: "unit-draft",
        createdAt: new Date(),
        storyId,
        chapterId,
        name: "Unit Draft",
        content: "Draft content",
        promptId,
        wordCount: 2,
      });
      await db.aiChats.add({
        id: "unit-chat",
        createdAt: new Date(),
        storyId,
        chapterId,
        title: "Unit Chat",
        messages: [{ id: "unit-message", role: "user", content: "Hello", timestamp: new Date() }],
      });
      await db.notes.add({
        id: "unit-note",
        createdAt: new Date(),
        updatedAt: new Date(),
        storyId,
        title: "Unit Note",
        content: "Note content",
        type: "idea",
      });
      await db.prompts.add({
        id: promptId,
        createdAt: new Date(),
        name: "Unit Prompt",
        promptType: "other",
        messages: [{ role: "user", content: "Prompt content" }],
        allowedModels: [],
        isSystem: false,
      });
      await db.agentPresets.add(agent);
      await db.pipelinePresets.add(pipeline);
      await db.pipelineExecutions.add({
        id: "unit-pipeline-execution",
        createdAt: new Date(),
        storyId,
        chapterId,
        pipelinePresetId: pipelineId,
        pipelineName: pipeline.name,
        input: "{}",
        results: [],
        finalOutput: "Done",
        totalDuration: 1,
        status: "completed",
      });
      await db.mediaAssets.add({
        id: "unit-image",
        createdAt: new Date(),
        storyId,
        chapterId,
        kind: "generated",
        mimeType: "image/png",
        filename: "unit-image.png",
        storageBackend: "indexeddb_blob",
        storageKey: "unit-image",
        sizeBytes: 1,
        source: "upload",
      });
    }
  );
}
