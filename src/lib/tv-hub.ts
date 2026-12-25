import {
  buildTvCalendarSnapshot,
  type TvCalendarSnapshot,
  type TvFeedEventRow,
  type TvFeedListItemRow,
  type TvFeedListRow,
} from "./tv-calendar-feed";

export interface TvHubMemberRow {
  id: string;
  name: string;
  title: string;
  role: string;
  color: string;
  avatarInitials: string;
}

export interface TvHubRoomRow {
  ownerKey: string;
  isPublic: boolean;
}

export interface TvHubMealRow {
  id: string;
  date: string;
  mealType: string;
  dish: string;
  notes: string | null;
}

export interface TvHubMember {
  id: string;
  name: string;
  title: string;
  role: string;
  color: string;
  avatarInitials: string;
  roomOpen: boolean;
}

export interface TvHubListItem {
  id: string;
  title: string;
  quantity: string;
  dueDate: string;
  isCompleted: boolean;
}

export interface TvHubList {
  id: string;
  title: string;
  dueDate: string;
  openCount: number;
  totalCount: number;
  items: TvHubListItem[];
}

export interface TvHubMeal {
  id: string;
  date: string;
  mealType: string;
  dish: string;
}

export interface TvHubPayload {
  version: 1;
  syncedAt: string;
  household: {
    id: string;
    name: string;
    timezone: string;
  };
  members: TvHubMember[];
  lists: TvHubList[];
  meals: TvHubMeal[];
  calendar: TvCalendarSnapshot;
}

const DAY_MS = 86_400_000;

export function buildTvHubPayload(params: {
  household: { id: string; name: string; timezone?: string };
  members: TvHubMemberRow[];
  rooms: TvHubRoomRow[];
  events: TvFeedEventRow[];
  lists: TvFeedListRow[];
  listItems: TvFeedListItemRow[];
  meals: TvHubMealRow[];
  now?: number;
}): TvHubPayload {
  const now = params.now ?? Date.now();
  const timezone = params.household.timezone?.trim() || "America/Los_Angeles";
  const calendar = buildTvCalendarSnapshot({
    householdName: params.household.name,
    timezone,
    events: params.events,
    lists: params.lists,
    listItems: params.listItems,
    now,
  });

  const roomOpenByMember = new Map(
    params.rooms.map((r) => [r.ownerKey, Boolean(r.isPublic)])
  );

  const members: TvHubMember[] = params.members.slice(0, 20).map((m) => ({
    id: m.id,
    name: m.name.trim().slice(0, 60),
    title: m.title.trim().slice(0, 60),
    role: m.role,
    color: /^#[0-9a-fA-F]{3,8}$/.test(m.color) ? m.color : "#4f7c5b",
    avatarInitials: m.avatarInitials.trim().slice(0, 3) || "?",
    roomOpen: roomOpenByMember.get(m.id) === true,
  }));

  const familyLists = params.lists.filter((l) => l.visibility === "FAMILY");
  const itemsByList = new Map<string, TvFeedListItemRow[]>();
  for (const item of params.listItems) {
    const arr = itemsByList.get(item.listId) ?? [];
    arr.push(item);
    itemsByList.set(item.listId, arr);
  }

  const lists: TvHubList[] = familyLists.slice(0, 24).map((l) => {
    const rawItems = itemsByList.get(l.id) ?? [];
    // Open items first, then completed items, bounded for TV rendering
    const ordered = [...rawItems].sort(
      (a, b) => Number(a.isCompleted) - Number(b.isCompleted)
    );
    const items: TvHubListItem[] = ordered.slice(0, 30).map((it) => ({
      id: it.id,
      title: it.title.trim().slice(0, 120),
      quantity: "",
      dueDate: it.dueDate ?? "",
      isCompleted: Boolean(it.isCompleted),
    }));
    const openCount = rawItems.filter((it) => !it.isCompleted).length;
    return {
      id: l.id,
      title: l.title.trim().slice(0, 80),
      dueDate: l.dueDate ?? "",
      openCount,
      totalCount: rawItems.length,
      items,
    };
  });

  const todayKey = new Date(now).toISOString().slice(0, 10);
  const weekAheadKey = new Date(now + 7 * DAY_MS).toISOString().slice(0, 10);
  const meals: TvHubMeal[] = params.meals
    .filter((m) => m.date >= todayKey && m.date <= weekAheadKey)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 12)
    .map((m) => ({
      id: m.id,
      date: m.date,
      mealType: m.mealType,
      dish: m.dish.trim().slice(0, 120),
    }));

  return {
    version: 1,
    syncedAt: new Date(now).toISOString(),
    household: {
      id: params.household.id,
      name: params.household.name.trim().slice(0, 80) || "Domus",
      timezone,
    },
    members,
    lists,
    meals,
    calendar,
  };
}
