const api = (globalThis as { browser?: typeof chrome; chrome?: typeof chrome }).browser ?? globalThis.chrome;

interface PageStatusReply {
  frame?: string;
  isTop?: boolean;
  host: string;
  readyCount: number;
  needYouCount: number;
  filledCount: number;
  muted: boolean;
}

async function activeTabId(): Promise<number | undefined> {
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id;
}

interface PopupMessage {
  action: string;
  frame?: string;
  muted?: boolean;
}

async function sendToTab<T>(message: PopupMessage): Promise<T | undefined> {
  const tabId = await activeTabId();
  if (tabId === undefined) return undefined;
  try {
    return (await api.tabs.sendMessage(tabId, { channel: "prefill_popup", ...message })) as T;
  } catch {
    return undefined;
  }
}

async function init(): Promise<void> {
  const hostEl = document.getElementById("site-host");
  const titleEl = document.getElementById("status-title");
  const fillBtn = document.getElementById("fill-btn") as HTMLButtonElement | null;
  const reviewBtn = document.getElementById("review-btn") as HTMLButtonElement | null;
  const muteToggle = document.getElementById("mute-toggle") as HTMLInputElement | null;

  let shown: PageStatusReply | undefined;
  // Every frame of the page answers. Show, and later fill, only the one with the most fields ready.
  const consider = (status: PageStatusReply | undefined): void => {
    if (!status?.host) return;
    const rank = (s: PageStatusReply): number[] => [s.readyCount, s.needYouCount, s.isTop ? 1 : 0];
    const [mine, best] = [rank(status), shown ? rank(shown) : []];
    const diff = mine.map((n, i) => n - (best[i] ?? -1)).find((d) => d !== 0) ?? 0;
    if (diff <= 0) return;
    shown = status;
    if (hostEl) hostEl.textContent = status.host.replace(/^www\./u, "");
    const found = status.readyCount + status.needYouCount > 0;
    if (titleEl) {
      titleEl.textContent = status.filledCount > 0
        ? `Filled ${String(status.filledCount)} field${status.filledCount === 1 ? "" : "s"}`
        : found ? "Fill this application" : "Prefill can't fill anything here right now";
    }
    if (fillBtn) {
      fillBtn.textContent = found && status.filledCount === 0 ? `Fill ${String(status.readyCount)} field${status.readyCount === 1 ? "" : "s"}` : "Fill form";
    }
    if (muteToggle) muteToggle.checked = !status.muted;
  };
  const tabId = await activeTabId();
  api.runtime?.onMessage?.addListener((msg: { channel?: string; status?: PageStatusReply }, sender) => {
    if (msg?.channel === "prefill_status" && sender.tab?.id === tabId) consider(msg.status);
  });

  consider(await sendToTab<PageStatusReply>({ action: "getPageStatus" }));
  if (!shown) {
    if (titleEl) titleEl.textContent = "Open a page with a form";
    if (fillBtn) fillBtn.disabled = true;
    if (reviewBtn) reviewBtn.disabled = true;
    return;
  }

  fillBtn?.addEventListener("click", async () => {
    await sendToTab({ action: "triggerFill", frame: shown?.frame });
    window.close();
  });

  reviewBtn?.addEventListener("click", async () => {
    await sendToTab({ action: "openReview", frame: shown?.frame });
    window.close();
  });

  muteToggle?.addEventListener("change", async () => {
    await sendToTab({ action: "setMuted", frame: shown?.frame, muted: !muteToggle.checked });
  });
}

void init();
