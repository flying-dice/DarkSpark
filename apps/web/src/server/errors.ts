/** An expected failure that maps to an HTTP status and a client-safe message. */
export class HttpError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 405 | 409 | 413 | 415 | 422 | 502 | 503,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
