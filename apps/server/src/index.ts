import { startLocalApi } from "./server.js";

let localApi: Awaited<ReturnType<typeof startLocalApi>> | null = null;

localApi = await startLocalApi();
console.info(JSON.stringify({
  action: "local_api_started",
  host: localApi.host,
  port: localApi.port
}));

async function shutdown() {
  if (!localApi) return;
  await localApi.close();
  localApi = null;
}

process.once("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});
