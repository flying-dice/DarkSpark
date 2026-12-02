import { IconTrash, IconUpload } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { mutate } from "swr";
import { type SpecInfoData, deleteSpec, getListProjectsKey, getListSpecsKey, putSpec, useListSpecs } from "@/api";
import { Empty, time } from "@/components/app/format";
import { Page } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";

const slugFrom = (filename: string) =>
  filename.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "api";

/**
 * The project's API documents (OpenAPI 3.x or AsyncAPI), rendered by Scalar.
 * Documents are attached explicitly: upload here, or use the API, an MCP
 * agent, or `darkspark.specs` with `bun run deploy`.
 */
export function ApiPage({ app }: { app: string }) {
  const { data, error } = useListSpecs(app, { swr: { refreshInterval: 10_000 } });
  const specs = data?.status === 200 ? data.data.specs : [];
  const [chosen, setChosen] = useState<string>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  const selected: SpecInfoData | undefined = specs.find((spec) => spec.name === chosen) ?? specs[0];

  async function upload(chosenFile: File | undefined) {
    if (!chosenFile) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const specName = name || slugFrom(chosenFile.name);
      await putSpec(app, specName, { content: await chosenFile.text() });
      await Promise.all([mutate(getListSpecsKey(app)), mutate(getListProjectsKey())]);
      setChosen(specName);
      setName("");
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  async function remove(spec: SpecInfoData) {
    setFailure(undefined);
    try {
      await deleteSpec(app, spec.name);
      setChosen(undefined);
      await Promise.all([mutate(getListSpecsKey(app)), mutate(getListProjectsKey())]);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }

  return (
    <Page
      title="API docs"
      description="OpenAPI 3.x and AsyncAPI 2/3 descriptions of what this project does. They're attached explicitly, never read from the Worker."
      actions={
        <>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="name (optional)" aria-label="Spec name" className="h-8 w-36" />
          <input ref={file} type="file" accept=".json,.yaml,.yml,application/json" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}><IconUpload /> Upload</Button>
        </>
      }
    >
      {(failure || error) && <p className="text-sm text-destructive">{failure ?? errorMessage(error)}</p>}
      {!selected ? (
        <div className="rounded-lg border border-dashed">
          <Empty>
            No API documents yet. Upload an OpenAPI or AsyncAPI file (JSON or YAML), or attach one with{" "}
            <code>PUT /api/apps/{app}/specs/&lt;name&gt;</code>, the <code>set_spec</code> MCP tool, or <code>darkspark.specs</code> in package.json.
          </Empty>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {specs.map((spec) => (
              <Button key={spec.name} size="sm" variant={spec.name === selected.name ? "default" : "outline"} onClick={() => setChosen(spec.name)}>
                {spec.title} <Badge variant="secondary" className="ml-1">{spec.kind}</Badge>
              </Button>
            ))}
            <span className="ml-auto text-xs text-muted-foreground">
              {selected.version && `v${selected.version} · `}updated {time(selected.updatedAt)}
            </span>
            <Button size="sm" variant="ghost" asChild>
              <a href={`/api/apps/${app}/specs/${selected.name}`} target="_blank" rel="noreferrer">Raw JSON</a>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => remove(selected)} aria-label="Remove document"><IconTrash /></Button>
          </div>
          <iframe
            key={`${selected.name}:${selected.updatedAt}`}
            title={`${selected.title} API reference`}
            src={`/api/apps/${app}/specs/${selected.name}/docs`}
            className="h-[calc(100svh-var(--header-height)-11rem)] min-h-96 w-full rounded-lg border bg-background"
          />
        </>
      )}
    </Page>
  );
}
