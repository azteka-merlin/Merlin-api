import { OpenAPIRoute } from "chanfana";
import { normalizeManifestLuaName } from '../lib/manifest-lua-name';
import { HTTPException } from "hono/http-exception";
import { queueGameImageInBackground } from "../lib/game-images";
import { hubcapQuotaAllows, reserveHubcapRequest } from "../lib/hubcap-quota";
import { assertNormalActivationLimit, TEST_LICENSE_NORMAL_LIMIT_CODE } from "../lib/license-activation-limits";
import { requireLauncherLicense } from "../lib/launcher-auth";
import { getManifestSourceSettings, manifestPrimarySourceOrder, type ManifestPrimarySource } from "../lib/manifest-source-settings";
import { getRequiredManifestOverride, isZipHeader } from "../lib/overrides";
import { enforceManifestsRateLimit } from "../lib/rate-limit";
import { observeManifestFailure, observeManifestStream, observeRyuuManifestTimeout } from "../lib/service-status-evidence";
import { writeUserActivityLog } from "../lib/user-activity-service";
import { type AppContext, ManifestQuery } from "../types";

type ManifestEnv = {
	STEAM_API_KEY?: string;
	DEPOTBOX_API_KEY?: string;
	RYU_API_URL?: string;
	RYUU_AUTH_CODE?: string;
	HUBCAP_TOKEN?: string;
	HBCP_KEY?: string;
	MERLIN_FILES?: R2Bucket;
};

type ManifestSource = {
	name: string;
	url: string;
	init: RequestInit;
	maxAttempts: number;
	timeoutMs?: number;
};

type ManifestSourceOutcome = {
	name: string;
	result: "missing" | "unavailable";
	kind: "http" | "timeout" | "request_failed" | "invalid_zip" | "no_depots" | "invalid_depot_metadata";
	status?: number;
};

type ManifestFetchResult = {
	response: Response | null;
	outcome: ManifestSourceOutcome;
};

function logSelectedManifestSource(appId: string, source: string) {
	console.info({
		message: `[manifests] source selected: ${source} for app ${appId}`,
		event: "manifest_source_selected",
		appId,
		source,
	});
}

const USER_AGENT = "Merlin/2.0";
const RETRY_DELAY_MS = 750;
const SOURCE_TIMEOUT_MS = 5_000;
const FALLBACK_SOURCE_TIMEOUT_MS = 5_000;
const DEPOTBOX_DIRECT_DOWNLOAD_URL = "https://depotbox.org/api/direct-download";
const STEAMTOOLS_MANIFEST_URL = "https://api.steamtools.app/api/manifest";
const STEAMTOOLS_GENERATE_URL = "https://api.steamtools.app/api/generate";

function getClientIp(c: AppContext): string | null {
	return c.req.header("cf-connecting-ip")?.trim() || c.req.header("x-real-ip")?.trim() || c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

function isRetryableStatus(status: number): boolean {
	return status === 429 || status >= 500;
}

async function buildZipResponse(body: BodyInit, appId: string, sourceName: string): Promise<Response> {
	const headers = new Headers();
	headers.set("cache-control", "no-store");
	headers.set("content-type", "application/zip");
	headers.set("content-disposition", `attachment; filename="${appId}.zip"`);
	headers.set("x-merlin-manifest-source", sourceName);
	const bytes = body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer());
	return new Response(normalizeManifestLuaName(bytes, appId), { status: 200, headers });
}

async function validatedZipResponse(response: Response): Promise<Response | null> {
	if (!response.body) return null;

	const reader = response.body.getReader();
	const first = await reader.read();
	if (first.done || !first.value || !isZipHeader(first.value)) {
		await reader.cancel();
		return null;
	}

	let firstChunk: Uint8Array | null = first.value;
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (firstChunk) {
				controller.enqueue(firstChunk);
				firstChunk = null;
				return;
			}

			const chunk = await reader.read();
			if (chunk.done) {
				controller.close();
				return;
			}
			controller.enqueue(chunk.value);
		},
		cancel(reason) {
			return reader.cancel(reason);
		},
	});

	return new Response(body, {
		status: response.status,
		headers: response.headers,
	});
}

function logManifestSourceFailure(appId: string, source: ManifestSource, attempt: number, outcome: ManifestSourceOutcome) {
	console.warn("[manifests] source attempt failed", {
		appId,
		source: source.name,
		attempt,
		stage: outcome.kind === "invalid_zip" ? "validate_zip"
			: outcome.kind === "no_depots" || outcome.kind === "invalid_depot_metadata" ? "check_depots" : "fetch",
		reason: outcome.kind,
		result: outcome.result,
		...(outcome.status ? { status: outcome.status } : {}),
	});
}

