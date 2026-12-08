export interface Clock {
  now(): Date;
  nowMs(): number;
}

export const systemClock: Clock = {
  now: () => new Date(),
  nowMs: () => Date.now(),
};

export interface FakeClock extends Clock {
  advanceBy(ms: number): void;
  setTime(ms: number): void;
}

export function createFakeClock(
  initialMs = Date.UTC(2026, 0, 1, 0, 0, 0),
): FakeClock {
  let currentMs = initialMs;
  return {
    now: () => new Date(currentMs),
    nowMs: () => currentMs,
    advanceBy(ms: number) {
      if (ms < 0) {
        throw new Error("Cannot advance clock backwards");
      }
      currentMs += ms;
    },
    setTime(ms: number) {
      currentMs = ms;
    },
  };
}
