import {
  IconApi, IconArrowLeft, IconBook, IconBox, IconCode, IconCube, IconHistory, IconHome, IconKey,
  IconLayoutGrid, IconLink, IconLock, IconRoute, IconStack2, IconTable,
} from "@tabler/icons-react";
import type * as React from "react";
import { useGetEntities } from "@/api";
import { Logo } from "@/components/Logo";
import { Badge } from "@/components/ui/badge";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { type Route, type Section, projectHref, projectsHref, storageHref, useRoute } from "@/lib/route";

type Icon = React.ComponentType<{ className?: string }>;

function Item({ href, icon: Icon, children, active }: { href: string; icon: Icon; children: React.ReactNode; active: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={typeof children === "string" ? children : undefined}>
        <a href={href}><Icon />{children}</a>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function ProjectNav({ app, route }: { app: string; route: Extract<Route, { page: "project" }> }) {
  const { data } = useGetEntities(app, { swr: { refreshInterval: 10_000 } });
  const entities = data?.status === 200 ? data.data : undefined;
  const is = (section: Section) => route.section === section;
  return (
    <>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild tooltip="All projects"><a href={projectsHref}><IconArrowLeft />All projects</a></SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup className="pt-0">
        <div className="flex items-center gap-2 rounded-lg border bg-sidebar-accent/40 px-3 py-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-violet-600 to-fuchsia-600 text-sm font-bold uppercase text-white">
            {app[0]}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{app}</div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">{entities?.version?.slice(0, 12) ?? "not deployed"}</div>
          </div>
        </div>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>Build</SidebarGroupLabel>
        <SidebarGroupContent><SidebarMenu>
          <Item href={projectHref(app)} icon={IconHome} active={is("overview")}>Overview</Item>
          <Item href={projectHref(app, "source")} icon={IconCode} active={is("source")}>Source</Item>
          <Item href={projectHref(app, "deployments")} icon={IconHistory} active={is("deployments")}>Deployments</Item>
          <Item href={projectHref(app, "bindings")} icon={IconLink} active={is("bindings")}>Bindings</Item>
          <Item href={projectHref(app, "environment")} icon={IconLock} active={is("environment")}>Environment</Item>
        </SidebarMenu></SidebarGroupContent>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>Interface</SidebarGroupLabel>
        <SidebarGroupContent><SidebarMenu>
          <Item href={projectHref(app, "api")} icon={IconBook} active={is("api")}>API docs</Item>
        </SidebarMenu></SidebarGroupContent>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>Data</SidebarGroupLabel>
        <SidebarGroupContent><SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild={false} className="pointer-events-none text-muted-foreground"><IconKey />Key-value &amp; SQL</SidebarMenuButton>
            <SidebarMenuSub>
              {(entities?.storage ?? []).map((source) => {
                const active = route.section === "storage" && route.kind === source.kind && route.name === source.name;
                return (
                  <SidebarMenuSubItem key={`${source.kind}:${source.name}`}>
                    <SidebarMenuSubButton asChild isActive={active}>
                      <a href={storageHref(app, source.kind, source.name)}>
                        {source.kind === "kv" ? <IconKey /> : <IconTable />}
                        <span>{source.name ?? (source.kind === "kv" ? "Default KV" : "Default DB")}</span>
                      </a>
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                );
              })}
            </SidebarMenuSub>
          </SidebarMenuItem>
          <Item href={projectHref(app, "objects")} icon={IconBox} active={is("objects")}>Objects</Item>
          <Item href={projectHref(app, "durable")} icon={IconCube} active={is("durable")}>Durable Objects</Item>
        </SidebarMenu></SidebarGroupContent>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>Activity</SidebarGroupLabel>
        <SidebarGroupContent><SidebarMenu>
          <Item href={projectHref(app, "queue")} icon={IconStack2} active={is("queue")}>Queues</Item>
          <Item href={projectHref(app, "workflows")} icon={IconRoute} active={is("workflows")}>Workflows</Item>
        </SidebarMenu></SidebarGroupContent>
      </SidebarGroup>
    </>
  );
}

export function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const route = useRoute();
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" className="data-[slot=sidebar-menu-button]:p-1.5!">
              <a href={projectsHref}><Logo markClassName="size-9" /></a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {route.page === "project" ? <ProjectNav app={route.app} route={route} /> : (
          <SidebarGroup>
            <SidebarGroupLabel>Console</SidebarGroupLabel>
            <SidebarGroupContent><SidebarMenu>
              <Item href={projectsHref} icon={IconLayoutGrid} active>Projects</Item>
              <SidebarMenuItem>
                <SidebarMenuButton asChild tooltip="API reference"><a href="/api"><IconApi />API reference</a></SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu></SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <Badge variant="outline" className="w-fit text-[10px] text-muted-foreground">Spark runs on celld</Badge>
      </SidebarFooter>
    </Sidebar>
  );
}
