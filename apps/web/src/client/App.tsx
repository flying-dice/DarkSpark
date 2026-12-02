import "./index.css";

import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProjectsPage } from "@/pages/ProjectsPage";
import { ApiPage } from "@/pages/project/ApiPage";
import { BindingsPage } from "@/pages/project/BindingsPage";
import { DurablePage, ObjectsPage } from "@/pages/project/DataPages";
import { QueuesPage } from "@/pages/project/QueuesPage";
import { WorkflowsPage } from "@/pages/project/WorkflowsPage";
import { EnvironmentPage } from "@/pages/project/EnvironmentPage";
import { DeploymentsPage } from "@/pages/project/DeploymentsPage";
import { OverviewPage } from "@/pages/project/OverviewPage";
import { SourcePage } from "@/pages/project/SourcePage";
import { StoragePage } from "@/pages/project/StoragePage";
import { type Route, useRoute } from "@/lib/route";

function View({ route }: { route: Route }) {
  if (route.page === "projects") return <ProjectsPage />;
  const { app } = route;
  switch (route.section) {
    case "source": return <SourcePage key={app} app={app} />;
    case "api": return <ApiPage key={app} app={app} />;
    case "storage": return <StoragePage key={`${app}:${route.kind}:${route.name}`} app={app} kind={route.kind} name={route.name} />;
    case "objects": return <ObjectsPage app={app} />;
    case "durable": return <DurablePage app={app} />;
    case "queue": return <QueuesPage key={app} app={app} />;
    case "workflows": return <WorkflowsPage key={app} app={app} />;
    case "bindings": return <BindingsPage key={app} app={app} />;
    case "environment": return <EnvironmentPage key={app} app={app} />;
    case "deployments": return <DeploymentsPage app={app} />;
    default: return <OverviewPage app={app} />;
  }
}

export function App() {
  const route = useRoute();
  return (
    <TooltipProvider>
      <SidebarProvider
        style={{ "--sidebar-width": "calc(var(--spacing) * 68)", "--header-height": "calc(var(--spacing) * 12)" } as React.CSSProperties}
      >
        <AppSidebar variant="inset" />
        <SidebarInset>
          <SiteHeader />
          <div className="@container/main flex flex-1 flex-col">
            <View route={route} />
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}

export default App;
