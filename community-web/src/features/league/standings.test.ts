import { describe, expect, it } from "vitest";
import { isSlovakCity, rankByPoints } from "./standings";

describe("league standings", () => {
  it("places six leaders first, the next three second and the following team third", () => {
    const scores = [21, 21, 21, 21, 21, 21, 20, 20, 20, 19];
    const rows = scores.map((points, index) => ({
      points, rank: index < 6 ? 1 : index < 9 ? 7 : 10,
      team: String(index), city: index < 8 ? "Praha" : "Levice", rounds: 1,
    }));

    const ranked = rankByPoints(rows);
    expect(ranked.map(row => row.pointsRank)).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 3]);
    expect(ranked.map(row => row.team)).toEqual(rows.map(row => row.team));
    expect(ranked.filter(row => isSlovakCity(row.city)).map(row => row.pointsRank)).toEqual([2, 3]);
  });

  it("recognizes Slovak city names regardless of case and Unicode composition", () => {
    expect(isSlovakCity(" BANSKÁ BYSTRICA ".normalize("NFD"))).toBe(true);
    expect(isSlovakCity("Brno")).toBe(false);
    expect(isSlovakCity("Neznáme mesto")).toBe(false);
  });
});
