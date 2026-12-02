import { useGetHealth } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SettingsDialog } from "@/components/SettingsDialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { projectHref, projectsHref, useRoute } from "@/lib/route";

const sectionTitle: Record<string, string> = {
  overview: "Overview", source: "Source", api: "API docs", objects: "Objects", durable: "Durable Objects",
  queue: "Queues", workflows: "Workflows", deployments: "Deployments", environment: "Environment", bindings: "Bindings", storage: "Storage",
};

export function SiteHeader() {
  const route = useRoute();
  const { data, error } = useGetHealth({ swr: { refreshInterval: 3000, shouldRetryOnError: false } });
  const ready = data?.status === 200 && data.data.ready;
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-2 data-[orientation=vertical]:h-4" />
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              {route.page === "projects" ? <BreadcrumbPage>Projects</BreadcrumbPage> : <BreadcrumbLink href={projectsHref}>Projects</BreadcrumbLink>}
            </BreadcrumbItem>
            {route.page === "project" && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {route.section === "overview" ? <BreadcrumbPage>{route.app}</BreadcrumbPage> : <BreadcrumbLink href={projectHref(route.app)}>{route.app}</BreadcrumbLink>}
                </BreadcrumbItem>
                {route.section !== "overview" && (
                  <>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem><BreadcrumbPage>{sectionTitle[route.section]}</BreadcrumbPage></BreadcrumbItem>
                  </>
                )}
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex items-center gap-2">
          <Badge variant={ready ? "outline" : "secondary"}>{error ? "Unreachable" : ready ? "Fleet ready" : "Starting…"}</Badge>
          <Button variant="ghost" asChild size="sm" className="hidden sm:flex"><a href="/api">API reference</a></Button>
          <SettingsDialog />
        </div>
      </div>
    </header>
  );
}
