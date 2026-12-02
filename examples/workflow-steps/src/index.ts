import type { Bindings, Handler } from "@darkspark/runtime/sdk";
import type { z } from "zod";
import { type Order, app } from "./app.ts";

type Priced = z.infer<typeof Order> & { subtotal: number };

export default {
  fetch: app.fetch,

  /** Runs one named step; its return value is the next step's input. */
  workflowStep(name, value) {
    switch (name) {
      case "validate": {
        const order = value as z.infer<typeof Order>;
        if (!Array.isArray(order?.items) || !order.items.length) throw new Error("Order needs items.");
        return order;
      }
      case "price": {
        const order = value as z.infer<typeof Order>;
        return { ...order, subtotal: order.items.reduce((sum, item) => sum + item.price * item.qty, 0) } satisfies Priced;
      }
      case "summarize": {
        const { subtotal } = value as Priced;
        return { subtotal, total: Math.round(subtotal * 1.2 * 100) / 100, note: "Includes 20% tax." };
      }
      default:
        throw new Error(`Unknown step: ${name}`);
    }
  },
} satisfies Handler<Bindings>;
