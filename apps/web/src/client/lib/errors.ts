/** Human-readable text for anything thrown by the API client (usually an ApiError). */
export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "Request failed.");
