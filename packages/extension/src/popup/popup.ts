interface PageStatusReply {
  host: string;
  readyCount: number;
  needYouCount: number;
  filledCount: number;
  muted: boolean;
  vaultCount: number;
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
  const badgeEl = document.getElementById("vault-badge");
  const fillBtn = document.getElementById("fill-btn") as HTMLButtonElement | null;
  const reviewBtn = document.getElementById("review-btn") as HTMLButtonElement | null;
  const muteToggle = document.getElementById("mute-toggle") as HTMLInputElement | null;

  const status = await sendToTab<PageStatusReply>("getPageStatus");
  if (!status) {
    if (titleEl) titleEl.textContent = "Open a form tab";
    if (fillBtn) fillBtn.disabled = true;
    if (reviewBtn) reviewBtn.disabled = true;
    return;
  }

  if (hostEl) hostEl.textContent = status.host.toUpperCase();
  if (badgeEl) badgeEl.textContent = `${String(status.vaultCount)} saved`;
  if (titleEl) {
    titleEl.textContent = status.filledCount > 0
      ? `Filled ${String(status.filledCount)} fields`
      : `${String(status.readyCount)} ready · ${String(status.needYouCount)} need you`;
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
