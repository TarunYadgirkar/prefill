import { describe, expect, it, vi } from "vitest";
import type { BridgeResponse } from "@prefill/engine";

type Listener = (msg: unknown) => void;

function fakePort(reply: BridgeResponse) {
  const onMessage: Listener[] = [];
  const port = {
    disconnect: vi.fn(),
    postMessage: vi.fn(() => queueMicrotask(() => onMessage.forEach((l) => l(reply)))),
    onMessage: { addListener: (l: Listener) => onMessage.push(l) },
    onDisconnect: { addListener: vi.fn() },
  };
  return port;
}

describe("Chrome native bridge", () => {
  it("replaces a host the reinstalled app rejects and retries once", async () => {
    const stale = fakePort({ type: "error", code: "app_offline", message: "Open Prefill on your Mac" });
    const fresh = fakePort({ type: "mutationOk" } as unknown as BridgeResponse);
    const ports = [stale, fresh];
    let onRpc: ((msg: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | undefined) | undefined;
    vi.stubGlobal("chrome", {
      runtime: {
        connectNative: vi.fn(() => ports.shift()),
        onMessage: { addListener: (l: typeof onRpc) => (onRpc = l) },
      },
    });
    await import("../src/background");

    const reply = await new Promise((respond) =>
      onRpc!({ channel: "prefill_rpc", request: { type: "getSnapshot", host: "example.com" } }, {}, respond),
    );

    expect(reply).toEqual({ type: "mutationOk" });
    expect(stale.disconnect).toHaveBeenCalled();
    expect(fresh.disconnect).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
