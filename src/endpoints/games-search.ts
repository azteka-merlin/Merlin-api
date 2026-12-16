import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { searchHubcapGames } from "../lib/hubcap-search";
import { requireLauncherSearchLicense } from "../lib/launcher-auth";
import { type AppContext, GameSearchRequest, GameSearchResponse } from "../types";

type SteamBasicAppDetails = {
	success?: boolean;
	data?: {
		type?: string;
		name?: string;
		short_description?: string;
		header_image?: string;
		capsule_image?: string;
	};
};

type SearchItem = {
	appId: string;
	name: string;
	coverUrl: string | null;
	coverSource: string | null;
};

type SearchSourceResult = {
	ok: boolean;
	items: SearchItem[];
};

type GamesCatalogRow = {
	app_id: string;
	name: string;
	cover_url: string | null;
	cover_source: string | null;
};

type GamesCatalogUpsertItem = SearchItem & {
	catalogSource: string;
};

const USER_AGENT = "Merlin/2.0";
const RYUU_IMAGE_URL_TEMPLATE = "https://generator.ryuu.lol/files/images/{appid}.jpg";
const GAMES_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const STEAM_NO_IMAGE_CACHE_TTL_MS = 60 * 1000;
const IMAGE_VALIDATION_CACHE_TTL_MS = 30 * 60 * 1000;
const IMAGE_VALIDATION_FAILURE_TTL_MS = 5 * 60 * 1000;
const STEAM_APPDETAILS_URL = "https://store.steampowered.com/api/appdetails";
const SEARCH_SOURCE_TIMEOUT_MS = 3_000;
const STEAM_SEARCH_TIMEOUT_MS = 2_500;
const IMAGE_VALIDATION_TIMEOUT_MS = 1_500;
let steamDetailsCache = new Map<string, {
	expiresAt: number;
	type: string | null;
	name: string | null;
	shortDescription: string | null;
	coverUrl: string | null;
	coverSource: string | null;
}>();

let imageValidationCache = new Map<string, {
	expiresAt: number;
	ok: boolean;
}>();

async function fetchWithTimeout(
	input: RequestInfo | URL,
	init: RequestInit = {},
	timeoutMs = SEARCH_SOURCE_TIMEOUT_MS
): Promise<Response> {
	const controller = new AbortController();
	const timeoutHandle = setTimeout(() => controller.abort("timeout"), timeoutMs);

	try {
		return await fetch(input, {
			...init,
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timeoutHandle);
	}
}

export async function resolveSteamGameByAppId(value: string, { allowMissingCover = false } = {}): Promise<SearchItem | null> {
	const appId = String(value || "").trim();
	if (!/^\d+$/.test(appId)) return null;

	const now = Date.now();
	const cached = steamDetailsCache.get(appId);
	if (cached && cached.expiresAt > now) {
		return cached.type === "game" && cached.name && (cached.coverUrl || allowMissingCover)
			? {
				appId,
				name: cached.name,
				coverUrl: cached.coverUrl,
				coverSource: cached.coverSource,
			}
			: null;
	}

	try {
		const url = new URL(STEAM_APPDETAILS_URL);
		url.searchParams.set("appids", appId);
		const response = await fetchWithTimeout(url.toString(), {
			headers: {
				Accept: "application/json",
				"User-Agent": USER_AGENT,
			},
		}, STEAM_SEARCH_TIMEOUT_MS);

		if (!response.ok) {
			await response.body?.cancel();
			return null;
		}

		const payload = await response.json() as Record<string, SteamBasicAppDetails>;
		const details = payload?.[appId];
		const data = details?.success === true ? details.data : null;
		const type = typeof data?.type === "string" ? data.type.trim().toLocaleLowerCase() : null;
		const name = typeof data?.name === "string" ? data.name.trim() : null;
		const capsuleImage = typeof data?.capsule_image === "string" ? data.capsule_image.trim() : "";
		const headerImage = typeof data?.header_image === "string" ? data.header_image.trim() : "";
		const coverUrl = capsuleImage || headerImage || null;
		const coverSource = capsuleImage
			? "steam_capsule_image"
			: headerImage
				? "steam_header_image"
				: null;

		steamDetailsCache.set(appId, {
			expiresAt: now + (coverUrl ? GAMES_CATALOG_CACHE_TTL_MS : STEAM_NO_IMAGE_CACHE_TTL_MS),
			type,
			name,
			shortDescription: typeof data?.short_description === "string" ? data.short_description.trim() : null,
			coverUrl,
			coverSource,
		});

		return type === "game" && name && (coverUrl || allowMissingCover)
			? { appId, name, coverUrl, coverSource }
			: null;
	} catch (error) {
		console.warn("[games-search] direct Steam lookup failed:", error instanceof Error ? error.message : "unknown error");
		return null;
	}
}

// Installed games use only the Merlin metadata cache: no provider or image
// validation calls are needed to render the library.
export async function resolveLibraryGameMetadata(c: AppContext, appId: string): Promise<SearchItem[]> {
  if (!/^\d+$/.test(appId)) throw new HTTPException(400, {message: 'Library metadata requires an AppID'});
  try {
    const row = await c.env.merlin_db.prepare('SELECT app_id,name,cover_url,cover_source FROM games_catalog WHERE app_id=? LIMIT 1').bind(appId).first<GamesCatalogRow>();
    return row?.name?.trim() ? [{appId,name:row.name.trim(),coverUrl:row.cover_source === 'ryuu_image' ? null : row.cover_url || null,coverSource:row.cover_source === 'ryuu_image' ? null : row.cover_source || null}] : [];
  } catch { return []; }
}

function normalizeGameSearchText(value: string): string {
	return String(value || "")
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^\p{L}\p{N}\s]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim()
		.toLocaleLowerCase();
}

