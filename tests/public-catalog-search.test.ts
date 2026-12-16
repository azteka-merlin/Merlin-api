import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicCatalogRoute } from "../src/endpoints/public-catalog";
import type { AppContext } from "../src/types";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  vi.restoreAllMocks();
});

function catalogContext() {
  const sqlite = new DatabaseSync(":memory:");
  databases.push(sqlite);
  sqlite.exec(readFileSync(new URL('../migrations/0012_games_catalog.sql', import.meta.url), 'utf8'));
  sqlite.exec(`
    CREATE TABLE catalog_games (app_id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized_name TEXT NOT NULL, cover_url TEXT);
    CREATE TABLE catalog_game_metadata (app_id TEXT PRIMARY KEY, category TEXT, release_date TEXT);
    CREATE TABLE catalog_availability (app_id TEXT PRIMARY KEY, available_in_merlin INTEGER);
    INSERT INTO catalog_games VALUES ('555000', 'Synthetic Phantom Game', 'synthetic phantom game', NULL);
    INSERT INTO catalog_game_metadata VALUES ('555000', 'premium', '2027-01-01');
    INSERT INTO catalog_availability VALUES ('555000', 1);
  `);
  const database = {
    prepare(sql: string) {
      return { bind(...values: (string | number)[]) {
        return { all: async () => ({ results: sqlite.prepare(sql).all(...values) }) };
      } };
    },
  };
  return { env: { merlin_db: database }, json: (body: unknown, status: number) => ({ body, status }) } as unknown as AppContext;
}

describe("Public catalog search", () => {
  it.each(["Phantom Game", "555000"])("finds an existing catalog game by %s without provider results", async (q) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const route = new PublicCatalogRoute();
    vi.spyOn(route, "getValidatedData").mockResolvedValue({ query: { q, page: 1 } } as never);

    const response = await route.handle(catalogContext());
    expect(response).toMatchObject({
      status: 200,
      body: { games: [{ appId: "555000", name: "Synthetic Phantom Game", category: "premium" }] },
    });
  });

  it("respects the category filter for locally matched games", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const route = new PublicCatalogRoute();
    vi.spyOn(route, "getValidatedData").mockResolvedValue({ query: { q: "Phantom Game", page: 1, category: "standard" } } as never);

    const response = await route.handle(catalogContext());
    expect(response).toMatchObject({ status: 200, body: { games: [] } });
  });
});
