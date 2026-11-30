import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAIStore } from "@/features/ai/stores/useAIStore";
import type { ResponseRule } from "@/types/story";
import {
  applyResponseRules,
  createBrailleSpaceRule,
  createEmDashRule,
  createAsteriskItalicRule,
  getResponseRules,
  hasItalicResponseRule,
  responseRuleError,
} from "./responseRules";
import { ResponseTextPreview } from "./ResponseTextPreview";

export function ResponseRulesPanel() {
  const { settings, initialize, isInitialized, updatePromptDefaults } =
    useAIStore();
  const [rules, setRules] = useState<ResponseRule[]>([]);
  const [saving, setSaving] = useState(false);
  const [testText, setTestText] = useState("Hello\u2800world");
  const [target, setTarget] = useState<"sceneBeat" | "brainstorm">("sceneBeat");

  useEffect(() => {
    if (!isInitialized) void initialize();
  }, [initialize, isInitialized]);
  useEffect(() => {
    if (settings) setRules(getResponseRules(settings.responseRules));
  }, [settings]);

  const update = (index: number, patch: Partial<ResponseRule>) =>
    setRules((previous) =>
      previous.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)),
    );
  const move = (index: number, direction: number) =>
    setRules((previous) => {
      const next = [...previous];
      [next[index], next[index + direction]] = [
        next[index + direction],
        next[index],
      ];
      return next;
    });
  const save = async () => {
    setSaving(true);
    try {
      await updatePromptDefaults({ responseRules: rules });
      toast.success("Response rules saved");
    } catch {
      toast.error("Could not save response rules");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 py-4">
      <p className="text-sm text-muted-foreground">
        Global rules run from top to bottom when an LLM response finishes,
        including stopped or partial responses. They apply to local and API
        models. Prompts and intermediate agent outputs are never processed.
      </p>
      {rules.map((rule, index) => {
        const prefix = `response-rule-${rule.id}`;
        const error = responseRuleError(rule);
        return (
          <fieldset key={rule.id} className="space-y-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">
              Rule {index + 1}
            </legend>
            <div className="flex items-center gap-2">
              <Label htmlFor={`${prefix}-enabled`}>Enabled</Label>
              <Switch
                id={`${prefix}-enabled`}
                checked={rule.enabled}
                onCheckedChange={(enabled) => update(index, { enabled })}
              />
              <div className="ml-auto flex gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move rule ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move rule ${index + 1} down`}
                  disabled={index === rules.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete rule ${index + 1}`}
                  onClick={() =>
                    setRules((previous) =>
                      previous.filter((_, i) => i !== index),
                    )
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${prefix}-name`}>Name</Label>
              <Input
                id={`${prefix}-name`}
                value={rule.name}
                onChange={(e) => update(index, { name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${prefix}-action`}>Action</Label>
              <select
                id={`${prefix}-action`}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                value={rule.action || "replace"}
                onChange={(event) =>
                  update(index, {
                    action: event.target.value as ResponseRule["action"],
                  })
                }
              >
                <option value="replace">Replace text</option>
                <option value="italic">Format replacement as italics</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${prefix}-pattern`}>Find pattern</Label>
              <Input
                id={`${prefix}-pattern`}
                className="font-mono"
                value={rule.pattern}
                onChange={(e) => update(index, { pattern: e.target.value })}
                placeholder="\\u2800"
                aria-invalid={!!error}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${prefix}-flags`}>Flags</Label>
              <Input
                id={`${prefix}-flags`}
                className="font-mono"
                value={rule.flags}
                onChange={(e) => update(index, { flags: e.target.value })}
                placeholder="g"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${prefix}-replacement`}>Replacement</Label>
              <Textarea
                id={`${prefix}-replacement`}
                className="font-mono"
                value={rule.replacement}
                onChange={(e) => update(index, { replacement: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                {rule.replacement === ""
                  ? "Empty replacement (removes matches)"
                  : rule.replacement === " "
                    ? "One normal space"
                    : `Replacement: ${JSON.stringify(rule.replacement)}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-4">
              <div className="flex items-center gap-2">
                <Switch
                  id={`${prefix}-scene`}
                  checked={rule.sceneBeat}
                  onCheckedChange={(sceneBeat) => update(index, { sceneBeat })}
                />
                <Label htmlFor={`${prefix}-scene`}>SceneBeat</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id={`${prefix}-brainstorm`}
                  checked={rule.brainstorm}
                  onCheckedChange={(brainstorm) =>
                    update(index, { brainstorm })
                  }
                />
                <Label htmlFor={`${prefix}-brainstorm`}>Brainstorm</Label>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </fieldset>
        );
      })}
      {!rules.length && (
        <p className="text-sm text-muted-foreground">
          No rules. Responses will be kept as received.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() =>
            setRules((previous) => [
              ...previous,
              {
                id: crypto.randomUUID(),
                name: "New rule",
                pattern: "",
                flags: "g",
                replacement: "",
                enabled: true,
                sceneBeat: true,
                brainstorm: true,
              },
            ])
          }
        >
          <Plus className="mr-2 h-4 w-4" />
          Add rule
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setRules((previous) => [
              ...previous,
              { ...createBrailleSpaceRule(), id: crypto.randomUUID() },
            ])
          }
        >
          Add braille-space preset
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setRules((previous) => [
              ...previous,
              { ...createEmDashRule(), id: crypto.randomUUID() },
            ])
          }
        >
          Add em-dash preset
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setRules((previous) => [
              ...previous,
              { ...createAsteriskItalicRule(), id: crypto.randomUUID() },
            ])
          }
        >
          Add asterisk-italics preset
        </Button>
        <Button
          onClick={save}
          disabled={
            !settings || saving || rules.some((rule) => responseRuleError(rule))
          }
        >
          <Save className="mr-2 h-4 w-4" />
          {saving ? "Saving…" : "Save rules"}
        </Button>
      </div>
      <div className="space-y-2 border-t pt-4">
        <Label htmlFor="response-rule-test">Test text</Label>
        <Textarea
          id="response-rule-test"
          value={testText}
          onChange={(e) => setTestText(e.target.value)}
        />
        <Label htmlFor="response-rule-target">Preview for</Label>
        <select
          id="response-rule-target"
          className="h-9 w-full rounded-md border bg-background px-3 text-sm"
          value={target}
          onChange={(e) => setTarget(e.target.value as typeof target)}
        >
          <option value="sceneBeat">SceneBeat</option>
          <option value="brainstorm">Brainstorm</option>
        </select>
        <Label htmlFor="response-rule-result">Result</Label>
        <Textarea
          id="response-rule-result"
          readOnly
          value={applyResponseRules(testText, rules, target)}
        />
        {hasItalicResponseRule(rules, target) && (
          <div
            aria-label="Formatted result"
            className="whitespace-pre-wrap rounded-md border p-3 text-sm"
          >
            <ResponseTextPreview
              text={applyResponseRules(testText, rules, target)}
              italics
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          The preview uses your unsaved edits. Use JavaScript regex patterns
          without surrounding slashes; replacement supports $1 and $&amp;. Rules
          take effect on the next generation after saving. Italic rules keep
          Markdown markers in stored responses and create real italics when
          accepted into the editor. Apply response rules in the selection menu
          runs enabled SceneBeat rules on existing text without an LLM request.
        </p>
      </div>
    </div>
  );
}
