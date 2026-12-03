import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const markdown = `title: Sezóna 2026/27

### Nováčci

| Pořadí | Tým | Město | Odehráno | Body |
| --- | --- | --- | --- | --- |
| 1 | Les\\|Město | Praha | 1 | 21 |
| 1 | Blesk | Žilina | 1 | 21 |
### Pokročilí

| Pořadí | Tým | Město | Odehráno | Body |
| --- | --- | --- | --- | --- |
| 1 | Nakopnutí | Praha | 2 | 40 |
Výsledky se průběžně doplňují.
`;

const event = (title: string, city: string, start = "2026-11-30T17:00:00.000Z") => ({
  title, start, community: { name: city },
});

describe("BTC Liga", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  });

  afterEach(async () => {
    (await import("../../storage/database.js")).closeDatabase();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("preserves source ties and combines current league calendar cities and standings", async () => {
    const fetch = vi.fn(async (url: string) => url.includes("raw.githubusercontent.com")
      ? new Response(markdown)
      : Response.json([
        event("BTC liga", "Brno"),
        event("1. kolo BTC Ligy", "Košice"),
        event("BTC liga", "Praha"),
        event("BTC liga", "Ostrava", "2025-11-30T17:00:00.000Z"),
        event("Pubkvíz", "Liberec"),
      ]));
    vi.stubGlobal("fetch", fetch);
    const { getLeague } = await import("./league.js");
    const [data, concurrent] = await Promise.all([getLeague(), getLeague()]);

    expect(data).toEqual(concurrent);
    expect(data.season).toBe("2026/27");
    expect(data.standings.beginners).toEqual([
      { rank: 1, team: "Les|Město", city: "Praha", rounds: 1, points: 21 },
      { rank: 1, team: "Blesk", city: "Žilina", rounds: 1, points: 21 },
    ]);
    expect(data.standings.advanced[0]?.points).toBe(40);
    expect(data.cities).toEqual(["Brno", "Košice", "Praha", "Žilina"]);
    expect(data.calendarStale).toBe(false);
    expect(await getLeague()).toEqual(data);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    "| 1 | Blesk | Žilina | 1 | ? |",
    "| 1 | Blesk | Žilina | 1 | 21",
  ])("keeps the previous standings and rate limits retries after a malformed row (%s)", async (malformedRow) => {
    let leaguePage = markdown;
    const fetch = vi.fn(async (url: string) => url.includes("raw.githubusercontent.com")
      ? new Response(leaguePage) : Response.json([]));
    vi.stubGlobal("fetch", fetch);
    const { getLeague } = await import("./league.js");
    const initial = await getLeague();

    vi.setSystemTime(new Date("2026-12-01T10:16:00Z"));
    leaguePage = markdown.replace("| 1 | Blesk | Žilina | 1 | 21 |", malformedRow);
    expect(await getLeague()).toEqual({ ...initial, stale: true });
    expect(await getLeague()).toEqual({ ...initial, stale: true });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("retains calendar cities from the same season when only the calendar is unavailable", async () => {
    let calendarAvailable = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("raw.githubusercontent.com")) return new Response(markdown);
      return calendarAvailable ? Response.json([event("BTC liga", "Brno")]) : new Response(null, { status: 503 });
    }));
    const { getLeague } = await import("./league.js");
    await getLeague();

    calendarAvailable = false;
    vi.setSystemTime(new Date("2026-12-01T10:16:00Z"));
    const data = await getLeague();
    expect(data.cities).toContain("Brno");
    expect(data.stale).toBe(false);
    expect(data.calendarStale).toBe(true);
  });

  it("combines category-only SK and tagged CZ rounds, keeps local links and drops past starts", async () => {
    const { normalizeEvent } = await import("../events/events.controller.js");
    const { writeSnapshot } = await import("../../storage/database.js");
    const { getLeagueEvents } = await import("./calendar.js");
    const local = normalizeEvent({
      title: "Mestský kvíz", start: "2026-12-17 18:00:00", custom_link: "https://example.org/levice",
      extendedProps: { region: "Levice", categories: ["MeetUpy", "BTC Liga"] },
    }, 0)!;
    expect(local.category).toBe("BTC Liga");
    writeSnapshot("events", [local, { ...local, title: "Pub kvíz", category: "MeetUpy" }]);
    let available = true;
    vi.stubGlobal("fetch", vi.fn(async () => available ? Response.json([
      event("BTC Liga", "Levice", local.startsAt),
      event("BTC Liga", "Brno"),
      event("Pub kvíz", "Ostrava", "2026-12-08T17:00:00Z"),
      { ...event("Zimní kvíz", "Praha", "2026-12-08T18:00:00+01:00"),
        tags: [{ name: "BTC Liga" }], links: [{ url: "javascript:void(0)" }, { url: "https://example.org/praha" }] },
    ]) : new Response(null, { status: 503 })));
    const schedule = await getLeagueEvents();
    expect(schedule).toEqual({ partial: false, items: [
      { title: "Zimní kvíz", city: "Praha", startsAt: "2026-12-08T17:00:00.000Z", url: "https://example.org/praha" },
      { title: "Mestský kvíz", city: "Levice", startsAt: "2026-12-17T17:00:00.000Z", url: "https://example.org/levice" },
    ] });
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    available = false;
    expect(await getLeagueEvents()).toEqual({ partial: true, items: schedule.items.slice(1) });
  });

  it("rejects an unrecognized source when there is no saved standings snapshot", async () => {
    vi.stubGlobal("fetch", vi.fn(async url => String(url).includes("raw.githubusercontent.com")
      ? new Response("Source maintenance") : Response.json([])));
    const { getLeague } = await import("./league.js");
    await expect(getLeague()).rejects.toThrow("Missing league season");
  });
});
