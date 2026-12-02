import { useState } from "react";
import { mutate } from "swr";
import {
  controlInstance, getGetActivityKey, getListInstancesKey, sendWorkflowEvent, startWorkflow, useGetActivity, useGetEntities,
  useListInstances,
} from "@/api";
import { Empty, Value, time } from "@/components/app/format";
import { Page, Surface } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";

type Status = { status?: string; output?: unknown; error?: unknown };

const tone = (status?: string) =>
  status === "complete" ? "outline" : status === "errored" || status === "terminated" ? "destructive" : "secondary";

function parseJson(text: string, label: string): unknown {
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} must be JSON.`);
  }
}

/** Instances of the app's `WorkflowEntrypoint` bindings: start, inspect, pause, resume, terminate, restart, send events. */
export function WorkflowsPage({ app }: { app: string }) {
  const entities = useGetEntities(app);
  const bindings = Object.entries(entities.data?.status === 200 ? entities.data.data.workflows : {});
  const { data, error } = useListInstances(app, { swr: { refreshInterval: 3000 } });
  const instances = data?.status === 200 ? data.data.instances : [];
  const activity = useGetActivity(app, { swr: { refreshInterval: 5000 } });
  const legacy = activity.data?.status === 200 ? activity.data.data.workflows : [];

  const [binding, setBinding] = useState<string>();
  const [form, setForm] = useState({ id: "", params: "" });
  const [event, setEvent] = useState({ type: "", payload: "" });
  const [failure, setFailure] = useState<string>();
  const selected = binding ?? bindings[0]?.[0];

  async function run(task: () => Promise<unknown>) {
    setFailure(undefined);
    try {
      await task();
      await Promise.all([mutate(getListInstancesKey(app)), mutate(getGetActivityKey(app))]);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }

  return (
    <Page title="Workflows" description={<>Durable <code>WorkflowEntrypoint</code> classes bound in the project's <code>workflows</code>. Each step's result is stored, so an instance survives restarts and resumes where it left off.</>}>
      {(error || failure) && <p className="text-sm text-destructive">{failure ?? errorMessage(error)}</p>}

      {bindings.length === 0 ? (
        <Surface><Empty>No workflow bindings. Add one on the Bindings page, e.g. <code>{'{ "ORDERS": "OrderWorkflow" }'}</code>.</Empty></Surface>
      ) : (
        <Surface className="grid gap-3 p-4 md:grid-cols-[16rem_12rem_1fr_auto] md:items-end">
          <div className="grid gap-1 text-sm">Binding
            <Select value={selected} onValueChange={setBinding}>
              <SelectTrigger className="w-full" aria-label="Workflow binding"><SelectValue /></SelectTrigger>
              <SelectContent>{bindings.map(([alias, className]) => <SelectItem key={alias} value={alias}>{alias} ({className})</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <label className="grid gap-1 text-sm">Instance ID
            <Input placeholder="optional" value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">Params (JSON)
            <Textarea rows={1} className="min-h-9 font-mono text-xs" placeholder='{"items": []}' value={form.params}
              onChange={(e) => setForm({ ...form, params: e.target.value })} />
          </label>
          <Button disabled={!selected} onClick={() => run(async () => {
            await startWorkflow(app, selected as string, { id: form.id || undefined, params: parseJson(form.params, "Params") });
            setForm({ id: "", params: "" });
          })}>Start instance</Button>
        </Surface>
      )}

      <Surface>
        {instances.length === 0 ? <Empty>No instances yet.</Empty> : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Binding</TableHead><TableHead>ID</TableHead><TableHead>Started</TableHead><TableHead>Status</TableHead><TableHead>Output</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {instances.map((instance) => {
                const status = instance.status as Status;
                const act = (action: "pause" | "resume" | "terminate" | "restart") =>
                  run(() => controlInstance(app, instance.binding, instance.id, action));
                return (
                  <TableRow key={`${instance.binding}:${instance.id}`}>
                    <TableCell>{instance.binding}</TableCell>
                    <TableCell className="font-mono text-xs">{instance.id}</TableCell>
                    <TableCell className="text-muted-foreground">{time(instance.createdAt)}</TableCell>
                    <TableCell><Badge variant={tone(status.status)}>{String(status.status ?? "unknown")}</Badge></TableCell>
                    <TableCell>{status.output != null ? <Value value={status.output} /> : status.error ? <Value value={status.error} /> : "—"}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => act("pause")}>Pause</Button>
                        <Button size="sm" variant="outline" onClick={() => act("resume")}>Resume</Button>
                        <Button size="sm" variant="outline" onClick={() => act("restart")}>Restart</Button>
                        <Button size="sm" variant="outline" onClick={() => act("terminate")}>Terminate</Button>
                        <Button size="sm" variant="secondary" disabled={!event.type} onClick={() => run(() => sendWorkflowEvent(app, instance.binding, instance.id, {
                          type: event.type, payload: parseJson(event.payload, "Event payload"),
                        }))}>Send event</Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Surface>

      {instances.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">Event type (for "Send event")
            <Input className="w-56" placeholder="approved" value={event.type} onChange={(e) => setEvent({ ...event, type: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">Event payload (JSON)
            <Input className="w-80 font-mono text-xs" placeholder='{"by": "ada"}' value={event.payload} onChange={(e) => setEvent({ ...event, payload: e.target.value })} />
          </label>
        </div>
      )}

      {legacy.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Step-list workflows (<code>env.WORKFLOW</code>)</h3>
          <Surface>
            <Table>
              <TableHeader><TableRow><TableHead>ID</TableHead><TableHead>Started</TableHead><TableHead>Status</TableHead><TableHead>Output</TableHead></TableRow></TableHeader>
              <TableBody>
                {legacy.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell className="font-mono text-xs">{w.id.slice(0, 13)}</TableCell>
                    <TableCell className="text-muted-foreground">{time(w.createdAt)}</TableCell>
                    <TableCell><Badge variant={tone(String(w.status.status))}>{String(w.status.status)}</Badge></TableCell>
                    <TableCell>{w.status.output == null ? "—" : <Value value={w.status.output} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Surface>
        </section>
      )}
    </Page>
  );
}
