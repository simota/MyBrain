import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

const portValue = process.env["PORT"] ?? "8787";
const port = Number.parseInt(portValue, 10);

serve({
  fetch: createApp().fetch,
  port: Number.isFinite(port) ? port : 8787
});
