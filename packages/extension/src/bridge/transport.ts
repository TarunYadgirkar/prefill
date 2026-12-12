import type { BridgeRequest, BridgeResponse } from "@prefill/engine";

export type BridgeTransport = (request: BridgeRequest) => Promise<BridgeResponse>;

export const NATIVE_HOST_NAME = "com.tarunyadgirkar.prefill";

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