function normalizeFtsQuery(value: string): string {
	const tokens = normalizeGameSearchText(value)
		.split(" ")
		.map((token) => token.trim())
		.filter(Boolean)
		.slice(0, 6);

	return tokens.map((token) => `${token}*`).join(" ");
}

function mapGamesCatalogRow(row: GamesCatalogRow): SearchItem | null {
	const appId = String(row.app_id || "").trim();
	const name = typeof row.name === "string" ? row.name.trim() : "";
	const coverUrl = typeof row.cover_url === "string" ? row.cover_url.trim() : "";
	const coverSource = typeof row.cover_source === "string" ? row.cover_source.trim() : "";

	if (!/^\d+$/.test(appId) || !name) return null;

	return {
		appId,
		name,
		coverUrl: coverUrl || null,
		coverSource: coverSource || null,
	};
}

function getRyuuImageUrl(appId: string): string | null {
	const normalizedAppId = String(appId || "").trim();
	return /^\d+$/.test(normalizedAppId)
		? RYUU_IMAGE_URL_TEMPLATE.replace("{appid}", normalizedAppId)
		: null;
}

function withFallbackCover(item: SearchItem): SearchItem {
	if (item.coverUrl) {
		return item;
	}

	const fallbackCoverUrl = getRyuuImageUrl(item.appId);
	if (!fallbackCoverUrl) {
		return item;
	}

	return {
		...item,
		coverUrl: fallbackCoverUrl,
		coverSource: "ryuu_search_image",
	};
}

async function isImageUrlAvailable(url: string): Promise<boolean> {
	const normalizedUrl = String(url || "").trim();
	if (!normalizedUrl) return false;

	const cached = imageValidationCache.get(normalizedUrl);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.ok;
	}
	imageValidationCache.delete(normalizedUrl);

	try {
		let response = await fetchWithTimeout(normalizedUrl, {
			method: "HEAD",
			headers: {
				Accept: "image/*,*/*;q=0.8",
				"User-Agent": USER_AGENT,
			},
		}, IMAGE_VALIDATION_TIMEOUT_MS);

		if (response.status === 405 || response.status === 403) {
			await response.body?.cancel();
			response = await fetchWithTimeout(normalizedUrl, {
				method: "GET",
				headers: {
					Accept: "image/*,*/*;q=0.8",
					Range: "bytes=0-0",
					"User-Agent": USER_AGENT,
				},
			}, IMAGE_VALIDATION_TIMEOUT_MS);
		}

		const contentType = response.headers.get("content-type") || "";
		const ok = response.ok && (!contentType || contentType.toLocaleLowerCase().startsWith("image/"));
		await response.body?.cancel();
		imageValidationCache.set(normalizedUrl, {
			expiresAt: Date.now() + (ok ? IMAGE_VALIDATION_CACHE_TTL_MS : IMAGE_VALIDATION_FAILURE_TTL_MS),
			ok,
		});
		return ok;
	} catch {
		imageValidationCache.set(normalizedUrl, {
			expiresAt: Date.now() + IMAGE_VALIDATION_FAILURE_TTL_MS,
			ok: false,
		});
		return false;
	}
}

