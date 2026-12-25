import crypto from "node:crypto";
import { getPublicHolidaysForYear } from "./holidays";

export interface TvCalendarEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
}

export interface TvCalendarSnapshot {
  version: 1;
  source: string;
  syncedAt: string;
  from: string;
  until: string;
  events: TvCalendarEvent[];
}

export interface TvFeedEventRow {
  id: string;
  title: string;
  category: string;
  startTime: string;
  endTime: string;
  visibility: string;
}

export interface TvFeedListRow {
  id: string;
  title: string;
  dueDate: string | null;
  visibility: string;
}

export interface TvFeedListItemRow {
  id: string;
  listId: string;
  title: string;
  dueDate: string | null;
  isCompleted: boolean;
}

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_DT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export function verifyTvFeedToken(
  authHeader: string | null,
  configuredToken: string | undefined
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const expected = configuredToken?.trim() ?? "";
  if (expected.length < 16) {
    return {
      ok: false,
      status: 503,
      error: "TV calendar feed not configured",
    };
  }
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  const provided = authHeader.slice("Bearer ".length).trim();
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  return { ok: true };
}

function safeTimezone(zone: string | undefined): string {
  const candidate = zone?.trim() || "America/Los_Angeles";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "America/Los_Angeles";
  }
}

function zoneOffsetMs(utcMs: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second")
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

function localWallToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  zone: string
): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  if (zone === "UTC") return wall;
  let utc = wall - zoneOffsetMs(wall, zone);
  utc = wall - zoneOffsetMs(utc, zone);
  return utc;
}

function dateKeyInZone(ms: number, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function nextDayKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + DAY_MS).toISOString().slice(0, 10);
}

function parseTimestamp(
  value: string,
  zone: string
): { ms: number; dateKey: string; hour: number } | null {
  const local = LOCAL_DT_RE.exec(value);
  if (local) {
    const [, y, m, d, hh, mm, ss] = local;
    const ms = localWallToUtcMs(+y, +m, +d, +hh, +mm, +(ss ?? 0), zone);
    return {
      ms,
      dateKey: `${y}-${m}-${d}`,
      hour: +hh + +mm / 60,
    };
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(parsed));
  const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return {
    ms: parsed,
    dateKey: dateKeyInZone(parsed, zone),
    hour: hh + mm / 60,
  };
}

function cleanTitle(raw: string): string {
  const trimmed = raw.trim().slice(0, 180);
  return trimmed || "(No title)";
}

export function buildTvCalendarSnapshot(params: {
  householdName: string;
  timezone?: string;
  events: TvFeedEventRow[];
  lists: TvFeedListRow[];
  listItems: TvFeedListItemRow[];
  now?: number;
}): TvCalendarSnapshot {
  const now = params.now ?? Date.now();
  const zone = safeTimezone(params.timezone);
  const today = new Date(now);
  const fromMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1);
  const untilMs = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate() + 120
  );
  const from = new Date(fromMs).toISOString().slice(0, 10);
  const until = new Date(untilMs).toISOString().slice(0, 10);

  const startYear = Number(from.slice(0, 4));
  const endYear = Number(until.slice(0, 4));
  const years: number[] = [];
  for (let y = startYear; y <= endYear; y++) years.push(y);

  const out: TvCalendarEvent[] = [];
  const timedDayTitles = new Set<string>();
  const seenKeys = new Set<string>();

  const pushUnique = (entry: TvCalendarEvent) => {
    const key = `${entry.allDay ? "A" : "T"}|${entry.start}|${entry.end}|${entry.title.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    out.push(entry);
  };

  // 1. Public holidays inside the rolling window
  for (const year of years) {
    for (const h of getPublicHolidaysForYear(year)) {
      if (h.date < from || h.date >= until) continue;
      pushUnique({
        title: cleanTitle(h.title),
        start: h.date,
        end: nextDayKey(h.date),
        allDay: true,
      });
    }
  }

  // 2. Shared FAMILY calendar events (never PRIVATE or ADULTS_ONLY)
  for (const ev of params.events) {
    if (ev.visibility !== "FAMILY") continue;
    const start = parseTimestamp(ev.startTime, zone);
    const end = parseTimestamp(ev.endTime, zone);
    if (!start || !end) continue;

    const title = cleanTitle(ev.title);
    const isBirthday = ev.category === "BIRTHDAY";
    const isHoliday = ev.category === "HOLIDAY";
    const isAllDay =
      isBirthday ||
      isHoliday ||
      (start.hour === 0 && end.hour >= 23.5) ||
      (start.hour === 9 && end.hour === 10 && ev.startTime.endsWith("Z"));

    if (isBirthday) {
      const mmdd = start.dateKey.slice(5, 10);
      for (const year of years) {
        const day = `${year}-${mmdd}`;
        if (day < from || day >= until) continue;
        pushUnique({
          title,
          start: day,
          end: nextDayKey(day),
          allDay: true,
        });
      }
      continue;
    }

    if (isAllDay) {
      const endDay =
        end.dateKey > start.dateKey ? nextDayKey(end.dateKey) : nextDayKey(start.dateKey);
      if (endDay <= from || start.dateKey >= until) continue;
      pushUnique({
        title,
        start: start.dateKey,
        end: endDay,
        allDay: true,
      });
      continue;
    }

    const endMs = end.ms > start.ms ? end.ms : start.ms + 60_000;
    if (endMs <= fromMs || start.ms >= untilMs) continue;
    timedDayTitles.add(`${start.dateKey}|${title.toLowerCase()}`);
    pushUnique({
      title,
      start: new Date(start.ms).toISOString(),
      end: new Date(endMs).toISOString(),
      allDay: false,
    });
  }

  // 3. Dated shared FAMILY lists and uncompleted dated list items
  const familyLists = params.lists.filter((l) => l.visibility === "FAMILY");
  const familyListMap = new Map(familyLists.map((l) => [l.id, l]));

  for (const list of familyLists) {
    if (!list.dueDate || !DATE_RE.test(list.dueDate)) continue;
    const isBirthday = /birthday|bday/i.test(list.title);
    const title = cleanTitle(list.title);
    const dates = isBirthday
      ? years.map((y) => `${y}-${list.dueDate!.slice(5, 10)}`)
      : [list.dueDate];
    for (const day of dates) {
      if (day < from || day >= until) continue;
      pushUnique({
        title,
        start: day,
        end: nextDayKey(day),
        allDay: true,
      });
    }
  }

  for (const item of params.listItems) {
    if (item.isCompleted || !item.dueDate || !DATE_RE.test(item.dueDate)) {
      continue;
    }
    const parentList = familyListMap.get(item.listId);
    if (!parentList) continue;
    const title = cleanTitle(item.title);
    const isBirthday =
      /birthday|bday/i.test(item.title) ||
      /birthday|bday/i.test(parentList.title);
    const dates = isBirthday
      ? years.map((y) => `${y}-${item.dueDate!.slice(5, 10)}`)
      : [item.dueDate];
    for (const day of dates) {
      if (day < from || day >= until) continue;
      if (timedDayTitles.has(`${day}|${title.toLowerCase()}`)) continue;
      pushUnique({
        title,
        start: day,
        end: nextDayKey(day),
        allDay: true,
      });
    }
  }

  out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  return {
    version: 1,
    source: `Domus · ${params.householdName.trim() || "Family"}`.slice(0, 80),
    syncedAt: new Date(now).toISOString(),
    from,
    until,
    events: out.slice(0, 1000),
  };
}
