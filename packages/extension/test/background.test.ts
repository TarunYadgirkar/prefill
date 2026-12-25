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

  it("passes on a frame check only from the first frame that heard the token", async () => {
    vi.resetModules();
    let onMessage: ((msg: unknown, sender: unknown, respond: () => void) => unknown) | undefined;
    const sendMessage = vi.fn(async () => undefined);
    vi.stubGlobal("chrome", { runtime: { onMessage: { addListener: (l: typeof onMessage) => (onMessage = l) } }, tabs: { sendMessage } });
    await import("../src/background");
    const say = (frameId: number, visible?: boolean): unknown =>
      onMessage!({ channel: "prefill_frame", token: "t", visible }, { tab: { id: 1 }, frameId }, () => undefined);
    say(0);
    say(5);
    say(5, true);
    expect(sendMessage).not.toHaveBeenCalled();
    say(0, false);
    expect(sendMessage.mock.calls).toEqual([[1, { channel: "prefill_frame", token: "t", visible: false }]]);
    vi.unstubAllGlobals();
  });

  it("answers other requests while questions are being matched", async () => {
    vi.resetModules();
    const slow = fakePort({ type: "resolvedQuestions", bindings: {} });
    slow.postMessage.mockImplementation(() => undefined);
    const quick = fakePort({ type: "mutationOk" } as unknown as BridgeResponse);
    const ports = [slow, quick];
    let onRpc: ((msg: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | undefined) | undefined;
    vi.stubGlobal("chrome", {
      runtime: {
        connectNative: vi.fn(() => ports.shift()),
        onMessage: { addListener: (l: typeof onRpc) => (onRpc = l) },
      },
    });
    await import("../src/background");

    const questions = vi.fn();
    onRpc!({ channel: "prefill_rpc", request: { type: "resolveQuestions", host: "example.com", questions: [] } }, {}, questions);
    const snapshot = vi.fn();
    onRpc!({ channel: "prefill_rpc", request: { type: "getSnapshot", host: "example.com" } }, {}, snapshot);

    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledWith({ type: "mutationOk" }));
    expect(questions).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