function shouldValidateCatalogCover(item: SearchItem): boolean {
	if (!item.coverUrl) return false;
	const source = String(item.coverSource || "").trim();
	return source !== "steam_capsule_image"
		&& source !== "steam_header_image";
}

async function finalizeCatalogItems(items: SearchItem[]): Promise<SearchItem[]> {
	if (items.length === 0) {
		return items;
	}

	const now = Date.now();
	const catalogCoverResults = await Promise.all(
		items.map(async (item) => {
			if (!shouldValidateCatalogCover(item)) {
				return { appId: item.appId, ok: Boolean(item.coverUrl) };
			}

			return {
				appId: item.appId,
				ok: await isImageUrlAvailable(item.coverUrl || ""),
			};
		})
	);
	const catalogCoverStatus = new Map(catalogCoverResults.map((result) => [result.appId, result.ok]));
	const appIdsToFetch = [...new Set(
		items
			.filter((item) => !item.coverUrl || (shouldValidateCatalogCover(item) && catalogCoverStatus.get(item.appId) === false))
			.map((item) => item.appId)
			.filter((appId) => {
				const cached = steamDetailsCache.get(appId);
				return !cached || cached.expiresAt <= now || !cached.coverUrl;
			})
	)];

	// The Steam Store appdetails basic endpoint rejects multiple app IDs.
	// For several missing covers retain the existing image fallback instead of
	// issuing a request that returns 400 or multiplying provider calls.
	if (appIdsToFetch.length === 1) {
		try {
			const url = new URL(STEAM_APPDETAILS_URL);
			url.searchParams.set("appids", appIdsToFetch.join(","));
			url.searchParams.set("filters", "basic");

			const response = await fetchWithTimeout(url.toString(), {
				headers: {
					Accept: "application/json",
					"User-Agent": USER_AGENT,
				},
			}, STEAM_SEARCH_TIMEOUT_MS);

			if (response.ok) {
				const payload = await response.json() as Record<string, SteamBasicAppDetails>;
				for (const appId of appIdsToFetch) {
					const details = payload?.[appId];
					const hasBasicData = details?.success === true && details?.data;
					const capsuleImage = typeof details?.data?.capsule_image === "string"
						? details.data.capsule_image.trim()
						: "";
					const headerImage = typeof details?.data?.header_image === "string"
						? details.data.header_image.trim()
						: "";
					const coverUrl = capsuleImage || headerImage || null;
					const coverSource = capsuleImage
						? "steam_capsule_image"
						: headerImage
							? "steam_header_image"
							: null;

					steamDetailsCache.set(appId, {
						expiresAt: now + (coverUrl ? GAMES_CATALOG_CACHE_TTL_MS : STEAM_NO_IMAGE_CACHE_TTL_MS),
						type: hasBasicData && typeof details.data?.type === "string"
							? details.data.type.trim().toLocaleLowerCase()
							: null,
						name: hasBasicData && typeof details.data?.name === "string"
							? details.data.name.trim()
							: null,
						shortDescription: hasBasicData && typeof details.data?.short_description === "string"
							? details.data.short_description.trim()
							: null,
						coverUrl,
						coverSource,
					});
				}
			} else {
				console.warn(`[games-search] steam image lookup returned HTTP ${response.status}`);
				await response.body?.cancel();
			}
		} catch (error) {
			console.warn("[games-search] steam image lookup failed:", error instanceof Error ? error.message : "unknown error");
		}
	}

	return items.map((item) => {
		const cached = steamDetailsCache.get(item.appId);
		if (item.coverUrl && (!shouldValidateCatalogCover(item) || catalogCoverStatus.get(item.appId) !== false)) {
			return item;
		}

		if (cached?.coverUrl) {
			return {
				...item,
				coverUrl: cached.coverUrl,
				coverSource: cached.coverSource,
			};
		}

		return withFallbackCover(item);
	});
}

