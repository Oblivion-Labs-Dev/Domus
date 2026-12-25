import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, ensureTables } from "@/db";
import {
  calendarEvents,
  fridgeMeals,
  householdLists,
  households,
  listItems,
  members,
  roomConfigs,
} from "@/db/schema";
import { verifyTvFeedToken } from "@/lib/tv-calendar-feed";
import { buildTvHubPayload } from "@/lib/tv-hub";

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

async function resolveTargetHousehold(): Promise<
  { id: string; name: string; timezone: string } | undefined
> {
  await ensureTables();
  const pinnedId = process.env.DOMUS_TV_HOUSEHOLD_ID?.trim();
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
    return rows[0];
  }
  const all = await db
    .select({
      id: households.id,
      name: households.name,
      timezone: households.timezone,
    })
    .from(households);
  return all.find((h) => h.id !== DEMO_HOUSEHOLD_ID) ?? all[0];
}

export async function GET(request: Request) {
  const auth = verifyTvFeedToken(
    request.headers.get("authorization"),
    readPairedTvToken() ?? process.env.DOMUS_TV_FEED_TOKEN
  );
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  const household = await resolveTargetHousehold();
  if (!household) {
    return NextResponse.json(
      { error: "No household found" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const [roster, rooms, events, lists, items, meals] = await Promise.all([
    db
      .select({
        id: members.id,
        name: members.name,
        title: members.title,
        role: members.role,
        color: members.color,
        avatarInitials: members.avatarInitials,
      })
      .from(members)
      .where(eq(members.householdId, household.id)),
    db
      .select({
        ownerKey: roomConfigs.ownerKey,
        isPublic: roomConfigs.isPublic,
      })
      .from(roomConfigs)
      .where(eq(roomConfigs.householdId, household.id)),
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
    db
      .select({
        id: fridgeMeals.id,
        date: fridgeMeals.date,
        mealType: fridgeMeals.mealType,
        dish: fridgeMeals.dish,
        notes: fridgeMeals.notes,
      })
      .from(fridgeMeals)
      .where(eq(fridgeMeals.householdId, household.id)),
  ]);

  const payload = buildTvHubPayload({
    household,
    members: roster,
    rooms,
    events,
    lists,
    listItems: items,
    meals,
  });

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const auth = verifyTvFeedToken(
    request.headers.get("authorization"),
    readPairedTvToken() ?? process.env.DOMUS_TV_FEED_TOKEN
  );
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  const household = await resolveTargetHousehold();
  if (!household) {
    return NextResponse.json(
      { error: "No household found" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const body = await request.json().catch(() => null);
  if (
    !body ||
    body.action !== "toggle_list_item" ||
    typeof body.itemId !== "string" ||
    !/^[a-zA-Z0-9_-]{2,64}$/.test(body.itemId)
  ) {
    return NextResponse.json(
      { error: "Invalid TV hub action" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const itemRows = await db
    .select({
      id: listItems.id,
      listId: listItems.listId,
      isCompleted: listItems.isCompleted,
    })
    .from(listItems)
    .where(
      and(
        eq(listItems.id, body.itemId),
        eq(listItems.householdId, household.id)
      )
    )
    .limit(1);

  const item = itemRows[0];
  if (!item) {
    return NextResponse.json(
      { error: "Item not found" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Strictly enforce FAMILY-visible list scope for TV toggle actions
  const parentRows = await db
    .select({ visibility: householdLists.visibility })
    .from(householdLists)
    .where(
      and(
        eq(householdLists.id, item.listId),
        eq(householdLists.householdId, household.id)
      )
    )
    .limit(1);

  if (parentRows[0]?.visibility !== "FAMILY") {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const nextCompleted = !item.isCompleted;
  await db
    .update(listItems)
    .set({
      isCompleted: nextCompleted,
      completedAt: nextCompleted ? new Date().toISOString() : null,
    })
    .where(
      and(eq(listItems.id, item.id), eq(listItems.householdId, household.id))
    );

  return NextResponse.json(
    { ok: true, id: item.id, isCompleted: nextCompleted },
    { headers: { "Cache-Control": "no-store" } }
  );
}
