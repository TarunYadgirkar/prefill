interface PageStatusReply {
  host: string;
  readyCount: number;
  needYouCount: number;
  filledCount: number;
  muted: boolean;
}

async function activeTabId(): Promise<number | undefined> {
  const api = (globalThis as { browser?: typeof chrome; chrome?: typeof chrome }).browser ?? globalThis.chrome;
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id;
}

async function sendToTab<T>(action: string): Promise<T | undefined> {
  const tabId = await activeTabId();
  if (tabId === undefined) return undefined;
  const api = (globalThis as { browser?: typeof chrome; chrome?: typeof chrome }).browser ?? globalThis.chrome;
  try {
    return (await api.tabs.sendMessage(tabId, { channel: "prefill_popup", action })) as T;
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

  const status = await sendToTab<PageStatusReply>("getPageStatus");
  if (!status) {
    if (titleEl) titleEl.textContent = "Open a page with a form";
    if (fillBtn) fillBtn.disabled = true;
    if (reviewBtn) reviewBtn.disabled = true;
    return;
  }

  if (hostEl) hostEl.textContent = status.host.replace(/^www\./u, "");
  const found = status.readyCount + status.needYouCount > 0;
  if (titleEl) {
    titleEl.textContent = status.filledCount > 0
      ? `Filled ${String(status.filledCount)} field${status.filledCount === 1 ? "" : "s"}`
      : found ? "Fill this application" : "Prefill can't fill anything here right now";
  }
  if (fillBtn && found && status.filledCount === 0) {
    fillBtn.textContent = `Fill ${String(status.readyCount)} field${status.readyCount === 1 ? "" : "s"}`;
  }
  if (muteToggle) muteToggle.checked = !status.muted;

  fillBtn?.addEventListener("click", async () => {
    await sendToTab("triggerFill");
    window.close();
  });

  reviewBtn?.addEventListener("click", async () => {
    await sendToTab("openReview");
    window.close();
  });

  muteToggle?.addEventListener("change", async () => {
    await sendToTab("toggleMute");
  });
}

void init();
