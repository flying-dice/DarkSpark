import { IconApi, IconCode, IconKey, IconTable } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { useGetEntities, useListSpecs } from "@/api";
import { time } from "@/components/app/format";
import { Page } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { projectHref, storageHref } from "@/lib/route";

function Panel({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle>{description && <CardDescription>{description}</CardDescription>}</CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const List = ({ items, empty }: { items: ReactNode[]; empty: string }) =>
  items.length ? <ul className="space-y-1.5 text-sm">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    : <p className="text-sm text-muted-foreground">{empty}</p>;

/** What the active revision declares, with a way into each part. */
export function OverviewPage({ app }: { app: string }) {
  const { data, error } = useGetEntities(app, { swr: { refreshInterval: 5000 } });
  const specs = useListSpecs(app);
  const entities = data?.status === 200 ? data.data : undefined;
  const documents = specs.data?.status === 200 ? specs.data.data.specs : [];

  return (
    <Page
      title={app}
      description={entities?.version
        ? <>Live as <span className="font-mono">{entities.version.slice(0, 12)}</span>, deployed {time(entities.deployedAt)}.</>
        : "Not deployed yet. Open the editor to write and deploy its first revision."}
      actions={<Button asChild><a href={projectHref(app, "source")}><IconCode /> Open editor</a></Button>}
    >
      {error && <p className="text-sm text-destructive">{errorMessage(error)}</p>}
      {!entities && !error && <Skeleton className="h-48" />}
      {entities && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Data" description="Default and named storage">
            <List empty="None" items={entities.storage.map((s) => (
              <a key={`${s.kind}:${s.name}`} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted" href={storageHref(app, s.kind, s.name)}>
                {s.kind === "kv" ? <IconKey className="size-4" /> : <IconTable className="size-4" />}
                <span className="font-medium">{s.name ?? (s.kind === "kv" ? "Default KV" : "Default database")}</span>
                {s.aliases.length > 0 && <span className="text-xs text-muted-foreground">{s.aliases.map((a) => `env.${a}`).join(", ")}</span>}
              </a>
            ))} />
          </Panel>
          <Panel title="API documents" description="Attached OpenAPI and AsyncAPI descriptions">
            <List empty="None attached" items={documents.map((d) => (
              <a key={d.name} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted" href={projectHref(app, "api")}>
                <IconApi className="size-4" /><span className="font-medium">{d.title}</span>
                <Badge variant="secondary">{d.kind}</Badge>{d.version && <span className="text-xs text-muted-foreground">v{d.version}</span>}
              </a>
            ))} />
          </Panel>
          <Panel title="Service bindings" description="Other projects this one calls">
            <List empty="None" items={Object.entries(entities.services).map(([alias, target]) => (
              <span key={alias}><code>env.SERVICES.get("{alias}")</code> → <a className="underline" href={projectHref(target)}>{target}</a></span>
            ))} />
          </Panel>
          <Panel title="Platform bindings" description="Durable Objects, workflows, queues and Worker Loaders">
            <List empty="None" items={[
              ...Object.entries(entities.durableObjects).map(([alias, className]) => (
                <a key={`do:${alias}`} className="block" href={projectHref(app, "durable")}><Badge variant="outline" className="mr-2">durable object</Badge><code>env.{alias}</code> → {className}</a>
              )),
              ...Object.entries(entities.workflows).map(([alias, className]) => (
                <a key={`wf:${alias}`} className="block" href={projectHref(app, "workflows")}><Badge variant="outline" className="mr-2">workflow</Badge><code>env.{alias}</code> → {className}</a>
              )),
              ...Object.entries(entities.queues.producers).map(([alias, queue]) => (
                <a key={`q:${alias}`} className="block" href={projectHref(app, "queue")}><Badge variant="outline" className="mr-2">queue</Badge><code>env.{alias}</code> → {queue}</a>
              )),
              ...Object.entries(entities.queues.consumers).map(([queue, consumer]) => (
                <a key={`c:${queue}`} className="block" href={projectHref(app, "queue")}><Badge variant="outline" className="mr-2">consumer</Badge>{queue}{consumer.deadLetterQueue && <span className="text-muted-foreground"> → {consumer.deadLetterQueue}</span>}</a>
              )),
              ...entities.loaders.map((alias) => (
                <span key={`l:${alias}`}><Badge variant="outline" className="mr-2">worker loader</Badge><code>env.{alias}</code></span>
              )),
            ]} />
          </Panel>
          <Panel title="Environment" description="Variables ship with each deploy; secrets are write-only">
            <List empty="None" items={[
              ...entities.vars.map((name) => <a key={`v:${name}`} className="block" href={projectHref(app, "environment")}><Badge variant="outline" className="mr-2">var</Badge><code>env.{name}</code></a>),
              ...entities.secrets.map((name) => <a key={`s:${name}`} className="block" href={projectHref(app, "environment")}><Badge variant="secondary" className="mr-2">secret</Badge><code>env.{name}</code></a>),
            ]} />
          </Panel>
          <Panel title="Cron triggers" description="UTC">
            <List empty="None" items={entities.crons.map((cron) => <code key={cron}>{cron}</code>)} />
          </Panel>
          <Panel title="Files" description={`Compatibility date ${entities.compatibilityDate ?? "—"}`}>
            <List empty="No active deployment" items={[
              ...entities.modules.map((m) => <span key={m}><Badge variant="outline" className="mr-2">module</Badge>{m}</span>),
              ...entities.wasm.map((m) => <span key={m}><Badge variant="outline" className="mr-2">wasm</Badge>{m}</span>),
              ...entities.assets.map((m) => <span key={m}><Badge variant="outline" className="mr-2">asset</Badge>{m}</span>),
            ]} />
          </Panel>
        </div>
      )}
    </Page>
  );
}
