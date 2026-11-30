import { beforeEach, expect, test } from 'vitest';
import { db } from '@/services/database';
import { ensureResponseRuleDefaults } from '@/features/response-rules/responseRuleDefaults';
import { createBrailleSpaceRule, getResponseRules } from '@/features/response-rules/responseRules';
import { resetTestDb } from './testDb';

beforeEach(resetTestDb);

test('saves all three enabled defaults for both tools on first initialization', async () => {
  await db.aiSettings.put({ id: 'settings', createdAt: new Date(), availableModels: [] });
  await Promise.all([ensureResponseRuleDefaults('settings'), ensureResponseRuleDefaults('settings')]);
  const settings = await db.aiSettings.get('settings');
  expect(settings?.responseRules).toEqual(getResponseRules());
  expect(settings?.responseRules).toHaveLength(3);
  expect(settings?.responseRules.every(rule => rule.enabled && rule.sceneBeat && rule.brainstorm)).toBe(true);
  expect(settings?.responseRulesSeedVersion).toBe(1);
});

test('keeps existing edits and disabled presets, then does not recreate deleted rules', async () => {
  const custom = { ...createBrailleSpaceRule(), id: 'custom', pattern: 'custom', replacement: 'edited' };
  await db.aiSettings.put({ id: 'settings', createdAt: new Date(), availableModels: [], responseRules: [{ ...createBrailleSpaceRule(), enabled: false }, custom] });
  const seeded = await ensureResponseRuleDefaults('settings');
  expect(seeded?.responseRules).toHaveLength(4);
  expect(seeded?.responseRules[0].enabled).toBe(false);
  expect(seeded?.responseRules[1]).toEqual(custom);
  await db.aiSettings.update('settings', { responseRules: [] });
  await ensureResponseRuleDefaults('settings');
  expect((await db.aiSettings.get('settings'))?.responseRules).toEqual([]);
});
