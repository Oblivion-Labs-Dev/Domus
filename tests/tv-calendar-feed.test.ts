import { describe, expect, it } from "vitest";
import {
  buildTvCalendarSnapshot,
  verifyTvFeedToken,
} from "../src/lib/tv-calendar-feed";

describe("Domus TV Calendar Feed", () => {
  const now = Date.parse("2026-11-26T20:00:00.000Z");

  it("enforces fail-closed bearer token authentication", () => {
    expect(verifyTvFeedToken("Bearer abc", undefined)).toEqual({
      ok: false,
      status: 503,
      error: "TV calendar feed not configured",
    });
    expect(verifyTvFeedToken("Bearer short", "short")).toEqual({
      ok: false,
      status: 503,
      error: "TV calendar feed not configured",
    });
    const secret = "0123456789abcdef0123456789abcdef";
    expect(verifyTvFeedToken(null, secret)).toEqual({
      ok: false,
      status: 401,
      error: "Unauthorized",
    });
    expect(verifyTvFeedToken("Bearer wrong-token-value-1234567890", secret)).toEqual({
      ok: false,
      status: 401,
      error: "Unauthorized",
    });
    expect(verifyTvFeedToken(`Bearer ${secret}`, secret)).toEqual({ ok: true });
  });

  it("never exposes PRIVATE or ADULTS_ONLY events or non-FAMILY lists", () => {
    const snap = buildTvCalendarSnapshot({
      householdName: "Maple Street",
      timezone: "America/Los_Angeles",
      now,
      events: [
        {
          id: "e1",
          title: "Family Dinner",
          category: "FAMILY",
          startTime: "2026-11-27T18:00:00",
          endTime: "2026-11-27T19:30:00",
          visibility: "FAMILY",
        },
        {
          id: "e2",
          title: "Private Doctor Visit",
          category: "PERSONAL",
          startTime: "2026-11-27T10:00:00",
          endTime: "2026-11-27T11:00:00",
          visibility: "PRIVATE",
        },
        {
          id: "e3",
          title: "Adults Budget Review",
          category: "FAMILY",
          startTime: "2026-11-27T20:00:00",
          endTime: "2026-11-27T21:00:00",
          visibility: "ADULTS_ONLY",
        },
      ],
      lists: [
        {
          id: "l1",
          title: "Groceries Run",
          dueDate: "2026-11-28",
          visibility: "FAMILY",
        },
        {
          id: "l2",
          title: "Secret Gift List",
          dueDate: "2026-11-28",
          visibility: "PRIVATE",
        },
      ],
      listItems: [
        {
          id: "i1",
          listId: "l1",
          title: "Buy Milk",
          dueDate: "2026-11-29",
          isCompleted: false,
        },
        {
          id: "i2",
          listId: "l1",
          title: "Done Chore",
          dueDate: "2026-11-29",
          isCompleted: true,
        },
        {
          id: "i3",
          listId: "l2",
          title: "Secret Ring",
          dueDate: "2026-11-29",
          isCompleted: false,
        },
      ],
    });

    const titles = snap.events.map((e) => e.title);
    expect(titles).toContain("Family Dinner");
    expect(titles).toContain("Groceries Run");
    expect(titles).toContain("Buy Milk");
    expect(titles).not.toContain("Private Doctor Visit");
    expect(titles).not.toContain("Adults Budget Review");
    expect(titles).not.toContain("Secret Gift List");
    expect(titles).not.toContain("Done Chore");
    expect(titles).not.toContain("Secret Ring");

    const dinner = snap.events.find((e) => e.title === "Family Dinner")!;
    // Nov 27 is PST (UTC-8): 18:00 local = Nov 28 02:00 UTC
    expect(dinner.start).toBe("2026-11-28T02:00:00.000Z");
    expect(dinner.end).toBe("2026-11-28T03:30:00.000Z");
    expect(dinner.allDay).toBe(false);

    const milk = snap.events.find((e) => e.title === "Buy Milk")!;
    expect(milk).toEqual({
      title: "Buy Milk",
      start: "2026-11-29",
      end: "2026-11-30",
      allDay: true,
    });
  });

  it("handles recurring birthdays, holidays, and dedupes list items matching timed events", () => {
    const snap = buildTvCalendarSnapshot({
      householdName: "Maple Street",
      timezone: "America/Los_Angeles",
      now,
      events: [
        {
          id: "b1",
          title: "Mom Birthday",
          category: "BIRTHDAY",
          startTime: "1990-12-05T00:00:00",
          endTime: "1990-12-05T23:59:00",
          visibility: "FAMILY",
        },
        {
          id: "e1",
          title: "Dentist",
          category: "FAMILY",
          startTime: "2026-12-02T09:00:00",
          endTime: "2026-12-02T10:00:00",
          visibility: "FAMILY",
        },
      ],
      lists: [
        {
          id: "l1",
          title: "Errands",
          dueDate: "",
          visibility: "FAMILY",
        },
      ],
      listItems: [
        {
          id: "i1",
          listId: "l1",
          title: "Dentist",
          dueDate: "2026-12-02",
          isCompleted: false,
        },
      ],
    });

    expect(snap.version).toBe(1);
    expect(snap.source).toBe("Domus · Maple Street");
    expect(snap.events.find((e) => e.title === "Mom Birthday")).toEqual({
      title: "Mom Birthday",
      start: "2026-12-05",
      end: "2026-12-06",
      allDay: true,
    });
    expect(snap.events.filter((e) => e.title === "Dentist")).toHaveLength(1);
    expect(snap.events.some((e) => e.title === "Christmas Day")).toBe(true);
  });
});