async function checkSteamApiDepots(source: ManifestSource, appId: string): Promise<ManifestSourceOutcome | null> {
	const controller = new AbortController();
	const timeoutHandle = setTimeout(() => controller.abort("timeout"), source.timeoutMs || SOURCE_TIMEOUT_MS);
	try {
		const headers = new Headers(source.init.headers);
		headers.set("Accept", "application/json");
		headers.set("Content-Type", "application/json");
		const response = await fetch(STEAMTOOLS_GENERATE_URL, {
			method: "POST",
			headers,
			body: JSON.stringify({ appid: appId }),
			signal: controller.signal,
		});
		if (!response.ok) {
			await response.body?.cancel();
			return {
				name: source.name,
				result: response.status === 404 ? "missing" : "unavailable",
				kind: "http",
				status: response.status,
			};
		}

		const data = await response.json() as { success?: unknown; depots?: unknown };
		if (data.success !== true || !data.depots || typeof data.depots !== "object" || Array.isArray(data.depots)) {
			return { name: source.name, result: "unavailable", kind: "invalid_depot_metadata" };
		}
		const depotCount = Object.keys(data.depots).length;
		if (depotCount === 0) {
			return { name: source.name, result: "unavailable", kind: "no_depots" };
		}
		console.info("[manifests] Steam API depots found", { appId, depotCount });
		return null;
	} catch (error) {
		return {
			name: source.name,
			result: "unavailable",
			kind: controller.signal.aborted ? "timeout" : error instanceof SyntaxError ? "invalid_depot_metadata" : "request_failed",
		};
	} finally {
		clearTimeout(timeoutHandle);
	}
}

export async function fetchSource(source: ManifestSource, appId: string): Promise<ManifestFetchResult> {
	if (source.name === "steam-api") {
		const depotOutcome = await checkSteamApiDepots(source, appId);
		if (depotOutcome) {
			logManifestSourceFailure(appId, source, 1, depotOutcome);
			return { response: null, outcome: depotOutcome };
		}
	}
	let lastOutcome: ManifestSourceOutcome = {
		name: source.name,
		result: "unavailable",
		kind: "request_failed",
	};
	for (let attempt = 1; attempt <= source.maxAttempts; attempt += 1) {
		const controller = new AbortController();
		const timeoutHandle = setTimeout(() => controller.abort("timeout"), source.timeoutMs || SOURCE_TIMEOUT_MS);
		try {
			const response = await fetch(source.url, {
				...source.init,
				signal: controller.signal,
			});
			if (response.ok) {
				const zipResponse = await validatedZipResponse(response);
				if (zipResponse) {
					return { response: zipResponse, outcome: { name: source.name, result: "missing", kind: "http", status: response.status } };
				}
				const outcome = { name: source.name, result: "unavailable" as const, kind: "invalid_zip" as const, status: response.status };
				logManifestSourceFailure(appId, source, attempt, outcome);
				return { response: null, outcome };
			}

			await response.body?.cancel();
			lastOutcome = {
				name: source.name,
				result: response.status === 404 ? "missing" : "unavailable",
				kind: "http",
				status: response.status,
			};
			logManifestSourceFailure(appId, source, attempt, lastOutcome);
			if (!isRetryableStatus(response.status)) return { response: null, outcome: lastOutcome };
		} catch (error) {
			lastOutcome = {
				name: source.name,
				result: "unavailable",
				kind: controller.signal.aborted ? "timeout" : "request_failed",
			};
			logManifestSourceFailure(appId, source, attempt, lastOutcome);
		} finally {
			clearTimeout(timeoutHandle);
		}

		if (attempt < source.maxAttempts) {
			await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
		}
	}

	return { response: null, outcome: lastOutcome };
}

export async function fetchHubcapSource(source: ManifestSource, appId: string, db: D1Database, token: string): Promise<ManifestFetchResult> {
	if (!await reserveHubcapRequest(db, token)) {
		return { response: null, outcome: { name: source.name, result: "unavailable", kind: "request_failed" } };
	}
	if (!await hubcapQuotaAllows(db, token)) {
		return { response: null, outcome: { name: source.name, result: "unavailable", kind: "request_failed" } };
	}
	const result = await fetchSource(source, appId);
	// Quota can be consumed between the preflight and the download. Confirm
	// with the free usage endpoint instead of guessing from an HTTP status.
	if (!result.response && result.outcome.kind === "http" && result.outcome.status !== 404) {
		await hubcapQuotaAllows(db, token);
	}
	return result;
}

