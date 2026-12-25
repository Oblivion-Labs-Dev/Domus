import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureTables } from "@/db";
import {
  calendarEvents,
  householdLists,
  households,
  listItems,
} from "@/db/schema";
import {
  buildTvCalendarSnapshot,
  verifyTvFeedToken,
} from "@/lib/tv-calendar-feed";

const DEMO_HOUSEHOLD_ID = "hh_demo_house";

function readPairedTvToken(): string | undefined {
  try {
    const file = path.resolve(process.cwd(), "data/tv-feed.secret.json");
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof parsed?.token === "string" && parsed.token.trim().length >= 16
      ? parsed.token.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

export async function GET(request: Request) {
  const configuredToken =
    readPairedTvToken() ?? process.env.DOMUS_TV_FEED_TOKEN;
  const auth = verifyTvFeedToken(
    request.headers.get("authorization"),
    configuredToken
  );
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  await ensureTables();

  const pinnedId = process.env.DOMUS_TV_HOUSEHOLD_ID?.trim();
  let household:
    | { id: string; name: string; timezone: string }
    | undefined;

  if (pinnedId) {
    const rows = await db
      .select({
        id: households.id,
        name: households.name,
        timezone: households.timezone,
      })
      .from(households)
      .where(eq(households.id, pinnedId))
      .limit(1);
    household = rows[0];
  } else {
    const all = await db
      .select({
        id: households.id,
        name: households.name,
        timezone: households.timezone,
      })
      .from(households);
    household =
      all.find((h) => h.id !== DEMO_HOUSEHOLD_ID) ?? all[0];
  }

  if (!household) {
    return NextResponse.json(
      { error: "No household found" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const [events, lists, items] = await Promise.all([
    db
      .select({
        id: calendarEvents.id,
        title: calendarEvents.title,
        category: calendarEvents.category,
        startTime: calendarEvents.startTime,
        endTime: calendarEvents.endTime,
        visibility: calendarEvents.visibility,
      })
      .from(calendarEvents)
      .where(eq(calendarEvents.householdId, household.id)),
    db
      .select({
        id: householdLists.id,
        title: householdLists.title,
        dueDate: householdLists.dueDate,
        visibility: householdLists.visibility,
      })
      .from(householdLists)
      .where(eq(householdLists.householdId, household.id)),
    db
      .select({
        id: listItems.id,
        listId: listItems.listId,
        title: listItems.title,
        dueDate: listItems.dueDate,
        isCompleted: listItems.isCompleted,
      })
      .from(listItems)
      .where(eq(listItems.householdId, household.id)),
  ]);

  const snapshot = buildTvCalendarSnapshot({
    householdName: household.name,
    timezone: household.timezone,
    events,
    lists,
    listItems: items,
  });

  return NextResponse.json(snapshot, {
    headers: { "Cache-Control": "no-store" },
  });
}
