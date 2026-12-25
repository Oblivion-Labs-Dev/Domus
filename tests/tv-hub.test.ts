import { describe, expect, it } from "vitest";
import { buildTvHubPayload } from "../src/lib/tv-hub";

describe("Domus TV Hub Payload", () => {
  const now = Date.parse("2026-11-26T20:00:00.000Z");

  it("exposes only FAMILY lists, room door states, upcoming meals, and filtered calendar", () => {
    const hub = buildTvHubPayload({
      household: {
        id: "hh_maple",
        name: "Maple Street",
        timezone: "America/Los_Angeles",
      },
      members: [
        {
          id: "m1",
          name: "Akshay",
          title: "Head of Household",
          role: "HEAD",
          color: "#4f7c5b",
          avatarInitials: "AB",
        },
        {
          id: "m2",
          name: "Bhagyashree",
          title: "Co-Head",
          role: "CO_HEAD",
          color: "#e05d38",
          avatarInitials: "BV",
        },
      ],
      rooms: [
        { ownerKey: "m1", isPublic: true },
        { ownerKey: "m2", isPublic: false },
      ],
      events: [
        {
          id: "e1",
          title: "Movie Night",
          category: "FAMILY",
          startTime: "2026-11-27T19:00:00",
          endTime: "2026-11-27T21:00:00",
          visibility: "FAMILY",
        },
        {
          id: "e2",
          title: "Private Note",
          category: "PERSONAL",
          startTime: "2026-11-27T11:00:00",
          endTime: "2026-11-27T12:00:00",
          visibility: "PRIVATE",
        },
      ],
      lists: [
        {
          id: "l1",
          title: "Groceries",
          dueDate: "2026-11-27",
          visibility: "FAMILY",
        },
        {
          id: "l2",
          title: "Private Wishlist",
          dueDate: "2026-11-27",
          visibility: "PRIVATE",
        },
      ],
      listItems: [
        {
          id: "i1",
          listId: "l1",
          title: "Oat Milk",
          dueDate: "",
          isCompleted: false,
        },
        {
          id: "i2",
          listId: "l1",
          title: "Apples",
          dueDate: "",
          isCompleted: true,
        },
        {
          id: "i3",
          listId: "l2",
          title: "Secret Gift",
          dueDate: "",
          isCompleted: false,
        },
      ],
      meals: [
        {
          id: "meal1",
          date: "2026-11-26",
          mealType: "DINNER",
          dish: "Paneer Bowls",
          notes: "",
        },
        {
          id: "meal2",
          date: "2026-11-20",
          mealType: "DINNER",
          dish: "Old Meal",
          notes: "",
        },
      ],
      now,
    });

    expect(hub.version).toBe(1);
    expect(hub.household.name).toBe("Maple Street");
    expect(hub.members).toEqual([
      expect.objectContaining({ id: "m1", name: "Akshay", roomOpen: true }),
      expect.objectContaining({ id: "m2", name: "Bhagyashree", roomOpen: false }),
    ]);
    expect(hub.lists).toHaveLength(1);
    expect(hub.lists[0].title).toBe("Groceries");
    expect(hub.lists[0].openCount).toBe(1);
    expect(hub.lists[0].items.map((i) => i.title)).toEqual(["Oat Milk", "Apples"]);
    expect(hub.meals).toEqual([
      { id: "meal1", date: "2026-11-26", mealType: "DINNER", dish: "Paneer Bowls" },
    ]);
    expect(hub.calendar.events.some((e) => e.title === "Movie Night")).toBe(true);
    expect(hub.calendar.events.some((e) => e.title === "Private Note")).toBe(false);
  });
});
