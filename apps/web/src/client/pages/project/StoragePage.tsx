import { IconKey, IconSearch, IconTable } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useGetStorage } from "@/api";
import { Empty, Value } from "@/components/app/format";
import { Page, Surface } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/errors";
import type { StorageKind } from "@/lib/route";

function KvViewer({ app, name }: { app: string; name: string | null }) {
  const { data, error, isLoading } = useGetStorage(app, { kind: "kv", ...(name ? { name } : {}) }, { swr: { refreshInterval: 4000 } });
  const [filter, setFilter] = useState("");
  const entries = data?.status === 200 ? (data.data.entries ?? []) : [];
  const shown = useMemo(() => entries.filter(([key]) => String(key).toLowerCase().includes(filter.toLowerCase())), [entries, filter]);

  if (error) return <p className="text-sm text-destructive">{errorMessage(error)}</p>;
  if (isLoading) return <Empty>Loading…</Empty>;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-3">
        <div className="relative w-full max-w-xs">
          <IconSearch className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter keys" className="pl-8" aria-label="Filter keys" />
        </div>
        <span className="text-xs text-muted-foreground">{shown.length} of {entries.length} key(s), up to 100 shown</span>
      </div>
      <Surface className="min-h-0 flex-1 overflow-auto">
        {shown.length === 0 ? <Empty>{entries.length ? "No keys match." : "No keys yet."}</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead className="w-1/3">Key</TableHead><TableHead>Value</TableHead></TableRow></TableHeader>
            <TableBody>
              {shown.map(([key, value]) => (
                <TableRow key={String(key)}>
                  <TableCell className="font-mono text-xs">{String(key)}</TableCell>
                  <TableCell><Value value={value} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Surface>
    </div>
  );
}

function SqlViewer({ app, name }: { app: string; name: string | null }) {
  const base = { kind: "sqlite" as const, ...(name ? { name } : {}) };
  const tablesQuery = useGetStorage(app, base, { swr: { refreshInterval: 6000 } });
  const tables = tablesQuery.data?.status === 200 ? (tablesQuery.data.data.tables ?? []) : [];
  const [chosen, setChosen] = useState<string>();
  const table = chosen && tables.includes(chosen) ? chosen : tables[0];
  const rowsQuery = useGetStorage(app, { ...base, ...(table ? { table } : {}) }, { swr: { enabled: Boolean(table), refreshInterval: 4000 } });
  const result = rowsQuery.data?.status === 200 && table ? rowsQuery.data.data : undefined;
  const columns = result?.columns ?? [];
  const rows = result?.rows ?? [];

  if (tablesQuery.error) return <p className="text-sm text-destructive">{errorMessage(tablesQuery.error)}</p>;
  if (tablesQuery.isLoading) return <Empty>Loading…</Empty>;
  if (!tables.length) return <Surface><Empty>No tables yet. Create one from the app with <code>env.{name ? name.toUpperCase().replaceAll("-", "_") : "DB"}.exec(…)</code>.</Empty></Surface>;

  return (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[14rem_1fr]">
      <Surface className="self-start p-1">
        <ul className="space-y-0.5">
          {tables.map((t) => (
            <li key={t}>
              <Button variant={t === table ? "secondary" : "ghost"} size="sm" className="w-full justify-start gap-2" onClick={() => setChosen(t)}>
                <IconTable className="size-4" /><span className="truncate">{t}</span>
              </Button>
            </li>
          ))}
        </ul>
      </Surface>
      <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-mono font-medium">{table}</span>
          <Badge variant="outline">{rows.length} row(s), first 100</Badge>
        </div>
        <Surface className="min-h-0 flex-1 overflow-auto">
          {rowsQuery.error ? <p className="p-3 text-sm text-destructive">{errorMessage(rowsQuery.error)}</p>
            : rows.length === 0 ? <Empty>Table is empty.</Empty> : (
              <Table>
                <TableHeader><TableRow>{columns.map((column) => <TableHead key={column}>{column}</TableHead>)}</TableRow></TableHeader>
                <TableBody>
                  {rows.map((row, index) => (
                    <TableRow key={index}>{columns.map((column) => <TableCell key={column}><Value value={row[column]} /></TableCell>)}</TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
        </Surface>
      </div>
    </div>
  );
}

/** One KV namespace or SQLite database, picked from the left nav. */
export function StoragePage({ app, kind, name }: { app: string; kind: StorageKind; name: string | null }) {
  const label = name ?? (kind === "kv" ? "Default KV" : "Default database");
  return (
    <Page
      className="min-h-[calc(100svh-var(--header-height))]"
      title={<span className="flex items-center gap-2">{kind === "kv" ? <IconKey className="size-5" /> : <IconTable className="size-5" />}{label}</span>}
      description={kind === "kv" ? "Key-value entries, refreshed every few seconds." : "SQLite tables and rows, refreshed every few seconds."}
    >
      {kind === "kv" ? <KvViewer key={`kv:${name}`} app={app} name={name} /> : <SqlViewer key={`sql:${name}`} app={app} name={name} />}
    </Page>
  );
}
