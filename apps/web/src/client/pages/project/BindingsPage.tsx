import { useEffect, useState } from "react";
import { mutate } from "swr";
import {
  getGetDraftKey, getGetEntitiesKey, getListDeploymentsKey, getListProjectsKey, publishApp, saveDraft, useGetDraft, useListResources,
} from "@/api";
import { Page, Surface } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";

/** The project fields that wire `env` to platform services. */
const fields = ["bindings", "services", "durableObjects", "workflows", "queues", "loaders", "crons"] as const;

const help: [string, string][] = [
  ["bindings", "KV and SQLite resources: { \"CACHE\": \"cache\" } binds the named resource to env.CACHE."],
  ["services", "Service bindings to other apps: { \"AUTH\": \"auth-app\" } → env.SERVICES.get(\"AUTH\")."],
  ["durableObjects", "Durable Object namespaces: { \"ROOMS\": \"ChatRoom\" } → env.ROOMS.getByName(\"lobby\")."],
  ["workflows", "Workflows: { \"ORDERS\": \"OrderWorkflow\" } → env.ORDERS.create({ params })."],
  ["queues", "{ \"producers\": { \"JOBS\": \"jobs\" }, \"consumers\": { \"jobs\": { \"maxRetries\": 3, \"deadLetterQueue\": \"jobs-dlq\" } } }"],
  ["loaders", "Dynamic Workers: [\"LOADER\"] → env.LOADER.get(id, () => code)."],
  ["crons", "UTC cron expressions that call scheduled(): [\"*/5 * * * *\"]."],
];

/** Edit how the app's `env` is wired: resources, services, Durable Objects, workflows, queues, Worker Loaders and crons. */
export function BindingsPage({ app }: { app: string }) {
  const draftQuery = useGetDraft(app);
  const resources = useListResources(app);
  const draft = draftQuery.data?.status === 200 ? (draftQuery.data.data as Record<string, unknown>) : undefined;
  const [text, setText] = useState("");
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  const current = draft && JSON.stringify(Object.fromEntries(fields.map((field) => [field, draft[field] ?? (field === "loaders" || field === "crons" ? [] : {})])), null, 2);
  useEffect(() => { if (current !== undefined) setText((previous) => previous || current); }, [current]);

  async function save(deploy: boolean) {
    if (!draft) return;
    setBusy(true);
    setFailure(undefined);
    setNotice(undefined);
    try {
      let edited: Record<string, unknown>;
      try {
        edited = JSON.parse(text);
      } catch {
        throw new Error("The configuration must be valid JSON.");
      }
      const unknown = Object.keys(edited).filter((key) => !(fields as readonly string[]).includes(key));
      if (unknown.length) throw new Error(`Unknown field: ${unknown.join(", ")}.`);
      const next = { ...draft, ...edited };
      await saveDraft(app, next);
      if (deploy) await publishApp(app, { ...next, label: "Update bindings" });
      await Promise.all([mutate(getGetDraftKey(app)), mutate(getGetEntitiesKey(app)), mutate(getListDeploymentsKey(app)), mutate(getListProjectsKey())]);
      setNotice(deploy ? "Saved and deployed." : "Draft saved. Deploy to apply.");
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Bindings"
      description="How the app's env is wired to platform services. Changes go into the draft; deploy to apply them."
      actions={<>
        <Button variant="outline" disabled={busy || text === current} onClick={() => setText(current ?? "")}>Revert</Button>
        <Button variant="outline" disabled={busy || !draft} onClick={() => save(false)}>Save draft</Button>
        <Button disabled={busy || !draft} onClick={() => save(true)}>Save and deploy</Button>
      </>}
    >
      {failure && <p className="text-sm text-destructive">{failure}</p>}
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <Surface>
          <Textarea aria-label="Binding configuration" spellCheck={false} className="min-h-[28rem] resize-y rounded-none border-0 font-mono text-xs"
            value={text} onChange={(e) => setText(e.target.value)} />
        </Surface>
        <div className="space-y-3 text-sm">
          <div className="space-y-1">
            <h3 className="font-medium">Named resources</h3>
            <div className="flex flex-wrap gap-1">
              {(resources.data?.status === 200 ? resources.data.data.resources : []).map((r) => (
                <Badge key={r.name} variant="outline">{r.name} · {r.kind}</Badge>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Create resources with the API, MCP or <code>bun run deploy</code>. <code>env.KV</code>, <code>env.DB</code>, <code>env.R2</code>, <code>env.OBJECTS</code>, <code>env.ASSETS</code>, <code>env.QUEUE</code> and <code>env.WORKFLOW</code> always exist.</p>
          </div>
          {help.map(([field, description]) => (
            <div key={field}>
              <code className="text-xs font-semibold">{field}</code>
              <p className="text-xs text-muted-foreground">{description}</p>
            </div>
          ))}
        </div>
      </div>
    </Page>
  );
}
