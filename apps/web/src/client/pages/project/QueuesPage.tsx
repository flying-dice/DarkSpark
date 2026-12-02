import { useState } from "react";
import { mutate } from "swr";
import {
  clearDeadLetters, getGetActivityKey, getListDeadLettersKey, redriveDeadLetters, sendQueueMessage, useGetActivity, useListDeadLetters,
} from "@/api";
import { Empty, Value, time } from "@/components/app/format";
import { Page, Surface } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/errors";

/** Per-queue throughput, a test sender, and the dead-letter list with redrive. */
export function QueuesPage({ app }: { app: string }) {
  const activity = useGetActivity(app, { swr: { refreshInterval: 3000 } });
  const letters = useListDeadLetters(app, { swr: { refreshInterval: 5000 } });
  const queues = activity.data?.status === 200 ? activity.data.data.queues : [];
  const deadLetters = letters.data?.status === 200 ? letters.data.data.deadLetters : [];
  const [queue, setQueue] = useState<string>();
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const targets = queues.map((q) => q.name);
  const selected = queue ?? targets[0];

  async function run(task: () => Promise<string>) {
    setFailure(undefined);
    setNotice(undefined);
    try {
      setNotice(await task());
      await Promise.all([mutate(getGetActivityKey(app)), mutate(getListDeadLettersKey(app))]);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }

  const send = () => run(async () => {
    let value: unknown = body;
    try { value = JSON.parse(body); } catch { /* send as text */ }
    await sendQueueMessage(app, selected as string, { body: value });
    setBody("");
    return `Sent to ${selected}.`;
  });

  return (
    <Page title="Queues" description={<>Named queues from the project's <code>queues</code> config, private to {app}. Messages past <code>maxRetries</code> are dead-lettered: kept below and, if configured, sent to the dead-letter queue.</>}>
      {(activity.error || failure) && <p className="text-sm text-destructive">{failure ?? errorMessage(activity.error)}</p>}
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}

      <Surface>
        {queues.length === 0 ? <Empty>No named queues. Declare producers and consumers on the Bindings page.</Empty> : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Queue</TableHead><TableHead>Consumer</TableHead><TableHead>Sent</TableHead><TableHead>Processed</TableHead><TableHead>Retried</TableHead><TableHead>Dead-lettered</TableHead><TableHead>Last activity</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {queues.map((q) => (
                <TableRow key={q.name}>
                  <TableCell className="font-mono text-xs">{q.name}</TableCell>
                  <TableCell>{q.consumer
                    ? <span className="text-xs">retries {q.consumer.maxRetries ?? 3}{q.consumer.deadLetterQueue && <> → <code>{q.consumer.deadLetterQueue}</code></>}</span>
                    : <Badge variant="secondary">none</Badge>}</TableCell>
                  <TableCell className="tabular-nums">{q.sent}</TableCell>
                  <TableCell className="tabular-nums">{q.processed}</TableCell>
                  <TableCell className="tabular-nums">{q.retried}</TableCell>
                  <TableCell className="tabular-nums">{q.deadLettered}</TableCell>
                  <TableCell className="text-muted-foreground">{time(q.lastProcessedAt ?? q.lastSentAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Surface>

      {targets.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1 text-sm">Queue
            <Select value={selected} onValueChange={setQueue}>
              <SelectTrigger className="w-48" aria-label="Queue"><SelectValue /></SelectTrigger>
              <SelectContent>{targets.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <label className="grid flex-1 gap-1 text-sm">Message body (JSON or text)
            <Input className="font-mono text-xs" placeholder='{"task": "resize"}' value={body} onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && body && send()} />
          </label>
          <Button disabled={!body} onClick={send}>Send</Button>
        </div>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Dead letters ({deadLetters.length})</h3>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={!deadLetters.length} onClick={() => run(async () => {
              const result = await redriveDeadLetters(app);
              return result.status === 200 ? `Redrove ${String(result.data.redriven)}; kept ${String(result.data.kept)} with no consumer.` : "Redrive requested.";
            })}>Redrive</Button>
            <Button size="sm" variant="outline" disabled={!deadLetters.length} onClick={() => run(async () => {
              await clearDeadLetters(app);
              return "Dead letters discarded.";
            })}>Discard all</Button>
          </div>
        </div>
        <Surface>
          {deadLetters.length === 0 ? <Empty>No dead letters.</Empty> : (
            <Table>
              <TableHeader><TableRow><TableHead>Queue</TableHead><TableHead>Body</TableHead><TableHead>Attempts</TableHead><TableHead>Reason</TableHead><TableHead>When</TableHead></TableRow></TableHeader>
              <TableBody>
                {deadLetters.slice().reverse().map((letter, index) => (
                  <TableRow key={`${letter.at}:${index}`}>
                    <TableCell className="font-mono text-xs">{letter.queue}{letter.movedTo && <> → {letter.movedTo}</>}</TableCell>
                    <TableCell><Value value={letter.body} /></TableCell>
                    <TableCell className="tabular-nums">{letter.attempts}</TableCell>
                    <TableCell className="text-muted-foreground">{letter.reason}</TableCell>
                    <TableCell className="text-muted-foreground">{time(new Date(letter.at).toISOString())}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Surface>
      </section>

    </Page>
  );
}
