import { useMemo, useSyncExternalStore } from "react";

export type Section = "overview" | "source" | "api" | "objects" | "durable" | "queue" | "workflows" | "deployments" | "environment" | "bindings";
export type StorageKind = "kv" | "sqlite";

export type Route =
  | { page: "projects" }
  | { page: "project"; app: string; section: Section }
  | { page: "project"; app: string; section: "storage"; kind: StorageKind; name: string | null };

const sections = new Set<string>(["source", "api", "objects", "durable", "queue", "workflows", "deployments", "environment", "bindings"]);

/** `#/` is the landing page; `#/p/<app>[/<section>]` is a project. */
export function parseRoute(hash: string): Route {
  const match = /^#\/p\/([a-z0-9-]+)(?:\/([^?]*))?$/.exec(hash);
  if (!match) return { page: "projects" };
  const app = match[1] as string;
  const [section, first, second] = (match[2] ?? "").split("/");
  if (section === "storage" && (first === "kv" || first === "sqlite")) {
    return { page: "project", app, section: "storage", kind: first, name: second && second !== "_" ? second : null };
  }
  if (section && sections.has(section)) return { page: "project", app, section: section as Section };
  return { page: "project", app, section: "overview" };
}

const subscribe = (callback: () => void) => {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => parseRoute(hash), [hash]);
}

export const projectsHref = "#/";
export const projectHref = (app: string, section?: Section) => `#/p/${app}${section && section !== "overview" ? `/${section}` : ""}`;
export const storageHref = (app: string, kind: StorageKind, name: string | null) => `#/p/${app}/storage/${kind}/${name ?? "_"}`;
