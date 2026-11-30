import { db } from '@/services/database';
import { getResponseRules } from './responseRules';

/** Seed once so subsequent deletions, edits, and disabled rules stay as saved. */
export async function ensureResponseRuleDefaults(settingsId: string) {
  return db.transaction('rw', db.aiSettings, async () => {
    const settings = await db.aiSettings.get(settingsId);
    if (!settings || (settings.responseRulesSeedVersion ?? 0) >= 1) return settings;
    const rules = getResponseRules(settings.responseRules ?? []);
    for (const preset of getResponseRules()) {
      const exists = rules.some(rule => rule.pattern === preset.pattern && rule.flags === preset.flags
        && rule.replacement === preset.replacement && (rule.action || 'replace') === (preset.action || 'replace'));
      if (!exists) rules.push({ ...preset, id: rules.some(rule => rule.id === preset.id) ? crypto.randomUUID() : preset.id });
    }
    const seeded = { ...settings, responseRules: rules, responseRulesSeedVersion: 1 };
    await db.aiSettings.put(seeded);
    return seeded;
  });
}
