import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExtensionRequest } from "./messages";
import { startPage, type PageEnvironment } from "./page";

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(10, 10, 200, 30),
  );
});

afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function load(html: string, overrides: Partial<PageEnvironment> = {}) {
  document.body.innerHTML = html;
  const send = vi
    .fn<(request: ExtensionRequest) => Promise<unknown>>()
    .mockResolvedValue({ type: "pong" });
  stop = startPage({
    doc: document,
    win: window,
    protocol: "https:",
    hostname: "shop.example.net",
    isSecureContext: true,
    isTopFrame: true,
    send,
    ...overrides,
  });
  await vi.advanceTimersByTimeAsync(5_000);
  return send;
}

function typeAndSubmit(): void {
  const input = document.querySelector("input");
  if (input === null) throw new Error("no input");
  input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
  input.value = "new.person@example.org";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  document
    .querySelector("form")
    ?.dispatchEvent(new Event("submit", { bubbles: true }));
}

const types = (send: Awaited<ReturnType<typeof load>>): string[] =>
  send.mock.calls.map(([request]) => request.type);

it("never asks the app to reorder the card for a page", async () => {
  const send = await load('<input type="email" autocomplete="email">');
  expect(types(send)).toEqual(["contactSuggestions"]);
});

// Safari's bar offers the card's name, so a second list there would only repeat it.
it.each([
  ["safari", [{ kind: "email" }]],
  ["chromium", [{ kind: "name" }, { kind: "email" }]],
] as const)("in %s asks for %j", async (browser, fields) => {
  const send = await load('<input autocomplete="name"><input type="email" autocomplete="email">', { browser });
  expect(send).toHaveBeenCalledWith({ type: "contactSuggestions", host: "shop.example.net", fields });
});

it("stays silent on a page without contact fields", async () => {
  const send = await load('<input type="search" name="q">');
  expect(send).not.toHaveBeenCalled();
});

it.each(["file:", "about:", "data:", "blob:"])(
  "does nothing on a %s page",
  async (protocol) => {
    const send = await load('<input type="email" autocomplete="email">', {
      protocol,
    });
    expect(send).not.toHaveBeenCalled();
  },
);

it.each([
  ["plain http", { protocol: "http:", isSecureContext: false }],
  [
    "http on another host that claims to be secure",
    { protocol: "http:", hostname: "shop.example.net" },
  ],
  ["a frame", { isTopFrame: false }],
  ["a frame from another site", { isTopFrame: false, hostname: "ads.example.com" }],
  ["a job form frame inside a plain http page", { isTopFrame: false, hostname: "jobs.lever.co", isSecureContext: false }],
  ["a job form frame over plain http", { isTopFrame: false, protocol: "http:", hostname: "jobs.lever.co" }],
  ["a frame on a look-alike host", { isTopFrame: false, hostname: "jobs.lever.co.example.com" }],
  ["a form builder frame over plain http", { isTopFrame: false, protocol: "http:", hostname: "embed.fillout.com" }],
  ["a subdomain of a form builder", { isTopFrame: false, hostname: "evil.embed.fillout.com" }],
])("does nothing on %s", async (_, overrides: Partial<PageEnvironment>) => {
  const send = await load(
    '<form><input type="email" autocomplete="email"></form>',
    overrides,
  );
  expect(send).not.toHaveBeenCalled();
});

it.each(["boards.greenhouse.io", "jobs.ashbyhq.com", "acme.wd5.myworkdayjobs.com", "us-careers-rivian.icims.com", "embed.fillout.com"])(
  "runs in a job application frame from %s, under its own host",
  async (hostname) => {
    const send = await load('<input type="email" autocomplete="email">', { isTopFrame: false, hostname });
    expect(send).toHaveBeenCalledWith({ type: "contactSuggestions", host: hostname, fields: [{ kind: "email" }] });
  },
);

it("runs on http only on this device itself", async () => {
  const send = await load('<input type="email" autocomplete="email">', {
    protocol: "http:",
    hostname: "localhost",
  });
  expect(types(send)).toEqual(["contactSuggestions"]);
});

it("asks Safari's app for every value, for the field's own list", async () => {
  const send = await load('<input type="email" autocomplete="email">');
  expect(send).toHaveBeenCalledWith({
    type: "contactSuggestions",
    host: "shop.example.net",
    fields: [{ kind: "email" }],
  });
});

it("ignores events the page dispatches itself", async () => {
  const send = await load(
    '<form><input type="email" autocomplete="email"></form>',
  );
  send.mockClear();
  typeAndSubmit();
  expect(send).not.toHaveBeenCalled();
});

it("sends what the person typed as a capture when the form is submitted", async () => {
  // happy-dom leaves isTrusted undefined; a browser sets it on events the person makes.
  Object.defineProperty(Event.prototype, "isTrusted", {
    get: () => true,
    configurable: true,
  });
  Object.defineProperty(navigator, "userActivation", {
    value: { isActive: true },
    configurable: true,
  });
  try {
    const send = await load(
      '<form><input type="email" autocomplete="email"></form>',
    );
    typeAndSubmit();
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "capture",
        host: "shop.example.net",
        trigger: "submit",
      }),
    );
  } finally {
    Reflect.deleteProperty(Event.prototype, "isTrusted");
    Reflect.deleteProperty(navigator, "userActivation");
  }
});

it("removes everything it installed when stopped", async () => {
  const send = await load('<div id="app"></div>');
  stop?.();
  stop = undefined;
  document
    .querySelector("#app")
    ?.insertAdjacentHTML(
      "beforeend",
      '<input type="email" autocomplete="email">',
    );
  await vi.advanceTimersByTimeAsync(5_000);
  expect(send).not.toHaveBeenCalled();
});

it("coalesces initial contact, link, and custom suggestions into one pageBootstrap call", async () => {
  const send = vi.fn().mockResolvedValue({
    type: "pageBootstrapResult",
    contact: { emails: [], phones: [], addresses: [] },
    links: { links: [] },
    custom: { fields: [{ values: [] }] },
  });
  document.body.innerHTML =
    '<form><input type="email" autocomplete="email"><input type="url" name="github"><input type="text" name="school"></form>';
  stop = startPage({
    doc: document,
    win: window,
    protocol: "https:",
    hostname: "jobs.example.com",
    isSecureContext: true,
    isTopFrame: true,
    send,
  });
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  const call = send.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
  expect(call?.type).toBe("pageBootstrap");
  expect(call?.host).toBe("jobs.example.com");
  expect(call?.contactFields).toEqual([{ kind: "email" }]);
  expect(call?.linkTypes).toEqual(["github"]);
  expect(call?.customFields).toEqual([{ text: "school" }]);
});