export function createSources(appId: string, env: ManifestEnv, primarySource: ManifestPrimarySource): ManifestSource[] {
	const commonHeaders = {
		"User-Agent": USER_AGENT,
		Accept: "application/zip, application/octet-stream",
	};
	const sources: ManifestSource[] = [];

	const depotboxSource = env.DEPOTBOX_API_KEY
		? {
			name: "depotbox",
			url: DEPOTBOX_DIRECT_DOWNLOAD_URL,
			init: {
				method: "POST",
				headers: {
					...commonHeaders,
					"Content-Type": "application/json",
					"X-API-Key": env.DEPOTBOX_API_KEY,
				},
				body: JSON.stringify({ appid: appId }),
			},
			maxAttempts: 1,
			timeoutMs: SOURCE_TIMEOUT_MS,
		}
		: null;

	let ryuuSource: ManifestSource | null = null;
	if (env.RYU_API_URL && env.RYUU_AUTH_CODE) {
		const ryuUrl = new URL(env.RYU_API_URL);
		ryuUrl.searchParams.set("appid", appId);
		ryuUrl.searchParams.set("auth_code", env.RYUU_AUTH_CODE);
		ryuuSource = {
			name: "ryu",
			url: ryuUrl.toString(),
			init: { headers: commonHeaders },
			maxAttempts: 1,
			timeoutMs: SOURCE_TIMEOUT_MS,
		};
	}

	const steamApiKey = env.STEAM_API_KEY?.trim();
	const steamApiSource = steamApiKey
		? {
			name: "steam-api",
			url: `${STEAMTOOLS_MANIFEST_URL}/${encodeURIComponent(appId)}`,
			init: {
				headers: {
					...commonHeaders,
					"x-api-key": steamApiKey,
				},
			},
			maxAttempts: 1,
			timeoutMs: SOURCE_TIMEOUT_MS,
		}
		: null;

	const hubcapToken = env.HBCP_KEY?.trim() || env.HUBCAP_TOKEN?.trim();
	const hubcapSource: ManifestSource | null = hubcapToken ? {
		name: "hubcap",
		url: `https://hubcapmanifest.com/api/v1/manifest/${encodeURIComponent(appId)}`,
		init: { headers: { ...commonHeaders, Authorization: `Bearer ${hubcapToken}` } },
		maxAttempts: 1,
		timeoutMs: SOURCE_TIMEOUT_MS,
	} : null;

	const primarySources = {
		hubcap: hubcapSource,
		depotbox: depotboxSource,
		ryuu: ryuuSource,
		"steam-api": steamApiSource,
	};
	for (const sourceName of manifestPrimarySourceOrder(primarySource)) {
		const source = primarySources[sourceName];
		if (source) sources.push(source);
	}

	sources.push({
		name: "skyflare",
		url: `https://raw.githubusercontent.com/skyflarefox/Skyapi/refs/heads/main/${appId}.zip`,
		init: { headers: commonHeaders },
		maxAttempts: 1,
		timeoutMs: FALLBACK_SOURCE_TIMEOUT_MS,
	});

	const githubUrls = [
		`https://codeload.github.com/SPIN0ZAi/SB_manifest_DB/zip/refs/heads/${appId}`,
		`https://github.com/SPIN0ZAi/SB_manifest_DB/archive/refs/heads/${appId}.zip`,
		`https://api.github.com/repos/SPIN0ZAi/SB_manifest_DB/zipball/${appId}`,
	];
	for (const [index, url] of githubUrls.entries()) {
		sources.push({
			name: `github-${index + 1}`,
			url,
			init: { headers: commonHeaders },
			maxAttempts: 1,
			timeoutMs: FALLBACK_SOURCE_TIMEOUT_MS,
		});
	}

	return sources;
}

export class ManifestsRoute extends OpenAPIRoute {
	schema: any = {
		tags: ["Manifests"],
		summary: "Download manifests using the authenticated fallback chain",
		security: [{ bearerAuth: [] }],
		request: {
			query: ManifestQuery,
		},
		responses: {
			"200": {
				description: "Returns the manifests ZIP from the first available source",
				content: {
					"application/zip": {
						schema: { type: "string", format: "binary" },
					},
				},
			},
			"401": {
				description: "Missing, invalid or expired access token",
			},
			"429": {
				description: "Too many manifest requests for the current license",
			},
			"502": {
				description: "No manifest source returned a valid ZIP or a required override could not be prepared",
			},
		},
	};

