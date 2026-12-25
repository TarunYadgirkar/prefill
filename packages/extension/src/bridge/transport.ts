import type { BridgeRequest, BridgeResponse } from "@prefill/engine";

export type BridgeTransport = (request: BridgeRequest) => Promise<BridgeResponse>;

export const NATIVE_HOST_NAME = "com.tarunyadgirkar.prefill";

export interface ApplicationId {
  id: string;
  title: string;
  submittedAt?: number;
}
export type ApplicationIds = Record<string, ApplicationId>;

// The background keeps the ids of this tab and site, out of the page's reach. Returns them after adding `ids`, which
// take the place of all of them when `replace` is set.
export async function syncApplicationIds(ids: ApplicationIds = {}, replace = false): Promise<ApplicationIds> {
  const runtime = (globalThis as { browser?: typeof chrome }).browser?.runtime ?? globalThis.chrome?.runtime;
  const saved: unknown = await runtime?.sendMessage?.({ channel: "prefill_applications", ids, replace }).catch(() => undefined);
  return (saved as ApplicationIds | undefined) ?? {};
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// Opening Prefill on the Mac for the first question can take half a minute.
const NO_ANSWER_MS = 35_000;

// Safari never answers what was asked while the extension was switched off, and Fill would wait for it forever.
export function withTimeLimit(transport: BridgeTransport): BridgeTransport {
  return async (request) => {
    // Matching questions can take a minute, and nothing waits for it.
    if (request.type === "resolveQuestions") return transport(request);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const givenUp = new Promise<BridgeResponse>((resolve) => {
      timer = setTimeout(() => resolve({ type: "error", code: "no_answer", message: "No answer from the extension" }), NO_ANSWER_MS);
    });
    return Promise.race([transport(request), givenUp]).finally(() => clearTimeout(timer));
  };
}

export function createPageTransport(): BridgeTransport {
  return async (request) => {
    const runtime = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser?.runtime
      ?? globalThis.chrome?.runtime;
    if (!runtime?.sendMessage) {
      return { type: "error", code: "no_runtime", message: "Extension runtime unavailable" };
    }
    try {
      const response = (await runtime.sendMessage({ channel: "prefill_rpc", request })) as BridgeResponse | undefined;
      return response ?? { type: "error", code: "empty_response", message: "No reply from background worker" };
    } catch (err) {
      return {
        type: "error",
        code: "transport_error",
        message: err instanceof Error ? err.message : "Bridge error",
      };
    }
  };
}
