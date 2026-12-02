import { useState } from "react";
import { mutate } from "swr";
import { getGetEntitiesKey, getListDeploymentsKey, getListProjectsKey, rollbackApp, useListDeployments } from "@/api";
import { Empty, time } from "@/components/app/format";
import { Page, Surface } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/errors";

export function DeploymentsPage({ app }: { app: string }) {
  const { data, error } = useListDeployments(app, { swr: { refreshInterval: 5000 } });
  const [failure, setFailure] = useState<string>();
  const deployments = data?.status === 200 ? data.data.deployments : [];

  async function rollback(id: string) {
    setFailure(undefined);
    try {
      await rollbackApp(app, id);
      await Promise.all([mutate(getListDeploymentsKey(app)), mutate(getListProjectsKey()), mutate(getGetEntitiesKey(app))]);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }

  return (
    <Page title="Deployments" description="Every published revision, newest first. Rolling back republishes a revision as a new deployment.">
      {(error || failure) && <p className="text-sm text-destructive">{failure ?? errorMessage(error)}</p>}
      <Surface>
        {deployments.length === 0 ? <Empty>No deployments yet. Deploy from the editor, the API, an MCP agent or <code>bun run deploy</code>.</Empty> : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Label</TableHead><TableHead>Version</TableHead><TableHead>Created</TableHead><TableHead /></TableRow>
            </TableHeader>
            <TableBody>
              {deployments.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>{d.label}</TableCell>
                  <TableCell className="font-mono text-xs">{d.version.slice(0, 12)}</TableCell>
                  <TableCell className="text-muted-foreground">{time(d.createdAt)}</TableCell>
                  <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => rollback(d.id)}>Roll back</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Surface>
    </Page>
  );
}