async function searchD1Catalog(c: AppContext, searchTerm: string, limit: number): Promise<SearchItem[]> {
	const query = searchTerm.trim();
	const safeLimit = Math.max(1, Math.trunc(Number(limit) || 0));
	if (!query) return [];

	const rows: GamesCatalogRow[] = [];

	if (/^\d+$/.test(query)) {
		const exact = await c.env.merlin_db
			.prepare(
				`
					SELECT app_id, name, cover_url, cover_source
					FROM games_catalog
					WHERE app_id = ? AND type = 'game'
					LIMIT 1
				`,
			)
			.bind(query)
			.all<GamesCatalogRow>();

		rows.push(...(exact.results || []));
		if (rows.length >= safeLimit) {
			return finalizeCatalogItems(rows.map(mapGamesCatalogRow).filter((item): item is SearchItem => Boolean(item)));
		}
	}

	const ftsQuery = normalizeFtsQuery(query);
	if (!ftsQuery) return [];

	const result = await c.env.merlin_db
		.prepare(
			`
				SELECT g.app_id, g.name, g.cover_url, g.cover_source
				FROM games_catalog_fts f
				JOIN games_catalog g ON g.rowid = f.rowid
				WHERE games_catalog_fts MATCH ? AND g.type = 'game'
				ORDER BY bm25(games_catalog_fts)
				LIMIT ?
			`,
		)
		.bind(ftsQuery, safeLimit)
		.all<GamesCatalogRow>();

	const seen = new Set(rows.map((row) => row.app_id));
	for (const row of result.results || []) {
		if (seen.has(row.app_id)) continue;
		seen.add(row.app_id);
		rows.push(row);
	}

	return finalizeCatalogItems(rows
		.map(mapGamesCatalogRow)
		.filter((item): item is SearchItem => Boolean(item))
		.slice(0, safeLimit));
}

async function upsertGamesCatalogItems(c: AppContext, items: GamesCatalogUpsertItem[]): Promise<void> {
	if (items.length === 0) return;

	const now = new Date().toISOString();
	const uniqueItems = new Map<string, GamesCatalogUpsertItem>();
	for (const item of items) {
		if (!/^\d+$/.test(item.appId) || !item.name.trim()) continue;
		uniqueItems.set(item.appId, item);
	}

	const statements = [...uniqueItems.values()].map((item) => c.env.merlin_db
		.prepare(
			`
				INSERT INTO games_catalog (
					app_id,
					name,
					type,
					cover_url,
					cover_source,
					tags_json,
					nsfw,
					drm,
					added_at,
					updated_at,
					catalog_source,
					catalog_synced_at
				)
				VALUES (?, ?, 'game', ?, ?, '[]', 0, 0, NULL, NULL, ?, ?)
				ON CONFLICT(app_id) DO UPDATE SET
					name = excluded.name,
					cover_url = COALESCE(excluded.cover_url, games_catalog.cover_url),
					cover_source = COALESCE(excluded.cover_source, games_catalog.cover_source)
				WHERE games_catalog.name IS NOT excluded.name
					OR (excluded.cover_url IS NOT NULL AND games_catalog.cover_url IS NOT excluded.cover_url)
					OR (excluded.cover_source IS NOT NULL AND games_catalog.cover_source IS NOT excluded.cover_source)
			`,
		)
		.bind(
			item.appId,
			item.name.trim(),
			item.coverUrl || null,
			item.coverSource || null,
			item.catalogSource,
			now,
		));

	await c.env.merlin_db.batch(statements);
}

