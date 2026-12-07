import type { BridgeRequest, BridgeResponse } from "@prefill/engine";
import { NATIVE_HOST_NAME } from "./bridge/transport";

const runtime = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser?.runtime
  ?? globalThis.chrome?.runtime;

function isSafari(): boolean {
  return typeof (globalThis as { browser?: { runtime?: { sendNativeMessage?: unknown } } }).browser?.runtime?.sendNativeMessage === "function"
    && typeof navigator !== "undefined"
    && /Safari/iu.test(navigator.userAgent)
    && !/Chrome|Chromium|Edg/iu.test(navigator.userAgent);
}

interface PendingNative {
  resolve: (value: BridgeResponse) => void;
  reject: (reason: Error) => void;
}

let persistentPort: { port: chrome.runtime.Port; queue: PendingNative[] } | null = null;

function sendOverPersistentPort(request: BridgeRequest): Promise<BridgeResponse> {
  return new Promise((resolve, reject) => {
    if (!persistentPort) {
      const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
      const queue: PendingNative[] = [];
      port.onMessage.addListener((reply: unknown) => {
        const next = queue.shift();
        next?.resolve((reply as BridgeResponse) ?? { type: "error", code: "empty", message: "No response from native host" });
      });
      port.onDisconnect.addListener(() => {
        const reason = new Error(chrome.runtime.lastError?.message ?? "Native host disconnected");
        persistentPort = null;
        while (queue.length > 0) queue.shift()?.reject(reason);
      });
      persistentPort = { port, queue };
    }
    persistentPort.queue.push({ resolve, reject });
    try {
      persistentPort.port.postMessage(request);
    } catch (err) {
      const idx = persistentPort.queue.findIndex((item) => item.resolve === resolve);
      if (idx >= 0) persistentPort.queue.splice(idx, 1);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function sendNative(request: BridgeRequest): Promise<BridgeResponse> {
  if (!runtime) {
    return { type: "error", code: "no_runtime", message: "Runtime unavailable" };
  }
  try {
    if (isSafari()) {
      const browserRuntime = (globalThis as unknown as { browser: { runtime: { sendNativeMessage: (id: string, msg: unknown) => Promise<unknown> } } }).browser.runtime;
      const res = await browserRuntime.sendNativeMessage(NATIVE_HOST_NAME, request);
      return (res as BridgeResponse) ?? { type: "error", code: "empty", message: "No response from native app" };
    }
    return await sendOverPersistentPort(request);
  } catch (err) {
    return {
      type: "error",
      code: "native_error",
      message: err instanceof Error ? err.message : "Native host unavailable",
    };
  }
}

runtime?.onMessage?.addListener((msg: unknown, _sender, sendResponse) => {
  const payload = msg as { channel?: string; request?: BridgeRequest } | undefined;
  if (payload?.channel !== "prefill_rpc" || !payload.request) return;
  void sendNative(payload.request).then(sendResponse);
  return true;
});
