import { afterEach, describe, expect, it, vi } from "vitest";
import { registerInstalledGameInCatalog } from "../src/endpoints/games-search";
import type { AppContext } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function context(existing: boolean) {
  const statements: Array<{ sql: string; args: unknown[] }> = [];
  const run = vi.fn(async () => ({}));
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          statements.push({ sql, args });
          return { first: async () => existing ? { app_id: args[0] } : null, run };
        },
      };
    },
  };
  return { c: { env: { merlin_db: db } } as unknown as AppContext, statements, run };
}

describe("installed game catalog registration", () => {
  it("leaves an existing App ID and name untouched", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { c, run } = context(true);
    expect(await registerInstalledGameInCatalog(c, "1001")).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("inserts a missing App ID with the verified Steam name", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      "1002": { success: true, data: { type: "game", name: "Verified Game", header_image: "https://example.test/cover.jpg" } },
    })));
    const { c, statements, run } = context(false);
    expect(await registerInstalledGameInCatalog(c, "1002")).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    const insert = statements.find(item => item.sql.includes("INSERT INTO games_catalog"));
    expect(insert?.sql).toContain("ON CONFLICT(app_id) DO NOTHING");
    expect(insert?.args).toEqual(["1002", "Verified Game", "https://example.test/cover.jpg", "steam_header_image", "steam", expect.any(String)]);
  });

  it("keeps the verified Steam name even when Steam has no cover", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      "1004": { success: true, data: { type: "game", name: "Game without cover" } },
    })));
    const { c, statements, run } = context(false);
    expect(await registerInstalledGameInCatalog(c, "1004")).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    const insert = statements.find(item => item.sql.includes("INSERT INTO games_catalog"));
    expect(insert?.args).toEqual(["1004", "Game without cover", null, null, "steam", expect.any(String)]);
  });

  it("does not invent a name when no provider can verify the App ID", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    const { c, run } = context(false);
    expect(await registerInstalledGameInCatalog(c, "1003")).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});
