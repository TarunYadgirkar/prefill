import type { BridgeRequest, BridgeResponse } from "@prefill/engine";
import { NATIVE_HOST_NAME, type ApplicationIds } from "./bridge/transport";

const api = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser ?? globalThis.chrome;
const runtime = api?.runtime;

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

// The host answers one request at a time, and matching questions can take a minute, so those get their own.
type Lane = "main" | "questions";
const persistentPorts: Partial<Record<Lane, { port: chrome.runtime.Port; queue: PendingNative[] }>> = {};

function sendOverPersistentPort(request: BridgeRequest, lane: Lane): Promise<BridgeResponse> {
  return new Promise((resolve, reject) => {
    let persistentPort = persistentPorts[lane];
    if (!persistentPort) {
      const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
      const queue: PendingNative[] = [];
      port.onMessage.addListener((reply: unknown) => {
        const next = queue.shift();
        next?.resolve((reply as BridgeResponse) ?? { type: "error", code: "empty", message: "No response from native host" });
        if (persistentPorts[lane]?.port !== port && queue.length === 0) port.disconnect();
      });
      port.onDisconnect.addListener(() => {
        const reason = new Error(chrome.runtime.lastError?.message ?? "Native host disconnected");
        if (persistentPorts[lane]?.port === port) delete persistentPorts[lane];
        while (queue.length > 0) queue.shift()?.reject(reason);
      });
      persistentPort = persistentPorts[lane] = { port, queue };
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
    const lane = request.type === "resolveQuestions" ? "questions" : "main";
    const pending = sendOverPersistentPort(request, lane);
    const used = persistentPorts[lane];
    const reply = await pending;
    if (reply.type !== "error" || reply.code !== "app_offline") return reply;
    // A host started before Prefill.app was reinstalled fails the app's signature check for good;
    // only a fresh host gets through.
    if (used && persistentPorts[lane] === used) {
      delete persistentPorts[lane];
      if (used.queue.length === 0) used.port.disconnect();
    }
    return await sendOverPersistentPort(request, lane);
  } catch (err) {
    return {
      type: "error",
      code: "native_error",
      message: err instanceof Error ? err.message : "Native host unavailable",
    };
  }
}

// Tab and origin -> its applications, so steps that load a new page and a rejected submit that reloads keep one id.
// In memory only: storage.session needs a permission. If the browser stops this script, the next step gets a new id.
const applicationIds = new Map<string, ApplicationIds>();
api?.tabs?.onRemoved?.addListener((tab) => {
  for (const key of applicationIds.keys()) if (key.startsWith(`${String(tab)} `)) applicationIds.delete(key);
});

// Token -> the frame that heard it first, which is the parent of the frame that asked.
const frameChecks = new Map<string, string>();

runtime?.onMessage?.addListener((msg: unknown, sender, sendResponse) => {
  const payload = msg as { channel?: string; request?: BridgeRequest; ids?: ApplicationIds; replace?: boolean; token?: string; visible?: boolean } | undefined;
  if (payload?.channel === "prefill_applications" && sender.tab?.id !== undefined && sender.url) {
    const key = `${String(sender.tab.id)} ${new URL(sender.url).origin}`;
    const ids = { ...(payload.replace ? {} : applicationIds.get(key)), ...payload.ids };
    if (payload.replace || Object.keys(ids).length > 0) applicationIds.set(key, ids);
    sendResponse(ids);
    return;
  }
  // Content scripts cannot message each other; pass a parent frame's answer on to the frame that asked.
  if (payload?.channel === "prefill_frame" && sender.tab?.id !== undefined && payload.token) {
    const from = `${String(sender.tab.id)} ${String(sender.frameId)}`;
    const parent = frameChecks.get(payload.token);
    if (parent === undefined) frameChecks.set(payload.token, from);
    if (payload.visible === undefined || parent !== from) return;
    frameChecks.delete(payload.token);
    void api.tabs.sendMessage(sender.tab.id, msg).catch(() => undefined);
    return;
  }
  if (payload?.channel !== "prefill_rpc" || !payload.request) return;
  void sendNative(payload.request).then(sendResponse);
  return true;
});
