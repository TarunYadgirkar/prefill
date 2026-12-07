const GESTURE_WINDOW_MS = 1000;

export class GestureGate {
  private lastEventAt = 0;
  private unlockedTarget: EventTarget | null = null;
  private isTrustedFn: (ev: Event) => boolean;

  constructor(isTrustedFn: (ev: Event) => boolean = (ev) => ev.isTrusted) {
    this.isTrustedFn = isTrustedFn;
  }

  recordInteraction(ev: Event, target?: EventTarget | null): void {
    if (!this.isTrustedFn(ev)) return;
    this.lastEventAt = Date.now();
    this.unlockedTarget = target ?? ev.target ?? null;
  }

  unlockForElement(target: EventTarget): void {
    this.lastEventAt = Date.now();
    this.unlockedTarget = target;
  }

  canWriteTo(target?: EventTarget | null): boolean {
    if (Date.now() - this.lastEventAt > GESTURE_WINDOW_MS) return false;
    if (target === undefined || target === null) return true;
    return this.unlockedTarget !== null && this.unlockedTarget === target;
  }

  consume(): boolean {
    if (Date.now() - this.lastEventAt > GESTURE_WINDOW_MS) return false;
    this.lastEventAt = 0;
    this.unlockedTarget = null;
    return true;
  }
}
