import { z } from "zod";
import { readSnapshot, writeSnapshot } from "../../storage/database.js";
import { getRawEvents, importEventsFromSource, isEventsCacheEmpty, pickHttpUrl } from "../events/events.controller.js";
import { getImportStatus } from "../import/import-status.controller.js";
import { isLeagueLabel } from "./label.js";

export type LeagueEvent = { title: string; startsAt: string; city: string; url: string };
type CalendarSnapshot = { events: LeagueEvent[]; checkedAt: number };

const calendarUrl = "https://jednadvacet.org/kalendar";
const key = "btc-league-organizer-calendar";
const event = z.object({
  title: z.string().trim().min(1),
  start: z.iso.datetime({ offset: true }),
  community: z.object({ name: z.string().trim().min(1) }),
  tags: z.array(z.object({ name: z.string() })).default([]),
  links: z.array(z.object({ url: z.string() })).default([]),
});
let pending: Promise<CalendarSnapshot> | undefined;
let retryAt = 0;

async function refreshCalendar(): Promise<CalendarSnapshot> {
  const response = await fetch("https://jednadvacet.org/api/events?community=all", {
    signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  if (!response.ok) throw new Error("Organizer calendar unavailable");
  const events: LeagueEvent[] = [];
  for (const raw of z.array(z.unknown()).parse(await response.json())) {
    const parsed = event.safeParse(raw);
    if (!parsed.success) continue;
    const { title, start, community, tags, links } = parsed.data;
    if (!isLeagueLabel(title) && !tags.some(tag => isLeagueLabel(tag.name))) continue;
    events.push({ title, startsAt: new Date(start).toISOString(), city: community.name,
      url: pickHttpUrl(...links.map(link => link.url)) ?? calendarUrl });
  }
  const snapshot = { events, checkedAt: Date.now() };
  writeSnapshot(key, snapshot);
  return snapshot;
}

export async function organizerCalendar() {
  const cached = readSnapshot<CalendarSnapshot>(key);
  if (cached && Date.now() - cached.checkedAt < 15 * 60_000) return { events: cached.events, stale: false };
  if (Date.now() >= retryAt) {
    pending ??= refreshCalendar().catch(error => {
      retryAt = Date.now() + 60_000;
      throw error;
    }).finally(() => { pending = undefined; });
    try { return { events: (await pending).events, stale: false }; } catch { /* use last import */ }
  }
  return { events: cached?.events ?? [], stale: true };
}

export async function getLeagueEvents() {
  const [organizer] = await Promise.all([
    organizerCalendar(),
    isEventsCacheEmpty() ? importEventsFromSource().catch(() => undefined) : undefined,
  ]);
  const now = Date.now();
  const local = getRawEvents().filter(e => Date.parse(e.startsAt) >= now &&
    (e.category === "BTC Liga" || isLeagueLabel(e.title))).map(e => ({
    title: e.title, startsAt: e.startsAt, city: e.city ?? "",
    url: !e.sourceUrl || e.sourceUrl.includes("/wp-json/") ? "https://prevadzky.dvadsatjeden.org/kalendar/" : e.sourceUrl,
  }));
  const slot = (e: LeagueEvent) => JSON.stringify([e.startsAt, e.city.normalize("NFC").trim().toLowerCase()]);
  const localSlots = new Set(local.filter(e => e.city).map(slot));
  const items = [...local, ...organizer.events.filter(e => Date.parse(e.startsAt) >= now && !localSlots.has(slot(e)))];
  items.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.title.localeCompare(b.title, "sk"));
  return { items, partial: organizer.stale || isEventsCacheEmpty() || !!getImportStatus().lastError };
}
