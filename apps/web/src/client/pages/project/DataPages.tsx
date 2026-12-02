import { useGetDurableObjects, useGetObjects } from "@/api";
import { Empty, bytes, time } from "@/components/app/format";
import { Page, Surface } from "@/components/Page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/errors";

const Failure = ({ error }: { error: unknown }) => (error ? <p className="text-sm text-destructive">{errorMessage(error)}</p> : null);

export function ObjectsPage({ app }: { app: string }) {
  const { data, error } = useGetObjects(app, { swr: { refreshInterval: 5000 } });
  const objects = data?.status === 200 ? data.data.objects : [];
  return (
    <Page title="Objects" description={<>R2-style object storage (<code>env.R2</code>). Keys are private to {app}.</>}>
      <Failure error={error} />
      <Surface>
        {objects.length === 0 ? <Empty>No objects stored.</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead>Key</TableHead><TableHead>Size</TableHead><TableHead>Uploaded</TableHead></TableRow></TableHeader>
            <TableBody>
              {objects.map((o) => (
                <TableRow key={o.key}>
                  <TableCell className="font-mono text-xs">{o.key}</TableCell>
                  <TableCell>{bytes(o.size)}</TableCell>
                  <TableCell className="text-muted-foreground">{time(o.uploaded)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Surface>
    </Page>
  );
}

export function DurablePage({ app }: { app: string }) {
  const { data, error } = useGetDurableObjects(app, { swr: { refreshInterval: 5000 } });
  const objects = data?.status === 200 ? data.data.objects : [];
  return (
    <Page title="Durable Objects" description={<>Instances created through <code>env.OBJECTS.get(class, name)</code>. Their private state isn't readable from the console.</>}>
      <Failure error={error} />
      <Surface>
        {objects.length === 0 ? <Empty>No Durable Object instances yet.</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead>Class</TableHead><TableHead>Name</TableHead><TableHead>Revision</TableHead></TableRow></TableHeader>
            <TableBody>
              {objects.map((o) => (
                <TableRow key={`${o.className}:${o.id}`}>
                  <TableCell>{o.className}</TableCell>
                  <TableCell className="font-mono text-xs">{o.id}</TableCell>
                  <TableCell className="font-mono text-xs">{o.version.slice(0, 12)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Surface>
    </Page>
  );
}
