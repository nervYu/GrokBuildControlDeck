export function normalizeRotation(value) {
  const rotation = String(value || "").trim().replace(/[—–]/g, "-");
  if (
    rotation === "left" ||
    rotation === "right" ||
    rotation === "hold-left" ||
    rotation === "hold-right"
  ) {
    return rotation;
  }
  return "";
}

export function isLeftRotation(direction) {
  return direction === "left" || direction === "hold-left";
}

export function isHoldRotation(direction) {
  return direction === "hold-left" || direction === "hold-right";
}

export function rotationDelta(direction, heldMultiplier = 1) {
  const sign = isLeftRotation(direction) ? -1 : 1;
  const mult = isHoldRotation(direction) ? Math.max(1, Number(heldMultiplier) || 1) : 1;
  return sign * mult;
}

/**
 * Tracks dialdown -> (optional hold-rotate) -> dialup so a held rotation
 * never triggers the short-press action on down or release.
 */
export class DialPressTracker {
  constructor({ staleMs = 5000, clock = Date.now } = {}) {
    this.staleMs = staleMs;
    this.clock = clock;
    this.active = new Map();
  }

  down(context, meta = {}) {
    if (!context) return;
    this.active.set(context, {
      rotated: false,
      at: this.clock(),
      meta,
    });
  }

  markRotated(context) {
    if (!context) return;
    const entry = this.active.get(context);
    if (entry) entry.rotated = true;
  }

  up(context) {
    if (!context) return null;
    const entry = this.active.get(context);
    this.active.delete(context);
    if (!entry || entry.rotated) return null;
    if (this.clock() - entry.at > this.staleMs) return null;
    return entry.meta;
  }

  clear(context) {
    if (context) this.active.delete(context);
  }

  clearAll() {
    this.active.clear();
  }
}

/**
 * Serialized, coalescing dial execution queue modeled on Ulanzi Premiere Pro's
 * ActionQueue. Adjacent same-key, same-direction detents coalesce into one
 * batched step; stale entries are dropped so fast turns never ghost-scroll.
 */
export class DialQueue {
  constructor({
    delayMs = 55,
    maxAgeMs = 800,
    maxItems = 32,
    coalesceLimit = 12,
    clock = Date.now,
    schedule = setTimeout,
    cancel = clearTimeout,
  } = {}) {
    this.delayMs = delayMs;
    this.maxAgeMs = maxAgeMs;
    this.maxItems = maxItems;
    this.coalesceLimit = coalesceLimit;
    this.clock = clock;
    this.schedule = schedule;
    this.cancel = cancel;
    this.queue = [];
    this.running = false;
    this.timer = null;
    this.seq = 0;
  }

  enqueue({
    key,
    context = "",
    delta = 0,
    execute,
    onError = null,
    maxAgeMs = this.maxAgeMs,
    coalesceLimit = this.coalesceLimit,
    immediate = false,
  }) {
    if (typeof execute !== "function") return;
    const now = this.clock();
    const last = this.queue.length ? this.queue[this.queue.length - 1] : null;
    if (
      key &&
      last &&
      last.key === key &&
      delta !== 0 &&
      last.delta !== 0 &&
      Math.sign(last.delta) === Math.sign(delta) &&
      Math.abs(last.delta + delta) <= coalesceLimit
    ) {
      last.delta += delta;
      last.queuedAt = now;
      last.execute = execute;
      return;
    }

    if (this.queue.length >= this.maxItems) {
      this.queue.shift();
    }
    this.queue.push({
      id: ++this.seq,
      key: key || "",
      context,
      delta,
      execute,
      onError,
      queuedAt: now,
      maxAgeMs,
    });

    if (this.running) return;
    if (immediate || delta === 0) {
      if (this.timer) {
        this.cancel(this.timer);
        this.timer = null;
      }
      void this.drain();
      return;
    }
    if (!this.timer) {
      this.timer = this.schedule(() => {
        this.timer = null;
        void this.drain();
      }, this.delayMs);
    }
  }

  barrier() {
    if (!this.queue.length) return;
    this.queue[this.queue.length - 1].key += "|barrier";
  }

  cancelContext(context) {
    if (!context) return;
    this.queue = this.queue.filter((item) => item.context !== context);
  }

  clear() {
    if (this.timer) {
      this.cancel(this.timer);
      this.timer = null;
    }
    this.queue.length = 0;
  }

  async drain() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const item = this.queue.shift();
        if (this.clock() - item.queuedAt > item.maxAgeMs) continue;
        try {
          await item.execute(item.delta);
        } catch (error) {
          item.onError?.(error);
        }
      }
    } finally {
      this.running = false;
      if (this.queue.length && !this.timer) {
        this.timer = this.schedule(() => {
          this.timer = null;
          void this.drain();
        }, this.delayMs);
      }
    }
  }
}