	async handle(c: AppContext) {
		const license = await requireLauncherLicense(c);
		await enforceManifestsRateLimit(c, license.id);

		const data = await this.getValidatedData<typeof this.schema>();
		const appId = data.query?.appid;
		if (!appId) {
			throw new HTTPException(400, { message: "Missing appid" });
		}

		const clientIp = getClientIp(c);
		try {
			await assertNormalActivationLimit(c, license.id, appId);
		} catch (error) {
			await writeUserActivityLog(c, {
				licenseId: license.id,
				licenseKey: license.licenseKey,
				userName: license.name,
				action: "game_activation_denied",
				status: "denied",
				appId,
				gameName: null,
				ipAddress: clientIp,
				hwid: license.hwid,
				reason: "test_license_normal_activation_limit",
			});
			if ((error as { code?: unknown }).code === TEST_LICENSE_NORMAL_LIMIT_CODE) {
				const message = error instanceof Error
					? error.message
					: "Limite de ativacoes normais da licenca de teste atingido.";
				return c.json({
					success: false,
					error: message,
					code: TEST_LICENSE_NORMAL_LIMIT_CODE,
				}, 403);
			}
			throw error;
		}

		const env = c.env as Env & ManifestEnv;
		const override = await getRequiredManifestOverride(env, appId);
		if (override) {
			const prepared = await buildZipResponse(override.bytes, appId, "r2-override");
			await writeUserActivityLog(c, {
				licenseId: license.id,
				licenseKey: license.licenseKey,
				userName: license.name,
				action: "game_activation_success",
				status: "success",
				appId,
				gameName: null,
				ipAddress: clientIp,
				hwid: license.hwid,
				metadata: { source: "r2-override" },
			});
			logSelectedManifestSource(appId, "r2-override");
			queueGameImageInBackground(c, appId, "activation");
			return prepared;
		}

		const sourceSettings = await getManifestSourceSettings(c);
		const sourceOutcomes: ManifestSourceOutcome[] = [];
		for (const source of createSources(appId, env, sourceSettings.primarySource)) {
			const token = env.HBCP_KEY?.trim() || env.HUBCAP_TOKEN?.trim() || "";
			const { response, outcome } = source.name === "hubcap"
				? await fetchHubcapSource(source, appId, env.merlin_db, token)
				: await fetchSource(source, appId);
			sourceOutcomes.push(outcome);
			if (source.name === "ryu" && outcome.kind === "timeout") observeRyuuManifestTimeout(c);
			if (!response || !response.body) continue;
			let prepared: Response;
			try {
				prepared = await buildZipResponse(response.body, appId, source.name);
			} catch {
				sourceOutcomes[sourceOutcomes.length - 1] = { name: source.name, result: "unavailable", kind: "invalid_zip" };
				console.warn('[manifests] could not normalize manifest ZIP', { appId, source: source.name });
				continue;
			}

			await writeUserActivityLog(c, {
				licenseId: license.id,
				licenseKey: license.licenseKey,
				userName: license.name,
				action: "game_activation_success",
				status: "success",
				appId,
				gameName: null,
				ipAddress: clientIp,
				hwid: license.hwid,
				metadata: { source: source.name },
			});
			logSelectedManifestSource(appId, source.name);
			queueGameImageInBackground(c, appId, "activation");

			return new Response(observeManifestStream(c, prepared.body!, appId, source.name === "ryu"), prepared);
		}

		const allSourcesReportedMissing = sourceOutcomes.length > 0
			&& sourceOutcomes.every((outcome) => outcome.result === "missing");
		const reason = allSourcesReportedMissing ? "manifest_unavailable" : "manifest_sources_unavailable";
		const outcomeSummary = sourceOutcomes.map(({ name, result, kind, status }) => ({ name, result, kind, ...(status ? { status } : {}) }));
		const sourceFailures = outcomeSummary.filter((outcome) => outcome.result === "unavailable");
		// Only the final failed cascade can contribute suspicion. A successful
		// fallback returns above; missing games and ambiguous depot metadata do not.
		if (sourceFailures.length === sourceOutcomes.length && sourceFailures.length > 0 && sourceFailures.every(outcome => outcome.kind === 'timeout' || outcome.kind === 'request_failed' || (outcome.kind === 'http' && (outcome.status === 429 || (outcome.status || 0) >= 500)))) {
			observeManifestFailure(c, appId);
		}
		if (sourceFailures.length > 0) {
			console.warn("[manifests] manifest source failures", { appId, sources: sourceFailures });
		}
		if (reason === "manifest_unavailable") {
			console.info("[manifests] manifest unavailable", { appId, sources: outcomeSummary });
		} else {
			console.warn("[manifests] manifest sources unavailable", { appId, sources: outcomeSummary });
		}

		await writeUserActivityLog(c, {
			licenseId: license.id,
			licenseKey: license.licenseKey,
			userName: license.name,
			action: "game_activation_denied",
			status: "denied",
			appId,
			gameName: null,
			ipAddress: clientIp,
			hwid: license.hwid,
			reason,
		});

		return c.json({
			success: false,
			error: allSourcesReportedMissing
				? "No manifest source has this game"
				: "No manifest source returned a valid ZIP",
			code: reason,
		}, 200);
	}
}
