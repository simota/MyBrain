export interface MapChangeEvent {
  type: "maps_changed";
  id: number;
  reason: string;
  map_id?: string;
  revision?: number;
}

type MapChangeSubscriber = (event: MapChangeEvent) => void;

const subscribers = new Set<MapChangeSubscriber>();
let nextEventId = 1;

export function publishMapChange(input: Omit<MapChangeEvent, "type" | "id">) {
  const event: MapChangeEvent = {
    type: "maps_changed",
    id: nextEventId++,
    ...input
  };

  for (const subscriber of subscribers) {
    subscriber(event);
  }
}

export function mapChangeEventResponse(signal?: AbortSignal): Response {
  const encoder = new TextEncoder();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let send: MapChangeSubscriber | null = null;
  let activeController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const onAbort = () => {
    cleanup(activeController ?? undefined);
  };

  function cleanup(controller?: ReadableStreamDefaultController<Uint8Array>) {
    if (closed) return;
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    if (send) subscribers.delete(send);
    if (signal) signal.removeEventListener("abort", onAbort);
    try {
      controller?.close();
    } catch (_error: unknown) {
      // The stream may already be closed by the client.
    }
  }

  function write(controller: ReadableStreamDefaultController<Uint8Array>, value: string) {
    if (closed) return;
    try {
      controller.enqueue(encoder.encode(value));
    } catch (_error: unknown) {
      cleanup(controller);
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      activeController = controller;
      write(controller, ": connected\n\n");
      send = (event) => {
        write(
          controller,
          [
            `id: ${event.id}`,
            "event: maps_changed",
            `data: ${JSON.stringify(event)}`,
            "",
            ""
          ].join("\n")
        );
      };
      subscribers.add(send);
      heartbeat = setInterval(() => write(controller, ": keepalive\n\n"), 30_000);
      signal?.addEventListener("abort", onAbort, { once: true });
    },
    cancel() {
      cleanup(activeController ?? undefined);
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    }
  });
}
