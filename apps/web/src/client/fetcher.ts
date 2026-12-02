import type { ErrorData } from "./api.ts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly data: ErrorData | undefined,
  ) {
    super(data?.error ?? `Request failed (${status})`);
    this.name = "ApiError";
  }
}

/** Orval mutator: every generated hook goes through this. */
export const customFetch = async <T>(url: string, options?: RequestInit): Promise<T> => {
  const res = await fetch(url, options);
  const body = [204, 205, 304].includes(res.status)
    ? undefined
    : res.headers.get("content-type")?.includes("application/json")
      ? await res.json()
      : await res.text();
  if (!res.ok) throw new ApiError(res.status, body as ErrorData | undefined);
  return { data: body, status: res.status, headers: res.headers } as T;
};
