import { HttpError } from "./errors.ts";
import { AppService } from "./services/AppService.ts";
import { FleetService } from "./services/FleetService.ts";
import { McpService } from "./services/McpService.ts";

/** Shared services, reachable from routes as `c.var.app`. */
export class Application {
  readonly apps = new AppService();
  readonly fleet = new FleetService();
  readonly mcp = new McpService(this.apps, this.fleet, () => this.requireReady());
  #ready = false;

  get ready() {
    return this.#ready;
  }

  requireReady() {
    if (!this.#ready) throw new HttpError(503, "The fleet is starting.");
  }

  /** Prepare storage and deploy the router; flips readiness when done. */
  async start() {
    await this.apps.initialize();
    this.#ready = true;
  }
}