export async function registerInstalledGameInCatalog(c: AppContext, appId: string): Promise<boolean> {
	const existing = await c.env.merlin_db
		.prepare("SELECT app_id FROM games_catalog WHERE app_id = ? LIMIT 1")
		.bind(appId)
		.first<{ app_id: string }>();
	if (existing) return true;

	// The launcher supplies only the App ID. Resolve the name on the server so a
	// client cannot replace catalog names with a local page title or link slug.
	const steamGame = await resolveSteamGameByAppId(appId, { allowMissingCover: true });
	const game = steamGame || (await searchHubcapGames(c.env, appId)).items
		.find(item => item.appId === appId);
	if (!game) return false;

	await c.env.merlin_db.prepare(`
		INSERT INTO games_catalog (
			app_id, name, type, cover_url, cover_source, tags_json, nsfw, drm,
			added_at, updated_at, catalog_source, catalog_synced_at
		) VALUES (?, ?, 'game', ?, ?, '[]', 0, 0, NULL, NULL, ?, ?)
		ON CONFLICT(app_id) DO NOTHING
	`).bind(appId, game.name, game.coverUrl, game.coverSource,
		steamGame ? "steam" : "hubcap", new Date().toISOString()).run();
	return true;
}

async function searchHubcapAndSave(c: AppContext, searchTerm: string, limit: number): Promise<SearchSourceResult> {
	const result = await searchHubcapGames(c.env, searchTerm);
	if (!result.ok) return result;
	const items = result.items;
	// Persist before returning, so the very next search can use D1 immediately.
	try { await upsertGamesCatalogItems(c, items.map(item => ({ ...item, catalogSource: "hubcap" }))); }
	catch { console.warn("[games-search] Hubcap catalog save failed"); }
	const query = normalizeGameSearchText(searchTerm);
	const score = (name: string) => { const value = normalizeGameSearchText(name); return value === query ? 0 : value.startsWith(query) ? 1 : 2; };
	return { ok: true, items: items.sort((a, b) => score(a.name) - score(b.name)).slice(0, limit) };
}

export async function searchGamesForCatalog(c: AppContext, searchTerm: string, limit: number): Promise<SearchItem[]> {
	const local = await searchD1Catalog(c, searchTerm, limit);
	if (local.length) return local;
	return (await searchHubcapAndSave(c, searchTerm, limit)).items;
}

export class GamesSearchRoute extends OpenAPIRoute {
	schema = {
		tags: ["Games"],
		summary: "Search games using the D1 catalog first and Depotbox as a fallback",
		security: [{ bearerAuth: [] }],
		request: {
			body: {
				content: {
					"application/json": {
						schema: GameSearchRequest,
						example: {
							searchTerm: "Cyberpunk",
							limit: 4,
						},
					},
				},
			},
		},
		responses: {
			"200": {
				description: "Returns normalized game search results",
				content: {
					"application/json": {
						schema: GameSearchResponse,
					},
				},
			},
			"401": {
				description: "Missing, invalid or revoked access token",
			},
			"502": {
				description: "Could not load search results from any source",
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		await requireLauncherSearchLicense(c);
		const searchTerm = data.body.searchTerm.trim();
		const limit = data.body.limit;
    if (data.body.metadataOnly) {
      return c.json({success:true,source:'catalog',items:await resolveLibraryGameMetadata(c,searchTerm)},200);
    }


		try {
			const d1CatalogItems = await searchD1Catalog(c, searchTerm, limit);
			if (d1CatalogItems.length > 0) {
				c.executionCtx.waitUntil(upsertGamesCatalogItems(c, d1CatalogItems.map((item) => ({
					...item,
					catalogSource: "catalog",
				}))).catch((error) => {
					console.warn("[games-search] D1 catalog refresh failed:", error instanceof Error ? error.message : "unknown error");
				}));

				return c.json({
					success: true,
					source: "catalog",
					items: d1CatalogItems,
				}, 200);
			}
		} catch (error) {
			console.warn("[games-search] D1 catalog search failed:", error instanceof Error ? error.message : "unknown error");
		}

		const result = await searchHubcapAndSave(c, searchTerm, limit);
		return c.json({ success: true, source: "hubcap", items: result.items }, 200);
	}
}
