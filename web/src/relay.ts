import { parsePageRequest, parsePageResponse, type ErrorResponse, type PageRequest, type PageResponse } from "./messages";
import { isAtsFrame } from "./atsFrames";
import { isTrustedPage } from "./origin";

export type SendNative = (message: unknown) => Promise<unknown>;
// Marks Prefill's row in Safari's page menu with the number of values waiting for review.
export type MarkForReview = (tabId: number, count: number) => void;

const badReply: ErrorResponse = { type: "error", reason: "unreadable reply" };
const MAX_CACHE = 50;
const bootstrapCache = new Map<string, PageResponse>();

function cacheKey(sender: MessageSender, host: string): string {
  return `${String(sender.tab?.id ?? 0)}:${String(sender.frameId ?? 0)}:${host}`;
}

function invalidateHostCache(host: string): void {
  const suffix = `:${host}`;
  for (const key of bootstrapCache.keys()) {
    if (key.endsWith(suffix)) bootstrapCache.delete(key);
  }
}

function isCacheableBootstrap(request: PageRequest): boolean {
  return request.type === "pageBootstrap" && request.customFields.every((field) => field.focused !== true);
}

// The page's host, taken from what Safari says about the sender: this extension's own
// content script, in the top frame of a normal tab showing a secure page, or in a frame
// showing one of the job application forms in atsFrames.ts, whose own host it then is.
// Private Browsing tabs never reach the app, so nothing about them is kept. Anything
// Safari leaves out counts as a no.
function senderHost(sender: MessageSender, extensionId: string): string | undefined {
  if (sender.id !== extensionId || sender.tab?.incognito !== false) return undefined;
  const url = senderUrl(sender);
  if (url === undefined || !isTrustedPage(url.protocol, url.hostname)) return undefined;
  return isAllowedFrame(sender.frameId, url) ? url.hostname : undefined;
}

function senderUrl(sender: MessageSender): URL | undefined {
  try {
    return new URL(sender.url ?? "");
  } catch {
    return undefined;
  }
}

function isAllowedFrame(frameId: number | undefined, url: URL): boolean {
  return frameId === 0 || (frameId !== undefined && isAtsFrame(url.protocol, url.hostname));
}

function boundToSender(request: PageRequest, host: string): PageRequest {
  return request.type === "ping" ? request : { ...request, host };
}

// Values saved straight to the card leave no mark, since Undo in the sheet covers them.
function markIfWaiting(
  response: PageResponse,
  sender: MessageSender,
  mark: MarkForReview | undefined,
): void {
  const tabId = sender.tab?.id;
  if (
    response.type !== "captureResult" ||
    response.review === 0 ||
    tabId === undefined
  )
    return;
  mark?.(tabId, response.review);
}

// Only well-formed page requests from this extension's content script reach the app,
// rebuilt from their known fields, and only well-formed page replies come back. The
// sheet's requests, whose replies hold the person's values, are never relayed.
export function relayToNative(
  message: unknown,
  sender: MessageSender,
  extensionId: string,
  sendNative: SendNative,
  markForReview?: MarkForReview,
): Promise<unknown> | undefined {
  const host = senderHost(sender, extensionId);
  if (host === undefined) return undefined;
  const request = parsePageRequest(message);
  if (request === undefined) return undefined;
  const bound = boundToSender(request, host);
  if (isCacheableBootstrap(bound)) {
    const cached = bootstrapCache.get(cacheKey(sender, host));
    if (cached !== undefined) return Promise.resolve(cached);
  }
  if (bound.type === "capture" || bound.type === "picked" || bound.type === "answers") {
    invalidateHostCache(host);
  }
  return sendNative(bound).then((reply) => {
    const response = parsePageResponse(reply) ?? badReply;
    if (isCacheableBootstrap(bound) && response.type === "pageBootstrapResult") {
      if (bootstrapCache.size >= MAX_CACHE) {
        const oldest = bootstrapCache.keys().next().value;
        if (oldest !== undefined) bootstrapCache.delete(oldest);
      }
      bootstrapCache.set(cacheKey(sender, host), response);
    }
    markIfWaiting(response, sender, markForReview);
    return response;
  });
}
