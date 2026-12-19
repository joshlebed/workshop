import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  daysBack,
  formatGameDateLabel,
  localDateKey,
  msUntilNextLocalMidnight,
  resolveRailDate,
  shiftDateKey,
} from "./gameDate";

describe("daysBack", () => {
  it("returns 0 for today", () => {
    expect(daysBack("2026-05-15", "2026-05-15")).toBe(0);
  });

  it("returns 1 for yesterday", () => {
    expect(daysBack("2026-05-14", "2026-05-15")).toBe(1);
  });

  it("counts across month boundaries", () => {
    expect(daysBack("2026-02-28", "2026-03-02")).toBe(2);
  });

  it("clamps future dates to 0", () => {
    expect(daysBack("2026-05-16", "2026-05-15")).toBe(0);
  });

  it("returns 0 for malformed input", () => {
    expect(daysBack("not-a-date", "2026-05-15")).toBe(0);
  });
});

describe("localDateKey", () => {
  it("formats a local date as YYYY-MM-DD", () => {
    // Construct in local time so test is timezone-stable.
    const d = new Date(2026, 0, 5); // Jan 5, 2026
    expect(localDateKey(d)).toBe("2026-01-05");
  });

  it("zero-pads month and day", () => {
    const d = new Date(2026, 8, 9); // Sep 9, 2026
    expect(localDateKey(d)).toBe("2026-09-09");
  });
});

describe("shiftDateKey", () => {
  it("returns yesterday for delta -1", () => {
    expect(shiftDateKey("2026-05-15", -1)).toBe("2026-05-14");
  });

  it("returns tomorrow for delta +1", () => {
    expect(shiftDateKey("2026-05-15", 1)).toBe("2026-05-16");
  });

  it("rolls across a month boundary", () => {
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("rolls across a year boundary", () => {
    expect(shiftDateKey("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("returns the input on a malformed date", () => {
    expect(shiftDateKey("nope", -1)).toBe("nope");
  });
});

describe("formatGameDateLabel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Tie "today" to a concrete date in tests' local time.
    vi.setSystemTime(new Date(2026, 4, 15, 12, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("labels today as Today", () => {
    expect(formatGameDateLabel("2026-05-15")).toBe("Today");
  });

  it("labels yesterday as Yesterday", () => {
    expect(formatGameDateLabel("2026-05-14")).toBe("Yesterday");
  });

  it("keeps the weekday and calendar date together across a year boundary", () => {
    const expected = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date("2026-12-17T12:00:00Z"));
    expect(formatGameDateLabel("2026-12-17", "2027-01-02", "short")).toBe(expected);
  });

  it("falls back to a locale month/day for older days in the same year", () => {
    const label = formatGameDateLabel("2026-05-01");
    // Locale formatting varies across environments; just confirm the
    // result is non-empty and doesn't equal the shortcut labels.
    expect(label).not.toBe("Today");
    expect(label).not.toBe("Yesterday");
    expect(label.length).toBeGreaterThan(0);
  });
});

describe("resolveRailDate", () => {
  const today = "2026-09-06";

  it("keeps a valid day inside the rail", () => {
    expect(resolveRailDate("2026-09-05", today, 7)).toBe("2026-09-05");
    expect(resolveRailDate("2026-08-31", today, 7)).toBe("2026-08-31");
    expect(resolveRailDate(today, today, 7)).toBe(today);
  });

  it("takes the first value of an array param", () => {
    expect(resolveRailDate(["2026-09-04", "2026-09-05"], today, 7)).toBe("2026-09-04");
  });

  it("falls back to today when missing or malformed", () => {
    expect(resolveRailDate(undefined, today, 7)).toBe(today);
    expect(resolveRailDate("", today, 7)).toBe(today);
    expect(resolveRailDate("yesterday", today, 7)).toBe(today);
    expect(resolveRailDate("2026-9-5", today, 7)).toBe(today);
    expect(resolveRailDate("2026-02-31", today, 7)).toBe(today);
  });

  it("falls back to today when outside the rail", () => {
    expect(resolveRailDate("2026-09-07", today, 7)).toBe(today);
    expect(resolveRailDate("2026-08-30", today, 7)).toBe(today);
  });
});

describe("msUntilNextLocalMidnight", () => {
  it("counts to the next local midnight", () => {
    const now = new Date(2026, 10, 9, 23, 59, 30);
    expect(msUntilNextLocalMidnight(now)).toBe(30_000);
  });

  it("is a full day at midnight itself", () => {
    const now = new Date(2026, 10, 9, 0, 0, 0);
    expect(msUntilNextLocalMidnight(now)).toBe(24 * 60 * 60 * 1000);
  });

  it("lands on the day localDateKey rolls over to", () => {
    const now = new Date(2026, 10, 9, 18, 0, 0);
    const next = new Date(now.getTime() + msUntilNextLocalMidnight(now));
    expect(localDateKey(next)).toBe("2026-11-10");
    expect(localDateKey(new Date(next.getTime() - 1))).toBe("2026-11-09");
  });
});
