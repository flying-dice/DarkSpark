import {
  IconApi, IconBolt, IconBook, IconBox, IconClock, IconCode, IconKey, IconPlayerPlay, IconPlus, IconSearch,
  IconServer2, IconTable, IconWorld,
} from "@tabler/icons-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { mutate } from "swr";
import { type ProjectSummaryData, createApp, getListProjectsKey, useGetFleet, useListProjects } from "@/api";
import { LogoMark } from "@/components/Logo";
import { ago } from "@/components/app/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { projectHref, storageHref } from "@/lib/route";

const mib = (bytes: number | null) => (bytes === null ? "—" : `${Math.round(bytes / 1024 / 1024)} MiB`);

function Hero() {
  const { data, error } = useGetFleet({ swr: { refreshInterval: 3000 } });
  const fleet = data?.status === 200 ? data.data : undefined;
  return (
    <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#241a5c] via-[#150f33] to-[#0a0820] p-6 text-white shadow-lg lg:p-8">
      <div className="pointer-events-none absolute -right-16 -top-24 size-96 rounded-full bg-fuchsia-600/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 left-1/3 size-80 rounded-full bg-orange-500/15 blur-3xl" />
      <div className="relative flex flex-wrap items-center gap-6">
        <LogoMark className="size-20 drop-shadow-[0_0_24px_rgba(255,154,60,0.45)]" />
        <div className="min-w-0 flex-1 space-y-2">
          <h1 className="text-3xl font-black tracking-tight lg:text-4xl">
            Dark<span className="bg-gradient-to-r from-orange-400 to-fuchsia-500 bg-clip-text text-transparent">Spark</span>
          </h1>
          <p className="max-w-xl text-sm text-white/70">
            Ship Workers to your own fleet, then see everything they hold: source, API docs, key-value and SQL data, queues and workflows.
          </p>
        </div>
      </div>
      <div className="relative mt-6 flex flex-wrap gap-2">
        {error && <span className="text-sm text-red-300">Fleet unavailable: {errorMessage(error)}</span>}
        {!fleet && !error && [0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-44 bg-white/10" />)}
        {fleet?.nodes.map((node) => (
          <div key={node.name} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs backdrop-blur">
            <span className={`size-2 rounded-full ${node.ready ? "bg-emerald-400 shadow-[0_0_8px_theme(colors.emerald.400)]" : "bg-red-400"}`} />
            <IconServer2 className="size-3.5 text-white/60" />
            <span className="font-medium">{node.name}</span>
            <span className="text-white/60">{node.residentCells ?? "—"} cells · {mib(node.rssBytes)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground [&_svg]:size-3.5">
      {icon}{children}
    </span>
  );
}

function ProjectCard({ project }: { project: ProjectSummaryData }) {
  const deployed = Boolean(project.version);
  const kv = project.storage.kv;
  const sql = project.storage.sqlite;
  return (
    <article className="group relative flex flex-col gap-4 rounded-xl border bg-card p-4 transition duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/50 hover:shadow-xl hover:shadow-fuchsia-500/10">
      <div className="flex items-start gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 text-lg font-black uppercase text-white shadow-md">
          {project.name[0]}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold leading-tight">
            <a href={projectHref(project.name)} className="after:absolute after:inset-0 after:content-['']">{project.name}</a>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {deployed ? <>deployed {ago(project.deployedAt)} · <span className="font-mono">{project.version?.slice(0, 8)}</span></> : "Not deployed yet"}
          </p>
        </div>
        <Badge variant={deployed ? "outline" : "secondary"} className="gap-1">
          <span className={`size-1.5 rounded-full ${deployed ? "bg-emerald-500" : "bg-muted-foreground"}`} />
          {deployed ? "Live" : "Draft"}
        </Badge>
      </div>

      <div className="flex min-h-14 flex-wrap content-start gap-1.5">
        {project.modules > 0 && <Chip icon={<IconCode />}>{project.modules} module{project.modules === 1 ? "" : "s"}</Chip>}
        {kv > 0 && <Chip icon={<IconKey />}>{kv} KV</Chip>}
        {sql > 0 && <Chip icon={<IconTable />}>{sql} SQL</Chip>}
        {project.assets > 0 && <Chip icon={<IconWorld />}>{project.assets} asset{project.assets === 1 ? "" : "s"}</Chip>}
        {project.crons > 0 && <Chip icon={<IconClock />}>{project.crons} cron</Chip>}
        {project.services.length > 0 && <Chip icon={<IconBolt />}>calls {project.services.join(", ")}</Chip>}
        {project.wasm > 0 && <Chip icon={<IconBox />}>WASM</Chip>}
        {project.specs.map((spec) => <Chip key={spec.name} icon={<IconBook />}>{spec.kind === "openapi" ? "OpenAPI" : "AsyncAPI"}</Chip>)}
        {!deployed && <span className="text-xs text-muted-foreground">Deploy to see what it can do.</span>}
      </div>

      <div className="relative z-10 flex items-center gap-1 border-t pt-3 text-xs">
        <Button asChild size="sm" variant="ghost" className="h-7 px-2"><a href={projectHref(project.name, "source")}><IconCode /> Source</a></Button>
        {project.specs.length > 0 && <Button asChild size="sm" variant="ghost" className="h-7 px-2"><a href={projectHref(project.name, "api")}><IconApi /> API</a></Button>}
        <Button asChild size="sm" variant="ghost" className="h-7 px-2"><a href={storageHref(project.name, "kv", null)}><IconKey /> Data</a></Button>
        <Button asChild size="sm" variant="ghost" className="ml-auto h-7 px-2 text-fuchsia-600 dark:text-fuchsia-400">
          <a href={projectHref(project.name)}><IconPlayerPlay /> Open</a>
        </Button>
      </div>
    </article>
  );
}

function NewProject() {
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string>();
  async function submit(event: FormEvent) {
    event.preventDefault();
    setFailure(undefined);
    try {
      await createApp({ name });
      await mutate(getListProjectsKey());
      window.location.hash = projectHref(name, "source");
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col justify-center gap-3 rounded-xl border-2 border-dashed p-4 text-sm transition hover:border-fuchsia-500/50">
      <div className="flex items-center gap-2 font-medium"><IconPlus className="size-4" /> New project</div>
      <Input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="my-project" aria-label="Project name" />
      <Button type="submit" size="sm" disabled={!name}>Create and open editor</Button>
      {failure && <p className="text-xs text-destructive">{failure}</p>}
    </form>
  );
}

/** The landing page: every project as a card, with what it does at a glance. */
export function ProjectsPage() {
  const { data, error } = useListProjects({ swr: { refreshInterval: 5000 } });
  const [query, setQuery] = useState("");
  const projects = (data?.status === 200 ? data.data.projects : []).filter((p) => p.name.includes(query.trim().toLowerCase()));

  return (
    <div className="flex flex-col gap-6 px-4 py-4 lg:px-6">
      <Hero />
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Projects</h2>
        <Badge variant="secondary">{data?.status === 200 ? data.data.projects.length : "…"}</Badge>
        <div className="relative ml-auto w-full max-w-xs">
          <IconSearch className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects" className="pl-8" aria-label="Search projects" />
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{errorMessage(error)}</p>}
      {!data && !error && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-44 rounded-xl" />)}</div>
      )}
      {data && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => <ProjectCard key={project.name} project={project} />)}
          {!query && <NewProject />}
          {query && projects.length === 0 && <p className="col-span-full py-8 text-center text-sm text-muted-foreground">No projects match “{query}”.</p>}
        </div>
      )}
    </div>
  );
}
