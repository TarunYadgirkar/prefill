// Chrome and Arc name the extension API `chrome`, and their onMessage listeners answer
// through `sendResponse` rather than a returned promise. esbuild injects this `browser`
// wherever the shared code uses the global one.

type SendResponse = (response: unknown) => void;
type ChromeListener = (message: unknown, sender: MessageSender, sendResponse: SendResponse) => boolean;

interface NativePort {
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

declare const chrome: {
  runtime: {
    id: string;
    lastError?: { message?: string };
    sendMessage(message: unknown): Promise<unknown>;
    connectNative(application: string): NativePort;
    onMessage: { addListener(listener: ChromeListener): void };
  };
  tabs: ExtensionTabs;
  action: ExtensionAction;
};

interface PendingNative {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

const nativePorts = new Map<string, { port: NativePort; queue: PendingNative[] }>();

function sendOverPersistentPort(application: string, message: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let entry = nativePorts.get(application);
    if (entry === undefined) {
      const port = chrome.runtime.connectNative(application);
      const queue: PendingNative[] = [];
      port.onMessage.addListener((reply) => {
        const next = queue.shift();
        next?.resolve(reply);
      });
      port.onDisconnect.addListener(() => {
        nativePorts.delete(application);
        const reason = new Error(chrome.runtime.lastError?.message ?? "native host disconnected");
        while (queue.length > 0) queue.shift()?.reject(reason);
      });
      entry = { port, queue };
      nativePorts.set(application, entry);
    }
    entry.queue.push({ resolve, reject });
    try {
      entry.port.postMessage(message);
    } catch (error) {
      const idx = entry.queue.findIndex((item) => item.resolve === resolve);
      if (idx >= 0) entry.queue.splice(idx, 1);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function answering(listener: MessageListener): ChromeListener {
  return (message, sender, sendResponse) => {
    const reply = listener(message, sender);
    if (reply === undefined) return false;
    reply.then(sendResponse, () => {
      sendResponse(undefined);
    });
    return true;
  };
}

export const browser = {
  runtime: {
    get id() {
      return chrome.runtime.id;
    },
    sendMessage: (message: unknown) => chrome.runtime.sendMessage(message),
    sendNativeMessage: (application: string, message: unknown) =>
      sendOverPersistentPort(application, message),
    onMessage: {
      addListener: (listener: MessageListener) => {
        chrome.runtime.onMessage.addListener(answering(listener));
      },
    },
  },
  get tabs() {
    return chrome.tabs;
  },
  get action() {
    return chrome.action;
  },
};
