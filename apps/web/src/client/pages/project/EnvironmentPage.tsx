import { IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { mutate } from "swr";
import {
  deleteSecret, getGetDraftKey, getGetEntitiesKey, getListDeploymentsKey, getListSecretsKey, publishApp, putSecret,
  saveDraft, useGetDraft, useListSecrets,
} from "@/api";
import { Empty, time } from "@/components/app/format";
import { Page, Surface } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/errors";

const nameRule = /^[A-Za-z_][A-Za-z0-9_]{0,47}$/;

/** Variables (part of the draft, applied on deploy) and secrets (write-only, applied immediately). */
export function EnvironmentPage({ app }: { app: string }) {
  const draftQuery = useGetDraft(app);
  const secretsQuery = useListSecrets(app);
  const draft = draftQuery.data?.status === 200 ? draftQuery.data.data : undefined;
  const saved = (draft?.vars ?? {}) as Record<string, string>;
  const secrets = secretsQuery.data?.status === 200 ? secretsQuery.data.data.secrets : [];

  const [edits, setEdits] = useState<Record<string, string> | null>(null);
  const vars = edits ?? saved;
  const dirty = edits !== null && JSON.stringify(edits) !== JSON.stringify(saved);
  const [newVar, setNewVar] = useState({ name: "", value: "" });
  const [newSecret, setNewSecret] = useState({ name: "", value: "" });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setFailure(undefined);
    try {
      await task();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const refresh = () => Promise.all([
    mutate(getGetDraftKey(app)), mutate(getListSecretsKey(app)), mutate(getListDeploymentsKey(app)), mutate(getGetEntitiesKey(app)),
  ]);

  const saveVars = (deploy: boolean) => run(async () => {
    if (!draft) return;
    const next = { ...draft, vars };
    await saveDraft(app, next);
    if (deploy) await publishApp(app, { ...next, label: "Update variables" });
    setEdits(null);
    await refresh();
  });

  const addVar = () => {
    if (!nameRule.test(newVar.name)) return setFailure("Variable names use letters, digits and underscores, e.g. API_URL.");
    setEdits({ ...vars, [newVar.name]: newVar.value });
    setNewVar({ name: "", value: "" });
  };

  const addSecret = () => run(async () => {
    if (!nameRule.test(newSecret.name)) throw new Error("Secret names use letters, digits and underscores, e.g. API_KEY.");
    await putSecret(app, newSecret.name, { value: newSecret.value });
    setNewSecret({ name: "", value: "" });
    await refresh();
  });

  return (
    <Page title="Environment" description={<>Variables and secrets are plain strings on <code>env</code>. Variables ship with the next deploy; setting or deleting a secret redeploys the active revision straight away.</>}>
      {failure && <p className="text-sm text-destructive">{failure}</p>}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Variables</h3>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={!dirty || busy} onClick={() => saveVars(false)}>Save draft</Button>
            <Button size="sm" disabled={!dirty || busy} onClick={() => saveVars(true)}>Save and deploy</Button>
          </div>
        </div>
        <Surface>
          <Table>
            <TableHeader><TableRow><TableHead className="w-1/3">Name</TableHead><TableHead>Value</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
            <TableBody>
              {Object.entries(vars).map(([name, value]) => (
                <TableRow key={name}>
                  <TableCell className="font-mono text-xs">{name}</TableCell>
                  <TableCell>
                    <Input aria-label={`Value of ${name}`} className="h-8 font-mono text-xs" value={value}
                      onChange={(e) => setEdits({ ...vars, [name]: e.target.value })} />
                  </TableCell>
                  <TableCell>
                    <Button size="icon" variant="ghost" aria-label={`Remove ${name}`}
                      onClick={() => { const next = { ...vars }; delete next[name]; setEdits(next); }}><IconTrash /></Button>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell><Input aria-label="New variable name" placeholder="API_URL" className="h-8 font-mono text-xs" value={newVar.name}
                  onChange={(e) => setNewVar({ ...newVar, name: e.target.value })} /></TableCell>
                <TableCell><Input aria-label="New variable value" placeholder="value" className="h-8 font-mono text-xs" value={newVar.value}
                  onChange={(e) => setNewVar({ ...newVar, value: e.target.value })} onKeyDown={(e) => e.key === "Enter" && addVar()} /></TableCell>
                <TableCell><Button size="sm" variant="outline" disabled={!newVar.name} onClick={addVar}>Add</Button></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Surface>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Secrets</h3>
        <Surface>
          <Table>
            <TableHeader><TableRow><TableHead className="w-1/3">Name</TableHead><TableHead>Updated</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
            <TableBody>
              {secrets.length === 0 && <TableRow><TableCell colSpan={3}><Empty>No secrets.</Empty></TableCell></TableRow>}
              {secrets.map((secret) => (
                <TableRow key={secret.name}>
                  <TableCell className="font-mono text-xs">{secret.name}</TableCell>
                  <TableCell className="text-muted-foreground">{time(secret.updatedAt)}</TableCell>
                  <TableCell>
                    <Button size="icon" variant="ghost" aria-label={`Delete ${secret.name}`} disabled={busy}
                      onClick={() => run(async () => { await deleteSecret(app, secret.name); await refresh(); })}><IconTrash /></Button>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell><Input aria-label="New secret name" placeholder="API_KEY" className="h-8 font-mono text-xs" value={newSecret.name}
                  onChange={(e) => setNewSecret({ ...newSecret, name: e.target.value })} /></TableCell>
                <TableCell><Input aria-label="New secret value" type="password" autoComplete="off" placeholder="value (write-only)" className="h-8 font-mono text-xs"
                  value={newSecret.value} onChange={(e) => setNewSecret({ ...newSecret, value: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && addSecret()} /></TableCell>
                <TableCell><Button size="sm" variant="outline" disabled={!newSecret.name || !newSecret.value || busy} onClick={addSecret}>Set</Button></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Surface>
      </section>
    </Page>
  );
}
