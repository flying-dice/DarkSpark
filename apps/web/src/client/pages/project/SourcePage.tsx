import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import type { Extension } from "@codemirror/state";
import { IconCopy, IconDeviceFloppy, IconFilePlus, IconRocket, IconTrash } from "@tabler/icons-react";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useState } from "react";
import { mutate } from "swr";
import {
  type ProjectData,
  getGetDraftKey, getGetEntitiesKey, getListDeploymentsKey, getListProjectsKey,
  publishApp, saveDraft, useGetDeployment, useGetDraft, useListDeployments,
} from "@/api";
import { bytes } from "@/components/app/format";
import { Page } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const DRAFT = "draft";

function languageFor(path: string): Extension[] {
  if (/\.m?js$/.test(path)) return [javascript()];
  if (path.endsWith(".json")) return [json()];
  if (path.endsWith(".html")) return [html()];
  if (path.endsWith(".css")) return [css()];
  return [];
}

const snapshot = (project: ProjectData | undefined) => JSON.stringify({ entry: project?.entry, files: project?.files ?? {} });

/**
 * The code editor. The saved draft is editable; any published revision opens
 * read-only, with a way to copy it into the draft. Deploying saves the draft
 * and publishes it as a new revision.
 */
export function SourcePage({ app }: { app: string }) {
  const draftQuery = useGetDraft(app);
  const deploymentsQuery = useListDeployments(app, { swr: { refreshInterval: 10_000 } });
  const deployments = deploymentsQuery.data?.status === 200 ? deploymentsQuery.data.data.deployments : [];

  const [view, setView] = useState<string>(DRAFT);
  const revisionQuery = useGetDeployment(app, view, { swr: { enabled: view !== DRAFT } });
  const revision = revisionQuery.data?.status === 200 ? (revisionQuery.data.data.bundle as ProjectData) : undefined;

  // The editable working copy, and a snapshot of what's saved so we can show unsaved changes.
  const [buffer, setBuffer] = useState<ProjectData>();
  const [saved, setSaved] = useState<string>();
  useEffect(() => {
    if (buffer || draftQuery.data?.status !== 200) return;
    const draft = draftQuery.data.data as ProjectData;
    setBuffer(draft);
    setSaved(snapshot(draft));
  }, [buffer, draftQuery.data]);

  const editing = view === DRAFT;
  const project = editing ? buffer : revision;
  const dirty = editing && saved !== undefined && snapshot(buffer) !== saved;

  const [path, setPath] = useState<string>();
  const files = project?.files ?? {};
  const wasm = Object.keys((project as { wasm?: Record<string, string> } | undefined)?.wasm ?? {});
  const names = useMemo(() => {
    const entry = project?.entry;
    const rank = (name: string) => (name === entry ? 0 : name.startsWith("public/") ? 2 : 1);
    return Object.keys(files).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }, [files, project?.entry]);
  const current = path && path in files ? path : names[0];

  const [newFile, setNewFile] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<"save" | "deploy">();
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string }>();

  function edit(change: (p: ProjectData) => ProjectData) {
    setBuffer((b) => (b ? change(b) : b));
    setMessage(undefined);
  }

  async function save(): Promise<ProjectData | undefined> {
    if (!buffer) return;
    const result = await saveDraft(app, buffer);
    if (result.status !== 200) return;
    const next = result.data as ProjectData;
    setBuffer(next);
    setSaved(snapshot(next));
    await mutate(getGetDraftKey(app));
    return next;
  }

  async function run(kind: "save" | "deploy") {
    setBusy(kind);
    setMessage(undefined);
    try {
      const next = await save();
      if (kind === "deploy" && next) {
        const result = await publishApp(app, { ...next, label: label.trim() || `Console deploy ${new Date().toLocaleString()}` });
        if (result.status === 201) {
          await Promise.all([mutate(getListDeploymentsKey(app)), mutate(getListProjectsKey()), mutate(getGetEntitiesKey(app))]);
          setLabel("");
          setMessage({ kind: "ok", text: `Deployed ${result.data.version.slice(0, 12)}.` });
        }
      } else if (next) {
        setMessage({ kind: "ok", text: "Draft saved." });
      }
    } catch (e) {
      setMessage({ kind: "error", text: errorMessage(e) });
    } finally {
      setBusy(undefined);
    }
  }

  function addFile() {
    const name = newFile.trim().replace(/^\/+/, "");
    if (!name || name in (buffer?.files ?? {})) return;
    edit((b) => ({ ...b, files: { ...b.files, [name]: "" } }));
    setPath(name);
    setNewFile("");
  }

  function removeFile(name: string) {
    edit((b) => {
      const { [name]: _removed, ...rest } = b.files ?? {};
      return { ...b, files: rest };
    });
    setPath(undefined);
  }

  function copyToDraft() {
    if (!revision) return;
    setBuffer(revision);
    setView(DRAFT);
    setPath(current);
    setMessage({ kind: "ok", text: "Copied into the draft. Save or deploy to keep it." });
  }

  const loading = editing ? !buffer : !revision;
  const isModule = current ? !current.startsWith("public/") : false;

  return (
    <Page
      title="Source"
      description={editing
        ? "Edit the draft, save it, and deploy it as a new revision."
        : "Viewing a published revision (read-only). Copy it into the draft to edit."}
      actions={
        <>
          <Select value={view} onValueChange={(value) => { setView(value); setPath(undefined); setMessage(undefined); }}>
            <SelectTrigger className="h-8 w-64" aria-label="Revision"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={DRAFT}>Draft{dirty ? " (unsaved changes)" : ""}</SelectItem>
              {deployments.map((d) => <SelectItem key={d.id} value={d.id}>{d.label.slice(0, 30)} · {d.version.slice(0, 8)}</SelectItem>)}
            </SelectContent>
          </Select>
          {editing ? (
            <>
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Deploy label" aria-label="Deploy label" className="h-8 w-44" />
              <Button size="sm" variant="outline" disabled={!dirty || busy !== undefined} onClick={() => run("save")}><IconDeviceFloppy /> Save</Button>
              <Button size="sm" disabled={busy !== undefined || !buffer} onClick={() => run("deploy")}><IconRocket /> {busy === "deploy" ? "Deploying…" : "Deploy"}</Button>
            </>
          ) : (
            <Button size="sm" onClick={copyToDraft} disabled={!revision}><IconCopy /> Edit a copy</Button>
          )}
        </>
      }
    >
      {message && <p className={cn("text-sm", message.kind === "error" ? "text-destructive" : "text-emerald-600")}>{message.text}</p>}
      {(draftQuery.error || revisionQuery.error) && <p className="text-sm text-destructive">{errorMessage(draftQuery.error ?? revisionQuery.error)}</p>}

      <div className="grid min-h-[28rem] flex-1 gap-3 lg:grid-cols-[15rem_1fr]">
        <aside className="flex flex-col gap-2 rounded-lg border bg-card p-2">
          <ul className="flex-1 space-y-0.5 overflow-auto text-sm">
            {names.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  onClick={() => setPath(name)}
                  className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left hover:bg-muted", name === current && "bg-muted font-medium")}
                >
                  <span className="truncate font-mono text-xs">{name}</span>
                  {name === project?.entry && <Badge variant="secondary">entry</Badge>}
                </button>
              </li>
            ))}
            {wasm.map((name) => (
              <li key={name} className="flex items-center justify-between gap-2 px-2 py-1 text-muted-foreground">
                <span className="truncate font-mono text-xs">{name}</span><Badge variant="outline">wasm</Badge>
              </li>
            ))}
            {!loading && names.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground">No files.</li>}
          </ul>
          {editing && (
            <div className="space-y-2 border-t pt-2">
              <div className="flex gap-1">
                <Input value={newFile} onChange={(e) => setNewFile(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addFile()}
                  placeholder="lib/util.mjs" aria-label="New file path" className="h-8 text-xs" />
                <Button size="icon" variant="outline" className="size-8 shrink-0" onClick={addFile} aria-label="Add file"><IconFilePlus /></Button>
              </div>
              {current && (
                <div className="flex gap-1">
                  {isModule && current !== project?.entry && (
                    <Button size="sm" variant="outline" className="h-7 flex-1 text-xs" onClick={() => edit((b) => ({ ...b, entry: current }))}>Set as entry</Button>
                  )}
                  {current !== project?.entry && (
                    <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => removeFile(current)}><IconTrash /> Delete</Button>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>

        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
          <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs">
            <span className="font-mono">{current ?? "—"}</span>
            {current && <span className="text-muted-foreground">{bytes(new TextEncoder().encode(files[current] ?? "").length)}</span>}
            {dirty && <Badge variant="secondary" className="ml-auto">Unsaved changes</Badge>}
          </div>
          {loading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p>
            : current === undefined ? <p className="p-4 text-sm text-muted-foreground">Select or add a file.</p>
            : (
              <CodeMirror
                key={`${view}:${current}`}
                value={files[current] ?? ""}
                height="calc(100svh - var(--header-height) - 15rem)"
                minHeight="24rem"
                extensions={languageFor(current)}
                editable={editing}
                readOnly={!editing}
                basicSetup={{ foldGutter: true, highlightActiveLine: editing }}
                onChange={(value) => edit((b) => ({ ...b, files: { ...b.files, [current]: value } }))}
              />
            )}
        </section>
      </div>
    </Page>
  );
}
