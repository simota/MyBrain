import { describe, expect, it } from "vitest";
import { mapChangeEventResponse, publishMapChange } from "./mapEvents.js";

describe("map change events", () => {
  it("streams map change notifications as server-sent events", async () => {
    const abortController = new AbortController();
    const response = mapChangeEventResponse(abortController.signal);
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();

    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    expect(reader).toBeDefined();
    if (!reader) return;

    try {
      const connected = await reader.read();
      expect(decoder.decode(connected.value)).toContain(": connected");

      publishMapChange({
        reason: "test",
        map_id: "22222222-2222-4222-8222-222222222222",
        revision: 2
      });

      const event = await reader.read();
      const text = decoder.decode(event.value);
      expect(text).toContain("event: maps_changed");
      expect(text).toContain('"reason":"test"');
      expect(text).toContain('"revision":2');
    } finally {
      abortController.abort();
      await reader.cancel().catch(() => undefined);
    }
  });
});
