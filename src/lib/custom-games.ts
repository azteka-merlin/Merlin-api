import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppBindings, AppContext } from "../types";
import { requireAdminSession } from "./admin-security";
import { requireGoldLauncherLicense } from "./launcher-auth";
import { beginGameUploadFinalization, completeGameMultipart, finishGameUploadFinalization,
  registerGameUploadSessionRoutes } from "./custom-game-upload-sessions";
import { metadataFromRow, readCustomGameMetadata, type MetadataRow } from "./custom-game-metadata";
import { ensureGameVersion, gameVersionInsertStatement, getLegacyGamePackage, resolveGamePackage,
  registerGameVersionRoutes, findGameVersion, cleanupRetiredGameVersions } from "./custom-game-versions";
import { completedIntegrityJobMatchesSource, registerCustomGameIntegrityRoutes, enqueueGameIntegrity, getIntegrityManifest,
  ensureShardedIntegrityBaseline, integrityManifestKey, integrityJobKey, integrityJobId, readJob, writeJob } from "./custom-game-integrity";
import { consumeCloudflareIntegrityBatch, type IntegrityQueueMessage } from "./custom-game-cloudflare-indexer";
import { folderManifestObjectKeys, putImmutableFolderManifest, referencedGameFileKeys } from "./custom-game-package-lifecycle";
import { readShardedFolderIndex, streamShardedFolderManifest } from "./custom-game-sharded-download";
import { MAX_FOLDER_GAME_FILES, MAX_FOLDER_MANIFEST_BYTES } from './custom-game-limits';

const PART_SIZE = 64 * 1024 * 1024;
const MAX_ARCHIVE_SIZE = 100 * 1024 * 1024 * 1024;
const MAX_ARCHIVE_PARTS = Math.ceil(MAX_ARCHIVE_SIZE / PART_SIZE);
const MAX_GAME_SIZE = Number.MAX_SAFE_INTEGER;
const MAX_GAME_FILE_SIZE = 5 * 1024 ** 4 - 5 * 1024 ** 3;
const MAX_GAME_FILES = MAX_FOLDER_GAME_FILES;
const MAX_GAME_BUNDLES = 2500;
const MAX_NEW_BUNDLE_SIZE = 200 * 1024 * 1024;
const MAX_BUNDLE_MEMBER_SIZE = 200 * 1024 * 1024;
const MAX_DIRECT_FILE_SIZE = 32 * 1024 * 1024;
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
// The legacy Admin endpoint submits every folder entry in one JSON body.
// Keep it available for small uploads, but never let a stale panel recreate
// the large single-request Worker memory spike. New folders use metadata batches.
const MAX_LEGACY_FOLDER_COMPLETE_BYTES = 4 * 1024 * 1024;
const MAX_RANGE_SIZE = 64 * 1024 * 1024;
const MAX_FOLDER_RANGE_SIZE = 256 * 1024 * 1024;
const MAX_FOLDER_MANIFEST_SIZE = MAX_FOLDER_MANIFEST_BYTES;
const UUID = "[0-9a-f-]{36}";
const GAME_ID_PATTERN = new RegExp(`^${UUID}$`);
const ARCHIVE_KEY_PATTERN = new RegExp(`^(?:archives/${UUID}|${UUID}/archives/${UUID})\\.zip$`);
const MANIFEST_KEY_PATTERN = new RegExp(`^(?:manifests/${UUID}|${UUID}/manifests/${UUID})\\.json$`);
const GAME_FILE_KEY_PATTERN = new RegExp(`^(?:game-files/${UUID}|${UUID}/files/${UUID})$`);
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const DRAFT_KEY_PATTERN = /^draft\/[0-9a-f-]{36}$/;
const FOLDER_MANIFEST_CACHE_MS = 60_000;
const FOLDER_MANIFEST_CACHE_SIZE = 4;
const FOLDER_MANIFEST_CACHE_FILES = 100_000;
const folderManifestCache = new Map<string, { expiresAt: number; fileCount: number; manifest: FolderManifest }>();

export function validFolderFileCount(files: unknown): files is unknown[] {
  return Array.isArray(files) && files.length >= 1 && files.length <= MAX_GAME_FILES;
}

export type GameRow = MetadataRow & {
  id: string; name: string; install_name: string; admin_note: string; admin_notes_json: string;
  image_key: string; image_position_x: number; image_position_y: number; image_zoom: number;
  archive_key: string; archive_size: number; executable_path: string | null;
  package_type?: "zip" | "folder";
  deleted_at?: string | null;
  storage_revision?: number;
  published: number; created_at: string; updated_at: string;
  pending_archive_key?: string | null; pending_source_etag?: string | null;
  pending_data_json?: string | null; pending_base_archive_key?: string | null; pending_created_at?: string | null;
  access_license_ids_json?: string | null;
};

type FolderFile = { id: string; path: string; key: string; sizeBytes: number; etag?: string; sha256?: string };
type BundleMember = { path: string; sizeBytes: number; sha256: string };
type FolderBundle = { id: string; key: string; sizeBytes: number; sha256: string; etag?: string; files: BundleMember[] };
export type FolderManifest = { version: 1 | 2 | 3; files: FolderFile[]; bundles?: FolderBundle[]; totalSizeBytes: number };

function fail(message: string, status: 400 | 404 | 409 | 413 = 400): never {
  throw new HTTPException(status, { message });
}

async function readLegacyFolderCompleteBody(c: AppContext) {
  const declared = c.req.header("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_LEGACY_FOLDER_COMPLETE_BYTES)) {
    fail("Este painel enviou um manifesto grande demais em uma única solicitação. Atualize o Admin para continuar com lotes.", 413);
  }
  const body = c.req.raw.body;
  if (!body) fail("Manifesto de pasta obrigatório.");
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_LEGACY_FOLDER_COMPLETE_BYTES) {
        await reader.cancel().catch(() => {});
        fail("Este painel enviou um manifesto grande demais em uma única solicitação. Atualize o Admin para continuar com lotes.", 413);
      }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { fail("Manifesto de pasta inválido."); }
}

function validPackageKey(value: unknown, packageType: "zip" | "folder"): string {
  const key = String(value || "");
  if (packageType === "zip" ? !ARCHIVE_KEY_PATTERN.test(key) : !MANIFEST_KEY_PATTERN.test(key)) {
    fail("Pacote do jogo inválido.");
  }
  return key;
}

function validGameFileKey(value: unknown): string {
  const key = String(value || "");
  if (!GAME_FILE_KEY_PATTERN.test(key)) fail("Arquivo do jogo inválido.");
  return key;
}

function validGameId(value: unknown): string {
  const id = String(value || "");
  if (!GAME_ID_PATTERN.test(id)) fail("Identificador do jogo inválido.");
  return id;
}

export function belongsToGame(key: string, gameId: string): boolean {
  return !GAME_ID_PATTERN.test(key.slice(0, 36)) || key.startsWith(`${gameId}/`);
}

export function validateGameFilePath(value: unknown): string {
  const path = String(value || "").replace(/\\/g, "/");
  const parts = path.split("/");
  if (!path || path.length > 500 || path.startsWith("/") || parts.length > 32 ||
      parts.some(part => !part || part === "." || part === ".." || /[<>:"|?*\x00-\x1f]/.test(part) ||
        /[. ]$/.test(part) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part)) ||
      parts.some(part => part.toLowerCase() === ".merlin-install.json")) fail("O pacote contém um caminho de arquivo inválido.");
  return parts.join("/");
}

export function validateSha256(value: unknown): string {
  const checksum = String(value || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(checksum)) fail("Hash SHA-256 de arquivo inválido.");
  return checksum;
}

// Sorted adjacency alone misses conflicts such as `a`, `a-b`, `a/file`.
// Binary-search each parent in the sorted paths without building another Set
// containing hundreds of thousands of strings.
export function validateSortedFolderPaths(paths: string[], messages: { duplicate: string; conflict: string }): void {
  paths.sort();
  for (let index = 0; index < paths.length; index++) {
    const path = paths[index]!;
    if (index && path === paths[index - 1]) fail(messages.duplicate);
    for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
      const parent = path.slice(0, slash);
      let low = 0; let high = paths.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (paths[middle]! < parent) low = middle + 1; else high = middle;
      }
      if (paths[low] === parent) fail(messages.conflict);
    }
  }
}

async function loadFolderManifest(c: AppContext, key: string): Promise<FolderManifest> {
  const cached = folderManifestCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.manifest;
  if (cached) folderManifestCache.delete(key);
  const object = await c.env.CUSTOM_GAMES.get(key);
  if (!object) fail("Manifesto do jogo não encontrado.", 404);
  if (object.size > MAX_FOLDER_MANIFEST_SIZE) fail("Manifesto do jogo inválido.");
  if (object.size > 8 * 1024 * 1024) folderManifestCache.clear();
  let manifest: FolderManifest;
  try { manifest = await object.json<FolderManifest>(); }
  catch { fail("Manifesto do jogo inválido."); }
  if (!manifest || ![1, 2, 3].includes(manifest.version) || !Array.isArray(manifest.files) ||
      (manifest.version === 3 ? !Array.isArray(manifest.bundles) : Boolean(manifest.bundles)) ||
      (manifest.bundles?.length || 0) > MAX_GAME_BUNDLES) fail("Manifesto do jogo inválido.");
  const memberCount = manifest.files.length + (manifest.bundles || []).reduce((sum, bundle) =>
    sum + (Array.isArray(bundle?.files) ? bundle.files.length : 0), 0);
  if (memberCount < 1 || memberCount > MAX_GAME_FILES) fail("Manifesto do jogo inválido.");
  let totalSizeBytes = 0;
  const paths: string[] = [];
  for (const file of manifest.files) {
    file.path = validateGameFilePath(file.path);
    file.key = validGameFileKey(file.key);
    if (!/^[0-9a-f-]{36}$/i.test(file.id) || !Number.isSafeInteger(file.sizeBytes) ||
        file.sizeBytes < 0 || file.sizeBytes > MAX_GAME_FILE_SIZE) fail("Manifesto do jogo inválido.");
    if (manifest.version !== 1 && file.sha256 == null) fail("Manifesto do jogo inválido.");
    if (file.sha256 != null) file.sha256 = validateSha256(file.sha256);
    if (file.sizeBytes === 0 && file.sha256 !== EMPTY_SHA256) fail("Manifesto do jogo inválido.");
    const normalized = file.path.toLocaleLowerCase("en-US");
    paths.push(normalized);
    totalSizeBytes += file.sizeBytes;
  }
  const objectIds = new Set<string>();
  for (const file of manifest.files) objectIds.add(file.id.toLowerCase());
  for (const bundle of manifest.bundles || []) {
    if (!bundle || typeof bundle !== "object") fail("Manifesto do jogo inválido.");
    bundle.key = validGameFileKey(bundle.key);
    if (!bundle.key.startsWith(`${key.slice(0, 36)}/files/`) ||
        !GAME_ID_PATTERN.test(bundle.id) || bundle.id.toLowerCase() !== bundle.key.slice(-36).toLowerCase() ||
        objectIds.has(bundle.id.toLowerCase()) || !Number.isSafeInteger(bundle.sizeBytes) ||
        bundle.sizeBytes < 1 || bundle.sizeBytes > 1024 ** 3 ||
        !Array.isArray(bundle.files) || bundle.files.length < 1 || bundle.files.length > 3000) fail("Manifesto do jogo inválido.");
    objectIds.add(bundle.id.toLowerCase());
    bundle.sha256 = validateSha256(bundle.sha256);
    for (const member of bundle.files) {
      member.path = validateGameFilePath(member.path);
      member.sha256 = validateSha256(member.sha256);
      if (!Number.isSafeInteger(member.sizeBytes) || member.sizeBytes < 0 || member.sizeBytes > MAX_BUNDLE_MEMBER_SIZE ||
          (member.sizeBytes === 0 && member.sha256 !== EMPTY_SHA256)) fail("Manifesto do jogo inválido.");
      const normalized = member.path.toLocaleLowerCase("en-US");
      paths.push(normalized);
      totalSizeBytes += member.sizeBytes;
    }
  }
  validateSortedFolderPaths(paths, { duplicate: "Manifesto contém caminhos duplicados.",
    conflict: "Manifesto contém conflito entre arquivo e pasta." });
  if (totalSizeBytes < 1 || totalSizeBytes > MAX_GAME_SIZE || manifest.totalSizeBytes !== totalSizeBytes) fail("Tamanho do manifesto inválido.");
  const validated: FolderManifest = { version: manifest.version, files: manifest.files,
    ...(manifest.bundles ? { bundles: manifest.bundles } : {}), totalSizeBytes };
  // Large folders remain supported without retaining several expanded copies
  // between requests in the Workers isolate.
  if (memberCount > FOLDER_MANIFEST_CACHE_FILES) return validated;
  while (folderManifestCache.size >= FOLDER_MANIFEST_CACHE_SIZE ||
    [...folderManifestCache.values()].reduce((total,entry)=>total+entry.fileCount,0)+memberCount>FOLDER_MANIFEST_CACHE_FILES) {
    const oldest = folderManifestCache.keys().next().value;
    if (oldest) folderManifestCache.delete(oldest);
  }
  folderManifestCache.set(key, { expiresAt: Date.now() + FOLDER_MANIFEST_CACHE_MS, fileCount:memberCount, manifest: validated });
  return validated;
}

async function mapConcurrent<T, R>(items: T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await mapper(items[index]!, index);
    }
  }));
  return results;
}

async function inspectFolderObjects(bucket: R2Bucket, gameId: string,
  objects: { key: string; sizeBytes: number; etag?: string }[]): Promise<void> {
  if (objects.length <= 128) {
    await mapConcurrent(objects, 6, async expected => {
      if (expected.sizeBytes === 0) return;
      const object = await bucket.head(expected.key);
      if (!object || object.size !== expected.sizeBytes || (expected.etag && expected.etag !== object.etag)) {
        fail("Um ou mais arquivos enviados estão incompletos.", 409);
      }
      expected.etag = object.etag;
    });
    return;
  }
  // Sort the caller-owned references and compare them to the ordered R2 listing.
  // Keeping one array of R2Object results for every file can exceed Worker memory.
  objects.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  let expectedIndex = 0;
  while (expectedIndex < objects.length && objects[expectedIndex]!.sizeBytes === 0) expectedIndex++;
  let cursor: string | undefined;
  for (let pageNumber = 0; expectedIndex < objects.length && pageNumber < 1000; pageNumber++) {
    const page = await bucket.list({ prefix: `${gameId}/files/`, limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const object of page.objects) {
      while (expectedIndex < objects.length && objects[expectedIndex]!.key < object.key) {
        if (objects[expectedIndex]!.sizeBytes !== 0) fail("Um ou mais arquivos enviados estão incompletos.", 409);
        expectedIndex++;
      }
      const expected = objects[expectedIndex];
      if (expected?.key === object.key) {
        if (expected.sizeBytes !== object.size || (expected.etag && expected.etag !== object.etag)) {
          fail("Um ou mais arquivos enviados estão incompletos.", 409);
        }
        expected.etag = object.etag;
        expectedIndex++;
        while (expectedIndex < objects.length && objects[expectedIndex]!.sizeBytes === 0) expectedIndex++;
      }
    }
    if (!page.truncated) break;
    if (!page.cursor || page.cursor === cursor) fail("Não foi possível concluir a conferência dos arquivos.", 409);
    cursor = page.cursor;
  }
  while (expectedIndex < objects.length && objects[expectedIndex]!.sizeBytes === 0) expectedIndex++;
  if (expectedIndex < objects.length) fail("Um ou mais arquivos enviados estão incompletos.", 409);
}

async function deletePackage(c: AppContext, packageType: "zip" | "folder", key: string, maxManifestBytes?: number) {
  if (!key || DRAFT_KEY_PATTERN.test(key)) return;
  if (packageType === "zip") return c.env.CUSTOM_GAMES.delete(key);
  const sharded = await readShardedFolderIndex(c.env, key);
  if (sharded) {
    const keys = Object.values(sharded.objects).map(ref => ref.key);
    const shared = await referencedGameFileKeys(c.env, keys, { excludingManifestKey: key, maxManifestBytes });
    const unique = keys.filter(member => !shared.has(member));
    for (let index = 0; index < unique.length; index += 1000) await c.env.CUSTOM_GAMES.delete(unique.slice(index, index + 1000));
    for (let index = 0; index < sharded.parts.length; index += 1000) {
      await c.env.CUSTOM_GAMES.delete(sharded.parts.slice(index, index + 1000).map(part => part.key));
    }
    await c.env.CUSTOM_GAMES.delete(key);
    return;
  }
  const object = await c.env.CUSTOM_GAMES.get(key);
  if (!object) return;
  if (maxManifestBytes !== undefined && object.size > maxManifestBytes) fail("Manifesto legado grande demais para a limpeza automática; os arquivos foram preservados.", 409);
  let manifest: FolderManifest | null = null;
  try {
    manifest = await object.json<FolderManifest>();
  } catch { /* Delete the manifest even if its contents are malformed. */ }
  if (manifest) {
    const keys = folderManifestObjectKeys(manifest);
    const shared = await referencedGameFileKeys(c.env, keys, { excludingManifestKey: key, maxManifestBytes });
    const unique = keys.filter(member => !shared.has(member));
    const batches = Array.from({ length: Math.ceil(unique.length / 1000) }, (_, index) =>
      unique.slice(index * 1000, (index + 1) * 1000));
    await mapConcurrent(batches, 6, batch => c.env.CUSTOM_GAMES.delete(batch));
  }
  await c.env.CUSTOM_GAMES.delete(key);
}

export function validateInstallName(name: string): string {
  const safe = name.normalize("NFKC").replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ").replace(/[. ]+$/g, "").trim().slice(0, 90).replace(/[. ]+$/g, "");
  if (!safe || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(safe)) fail("Nome inválido para a pasta do jogo.");
  return safe;
}

export function validateExecutable(value: string): string | null {
  const raw = value.trim().replace(/\\/g, "/");
  if (!raw) return null;
  const parts = raw.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[<>:"|?*\x00-\x1f]/.test(part)) ||
      !/\.exe$/i.test(raw) || raw.length > 300) fail("Informe um executável .exe relativo à pasta do jogo.");
  return raw;
}

function mapGame(row: GameRow) {
  let notes: Record<string, string> = {};
  try { notes = JSON.parse(row.admin_notes_json || "{}"); } catch { /* Legacy or malformed optional translations. */ }
  return {
    ...metadataFromRow(row),
    id: row.id, name: row.name, installName: row.install_name, adminNote: row.admin_note,
    adminNotes: notes,
    imageUrl: row.image_key ? `/api/custom-games/${row.id}/image?v=${encodeURIComponent(row.image_key)}` : "",
    imageVersion: row.image_key,
    imagePositionX: row.image_position_x, imagePositionY: row.image_position_y, imageZoom: row.image_zoom,
    archiveKey: DRAFT_KEY_PATTERN.test(row.archive_key) ? "" : row.archive_key, archiveSize: row.archive_size,
    packageType: row.package_type || "zip",
    executablePath: row.executable_path, published: Boolean(row.published),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function readGameAccessLicenseIds(value: unknown): number[] | null {
  if (value == null || value === "") return [];
  try {
    const parsed = JSON.parse(String(value));
    if (!Array.isArray(parsed) || parsed.some(id => !Number.isSafeInteger(id) || id <= 0) ||
        new Set(parsed).size !== parsed.length) return null;
    return parsed as number[];
  } catch { return null; }
}

function mapAdminGame(row: GameRow) {
  const accessLicenseIds = readGameAccessLicenseIds(row.access_license_ids_json);
  return { ...mapGame(row),
    accessMode: accessLicenseIds === null || accessLicenseIds.length ? "selected" : "all",
    accessLicenseIds: accessLicenseIds || [] };
}

function gameAvailableToLicense(row: GameRow, licenseId: number): boolean {
  const allowlist = readGameAccessLicenseIds(row.access_license_ids_json);
  return allowlist !== null && (allowlist.length === 0 || allowlist.includes(licenseId));
}

function requireGameLicenseAccess(row: GameRow, licenseId: number): void {
  if (!gameAvailableToLicense(row, licenseId)) fail("Jogo não encontrado.", 404);
}

async function requireGameLicenseAccessById(c: AppContext, gameId: string, licenseId: number): Promise<void> {
  const row = await c.env.merlin_db.prepare("SELECT id,access_license_ids_json FROM custom_games WHERE id=? LIMIT 1")
    .bind(gameId).first<GameRow>();
  if (!row) fail("Jogo não encontrado.", 404);
  requireGameLicenseAccess(row, licenseId);
}

async function findGame(c: AppContext, id: string) {
  return c.env.merlin_db.prepare("SELECT * FROM custom_games WHERE id = ? LIMIT 1")
    .bind(id).first<GameRow>();
}

async function queuePublishedIntegrity(c: AppContext, game: ReturnType<typeof packageSnapshot>) {
  try { await enqueueGameIntegrity(c, { id: game.id, archive_key: game.archiveKey,
    archive_size: game.archiveSize, package_type: game.packageType }, integrityDependencies); }
  catch { console.warn("[CustomGamesIntegrity] enqueue-deferred", { gameId: game.id }); }
}

async function publishBatch(c: AppContext, statements: D1PreparedStatement[]) {
  try { return await c.env.merlin_db.batch(statements); }
  catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("custom_game_deleted")) fail("Este jogo foi removido enquanto você editava.", 404);
    if (message.includes("custom_game_version_unavailable")) fail("Este pacote já entrou na limpeza. Envie a versão novamente.", 409);
    if (message.includes("custom_game_storage_changed")) fail("O armazenamento deste jogo mudou durante a publicação. Atualize a página e tente novamente.", 409);
    if (message.includes("custom_game_pending_changed")) fail("O ZIP pendente mudou ou já foi publicado. Atualize a página e tente novamente.", 409);
    throw error;
  }
}

function packageSnapshot(id: string, data: { archiveKey: string; packageType: "zip" | "folder"; archiveSize: number;
  executablePath: string | null; origin: "native" | "port"; protectedPaths: string[] }) {
  return { id, archiveKey: data.archiveKey, packageType: data.packageType, archiveSize: data.archiveSize,
    executablePath: data.executablePath, origin: data.origin, protectedPaths: data.protectedPaths };
}

const integrityDependencies = {
  assertLicenseAccess: requireGameLicenseAccessById,
  findGame, loadFolderManifest, validateGameFilePath, validateSha256,
  async resolveIntegrityPackage(c: AppContext, game: GameRow, archiveKey: string) {
    if (!archiveKey || archiveKey === game.archive_key) return game;
    const version = await findGameVersion(c.env, game.id, archiveKey);
    if (!version) throw Object.assign(new HTTPException(409, { message: "A versão instalada não está disponível para verificação." }), { code: "package_changed" });
    return { ...game, archive_key: version.archiveKey, package_type: version.packageType,
      archive_size: version.archiveSize, executable_path: version.executablePath };
  },
  async isPackageAvailable(c: AppContext, gameId: string, archiveKey: string) {
    const game = await findGame(c, gameId);
    const version = await findGameVersion(c.env, gameId, archiveKey);
    if (game?.archive_key === archiveKey && !game.deleted_at && !version) return true;
    if (version) return ["active", "retired"].includes(version.status);
    // Newly uploaded ZIPs are indexed before they become a published version.
    // The key is scoped to the game and the index job pins its R2 ETag.
    if (!ARCHIVE_KEY_PATTERN.test(archiveKey) || !archiveKey.startsWith(`${gameId}/`) || game?.deleted_at) return false;
    return Boolean(await c.env.CUSTOM_GAMES.head(archiveKey));
  },
};

export async function consumeCustomGameIndexQueue(batch: MessageBatch<IntegrityQueueMessage>, env: AppBindings) {
  return consumeCloudflareIntegrityBatch(batch, env, integrityDependencies);
}

export async function cleanupCustomGamePackages(env: AppBindings) {
  const c = { env } as AppContext;
  return cleanupRetiredGameVersions(env, async version => deletePackage(c, version.packageType, version.archiveKey, 2 * 1024 * 1024), {
    canDelete: async version => {
      // A legacy JSON document can expand several times beyond its stored size.
      // Never load it into the same 128 MiB invocation as billing notifications.
      const baselineKey = await integrityManifestKey(version.id, version.archiveKey);
      const [sourceHead, baselineHead] = await Promise.all([
        version.packageType === "folder" ? env.CUSTOM_GAMES.head(version.archiveKey) : null,
        env.CUSTOM_GAMES.head(baselineKey),
      ]);
      if ([sourceHead, baselineHead].some(object => object && object.size > 2 * 1024 * 1024)) {
        console.warn("[CustomGamesVersions] large-legacy-cleanup-deferred", { gameId: version.id });
        return false;
      }
      const jobObject = await env.CUSTOM_GAMES.get(await integrityJobKey(env, version.id, version.archiveKey));
      if (jobObject) {
        const job = await jobObject.json<{ status: string }>();
        if (["queued", "processing"].includes(job.status)) return false;
      }
      const snapshot = { id: version.id, archive_key: version.archiveKey, package_type: version.packageType,
        archive_size: version.archiveSize, published: 1 };
      if (version.packageType === "folder") {
        const sharded = await readShardedFolderIndex(env, version.archiveKey);
        const keys = sharded ? Object.values(sharded.objects).map(ref => ref.key)
          : folderManifestObjectKeys(await loadFolderManifest(c, version.archiveKey));
        // Validate references before claiming the version: a deferred legacy
        // manifest must not leave a healthy package in the deleting state.
        try { await referencedGameFileKeys(env, keys, {excludingManifestKey:version.archiveKey,maxManifestBytes:2*1024*1024}); }
        catch (error) {
          if (error instanceof HTTPException && error.message.includes("legado grande")) return false;
          throw error;
        }
        if (sharded) return ensureShardedIntegrityBaseline(env, snapshot);
      }
      // Keep the small integrity baseline after removing obsolete download objects.
      return Boolean(await getIntegrityManifest(c, snapshot, integrityDependencies));
    },
  });
}

function readNumber(value: string | File | null, fallback: number, min: number, max: number): number {
  const number = value === null ? fallback : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) fail("Enquadramento de imagem inválido.");
  return number;
}

export async function readGameForm(c: AppContext, id: string, prior?: GameRow | null,
  { allowPendingZip = false }: { allowPendingZip?: boolean } = {}) {
  const form = await c.req.formData();
  const metadata = readCustomGameMetadata(form, prior, validateGameFilePath);
  const published = form.get("published") === "true";
  const name = String(form.get("name") || "").trim();
  if ((published && !name) || name.length > 120) fail("Informe um nome de até 120 caracteres.");
  const installName = published ? validateInstallName(name) : `draft-${id}`;
  const note = String(form.get("adminNote") || "").trim();
  if (note.length > 5000) fail("A anotação deve ter até 5.000 caracteres.");
  let notes: Record<string, string>;
  try { notes = JSON.parse(String(form.get("adminNotes") || "{}")); }
  catch { fail("Traduções da anotação inválidas."); }
  if (!notes || typeof notes !== "object" || Array.isArray(notes) ||
      Object.entries(notes).some(([language, text]) => !["en", "es", "fr", "de"].includes(language) ||
        typeof text !== "string" || text.length > 5000)) fail("Traduções da anotação inválidas.");
  notes = Object.fromEntries(Object.entries(notes).map(([language, text]) => [language, text.trim()]));
  if (form.get("published") === "true" && (note || Object.values(notes).some(Boolean)) &&
      (!note || ["en", "es", "fr", "de"].some(language => !notes[language]))) {
    fail("Traduza a anotação para os quatro idiomas antes de publicar.");
  }
  const executablePath = validateExecutable(String(form.get("executablePath") || ""));
  const imagePositionX = readNumber(form.get("imagePositionX"), 50, 0, 100);
  const imagePositionY = readNumber(form.get("imagePositionY"), 50, 0, 100);
  const imageZoom = readNumber(form.get("imageZoom"), 1, 1, 4);
  let accessMode: "all" | "selected";
  let accessLicenseIds: number[];
  const submittedAccessMode = form.get("accessMode");
  const submittedAccessLicenseIds = form.get("accessLicenseIds");
  if (submittedAccessMode === null && submittedAccessLicenseIds === null) {
    const existing = prior ? readGameAccessLicenseIds(prior.access_license_ids_json) : [];
    if (existing === null) fail("Não foi possível ler as licenças vinculadas a este jogo. Revise o acesso antes de salvar.");
    accessLicenseIds = existing;
    accessMode = existing.length ? "selected" : "all";
  } else {
    accessMode = String(submittedAccessMode || "all") as "all" | "selected";
    if (accessMode !== "all" && accessMode !== "selected") fail("Modo de acesso do jogo inválido.");
    try { accessLicenseIds = JSON.parse(String(submittedAccessLicenseIds || "[]")); }
    catch { fail("A lista de licenças do jogo é inválida."); }
    if (!Array.isArray(accessLicenseIds) || accessLicenseIds.some(id => !Number.isSafeInteger(id) || id <= 0) ||
        new Set(accessLicenseIds).size !== accessLicenseIds.length ||
        (accessMode === "selected" && accessLicenseIds.length === 0) ||
        (accessMode === "all" && accessLicenseIds.length > 0)) {
      fail(accessMode === "selected" && Array.isArray(accessLicenseIds) && accessLicenseIds.length === 0
        ? "Selecione pelo menos uma licença para restringir o acesso."
        : "A lista de licenças do jogo é inválida.");
    }
    for (let offset = 0; offset < accessLicenseIds.length; offset += 80) {
      const batch = accessLicenseIds.slice(offset, offset + 80);
      const placeholders = batch.map(() => "?").join(",");
      const found = await c.env.merlin_db.prepare(`SELECT id FROM licenses WHERE id IN (${placeholders})`)
        .bind(...batch).all<{ id: number }>();
      if ((found.results || []).length !== batch.length) fail("Uma ou mais licenças selecionadas não existem.");
    }
  }
  const packageType = String(form.get("packageType") || prior?.package_type || "zip") as "zip" | "folder";
  if (packageType !== "zip" && packageType !== "folder") fail("Formato de jogo inválido.");
  const suppliedKey = String(form.get("archiveKey") || "");
  const archiveKey = suppliedKey ? validPackageKey(suppliedKey, packageType) : `draft/${id}`;
  if (suppliedKey && !belongsToGame(archiveKey, id)) fail("O pacote pertence a outro jogo.");
  if (suppliedKey && !suppliedKey.startsWith(`${id}/`) && suppliedKey !== prior?.archive_key) {
    const ownVersion = await findGameVersion(c.env, id, suppliedKey);
    if (!ownVersion) fail("Este pacote legado não pertence a este jogo. Faça um novo envio.");
  }
  let archiveSize = 0;
  if (suppliedKey) {
    if (packageType === "zip") {
      const archive = await c.env.CUSTOM_GAMES.head(archiveKey);
      if (!archive || !archive.size || archive.size > MAX_ARCHIVE_SIZE) fail("Envie um ZIP válido antes de salvar.");
      archiveSize = archive.size;
      // A public ZIP must already have its per-file hashes and byte offsets.
      // Keep the currently published package untouched while a replacement is indexed.
      if (published && !allowPendingZip && (!prior?.published || prior.archive_key !== archiveKey || prior.package_type !== "zip")) {
        const manifest = await getIntegrityManifest(c, { id, archive_key: archiveKey,
          archive_size: archiveSize, package_type: "zip" }, integrityDependencies);
        if (!manifest || manifest.sourceEtag !== archive.etag || manifest.sourceSize !== archive.size) {
          fail("O ZIP ainda está sendo indexado. Aguarde a conclusão antes de publicar.", 409);
        }
      }
    } else {
      const sharded = await readShardedFolderIndex(c.env, archiveKey);
      if (sharded) {
        archiveSize = sharded.totalSizeBytes;
        // The v4 finalizer already checked every completed R2 object while
        // creating its immutable parts. Avoid repeating hundreds of HEADs or
        // listing the full game prefix while the admin saves the draft.
      } else {
        const manifest = await loadFolderManifest(c, archiveKey);
        archiveSize = manifest.totalSizeBytes;
        if (archiveKey !== prior?.archive_key) {
          const objects = [...manifest.files, ...(manifest.bundles || [])];
          await inspectFolderObjects(c.env.CUSTOM_GAMES, id, objects);
        }
      }
    }
  } else if (published) fail("Envie o pacote do jogo antes de publicar.");
  const image = form.get("image");
  let imageKey = prior?.image_key || "";
  if (image instanceof File && image.size) {
    if (image.size > MAX_IMAGE_SIZE) fail("A imagem deve ter até 8 MB.");
    const mime = image.type.toLowerCase();
    if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) fail("Use PNG, JPG ou WebP.");
    const bytes = new Uint8Array(await image.arrayBuffer());
    const isPng = mime === "image/png" && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isJpeg = mime === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8;
    const isWebp = mime === "image/webp" && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
    if (!isPng && !isJpeg && !isWebp) fail("O arquivo de imagem não corresponde ao formato declarado.");
    imageKey = `${id}/images/${crypto.randomUUID()}.${mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg"}`;
    await c.env.CUSTOM_GAMES.put(imageKey, bytes, { httpMetadata: { contentType: mime, cacheControl: "public, max-age=86400" } });
  }
  if (published && !imageKey) fail("Selecione uma imagem do jogo antes de publicar.");
  return {
    ...metadata,
    name, installName, note, notes: JSON.stringify(notes), executablePath, packageType, archiveKey, archiveSize, imageKey,
    imagePositionX, imagePositionY, imageZoom, accessMode, accessLicenseIds,
    published: published ? 1 : 0,
  };
}

type GameFormData = Awaited<ReturnType<typeof readGameForm>>;

function pendingGameData(row: GameRow): GameFormData | null {
  if (!row.pending_archive_key || !row.pending_data_json) return null;
  try {
    const data = JSON.parse(row.pending_data_json) as GameFormData;
    if (data?.archiveKey !== row.pending_archive_key || data.packageType !== "zip") return null;
    if (!Array.isArray(data.accessLicenseIds)) {
      const ids = readGameAccessLicenseIds(row.access_license_ids_json);
      if (ids === null) return null;
      data.accessLicenseIds = ids;
      data.accessMode = ids.length ? "selected" : "all";
    }
    return data;
  } catch { return null; }
}

async function pendingGameStatus(c: AppContext, row: GameRow) {
  const data = pendingGameData(row);
  if (!data) return null;
  const [source, sidecar, job] = await Promise.all([
    c.env.CUSTOM_GAMES.head(data.archiveKey),
    c.env.CUSTOM_GAMES.head(await integrityManifestKey(row.id, data.archiveKey)),
    readJob(c.env, await integrityJobId(row.id, data.archiveKey)),
  ]);
  const sourceMatches = Boolean(source && source.etag === row.pending_source_etag && source.size === data.archiveSize);
  const completedJobMatches = completedIntegrityJobMatchesSource(job?.job, row.id, data.archiveKey,
    row.pending_source_etag || "", data.archiveSize);
  const ready = sourceMatches && Boolean(sidecar) &&
    (sidecar?.customMetadata?.sourceEtag === row.pending_source_etag || completedJobMatches);
  const indexStatus = ready ? "ready" : !sourceMatches ? "failed"
    : job?.job.status === "failed" || job?.job.status === "cancelled" ? "failed"
      : job?.job.status === "processing" ? "processing" : "queued";
  let notes: Record<string, string> = {};
  try { notes = JSON.parse(data.notes || "{}"); } catch { /* Keep the form editable. */ }
  return { archiveKey: data.archiveKey, archiveSize: data.archiveSize, name: data.name, adminNote: data.note,
    adminNotes: notes, executablePath: data.executablePath, imageKey: data.imageKey,
    imageVersion: data.imageKey, imagePositionX: data.imagePositionX, imagePositionY: data.imagePositionY,
    imageZoom: data.imageZoom, origin: data.origin, protectedPaths: data.protectedPaths,
    accessMode: data.accessMode, accessLicenseIds: data.accessLicenseIds,
    publishRequested: Boolean(data.published),
    indexStatus, error: indexStatus === "failed" ? job?.job.error || "O ZIP enviado não está disponível." : null,
    processedBytes: job?.job.processedBytes || 0, totalBytes: job?.job.totalBytes || data.archiveSize,
    processedFiles: job?.job.processedFiles || 0, totalFiles: job?.job.totalFiles || 0,
    createdAt: row.pending_created_at };
}

async function applyGameUpdate(c: AppContext, prior: GameRow, data: GameFormData, clearPending = false) {
  const changed = prior.archive_key !== data.archiveKey || (prior.package_type || "zip") !== data.packageType;
  const pendingReset = clearPending ? ",pending_archive_key=NULL,pending_source_etag=?,pending_data_json=NULL,pending_base_archive_key=NULL,pending_created_at=NULL" : "";
  const statements = [
    ...(!prior.archive_key.startsWith("draft/") ? [gameVersionInsertStatement(c.env, mapGame(prior))] : []),
    ...(!data.archiveKey.startsWith("draft/") ? [gameVersionInsertStatement(c.env, packageSnapshot(prior.id, data))] : []),
    c.env.merlin_db.prepare(`UPDATE custom_games SET name=?,install_name=?,admin_note=?,admin_notes_json=?,image_key=?,
      image_position_x=?,image_position_y=?,image_zoom=?,archive_key=?,archive_size=?,package_type=?,executable_path=?,
      published=?,origin=?,protected_paths_json=?,access_license_ids_json=?,storage_revision=?,updated_at=CURRENT_TIMESTAMP${pendingReset} WHERE id=?`).bind(data.name, data.installName, data.note, data.notes,
      data.imageKey, data.imagePositionX, data.imagePositionY, data.imageZoom, data.archiveKey,
      data.archiveSize, data.packageType, data.executablePath, data.published, data.origin,
      JSON.stringify(data.protectedPaths), JSON.stringify(data.accessLicenseIds),
      prior.storage_revision || 0, ...(clearPending ? [prior.pending_source_etag] : []), prior.id),
    c.env.merlin_db.prepare(`UPDATE custom_game_versions SET executable_path=?,origin=?,protected_paths_json=?,
      status='active',retired_at=NULL,delete_after=NULL WHERE game_id=? AND archive_key=? AND status IN ('active','retired')`).bind(data.executablePath, data.origin,
        JSON.stringify(data.protectedPaths), prior.id, data.archiveKey),
    c.env.merlin_db.prepare(`UPDATE custom_game_versions SET status='retired',retired_at=?,delete_after=? WHERE game_id=? AND archive_key!=? AND status='active'`)
      .bind(new Date().toISOString(), new Date(Date.now() + 86400_000).toISOString(), prior.id, data.archiveKey),
    ...(clearPending ? [c.env.merlin_db.prepare("UPDATE custom_games SET pending_source_etag=NULL WHERE id=? AND archive_key=?")
      .bind(prior.id, data.archiveKey)] : []),
  ];
  await publishBatch(c, statements);
  if (changed && !prior.archive_key.startsWith("draft/")) await queuePublishedIntegrity(c, mapGame(prior));
  if (prior.image_key && prior.image_key !== data.imageKey) await c.env.CUSTOM_GAMES.delete(prior.image_key);
  if (!data.archiveKey.startsWith("draft/")) await queuePublishedIntegrity(c, packageSnapshot(prior.id, data));
}

async function discardStagedZip(c: AppContext, gameId: string, key: string, activeKey: string) {
  if (!key || key === activeKey || !key.startsWith(`${gameId}/archives/`)) return;
  const record = await readJob(c.env, await integrityJobId(gameId, key));
  if (record && ["queued", "processing"].includes(record.job.status)) {
    const cancelled = { ...record.job, status: "cancelled" as const, phase: "cancelled" as const,
      updatedAt: new Date().toISOString() };
    delete cancelled.leaseToken; delete cancelled.leaseExpiresAt;
    await writeJob(c.env, cancelled, record.etag);
  }
  await c.env.CUSTOM_GAMES.delete([key, await integrityManifestKey(gameId, key)]);
}

async function publishStagedZip(c: AppContext, id: string) {
  const prior = await findGame(c, id);
  if (!prior || prior.deleted_at) fail("Jogo não encontrado.", 404);
  const data = pendingGameData(prior);
  if (!data || !data.published) fail("Este jogo não tem ZIP pronto para publicação.", 409);
  if (prior.archive_key !== prior.pending_base_archive_key) {
    fail("O jogo mudou desde o envio do ZIP. Revise a versão pendente.", 409);
  }
  const source = await c.env.CUSTOM_GAMES.head(data.archiveKey);
  if (!source || source.etag !== prior.pending_source_etag || source.size !== data.archiveSize) {
    fail("O ZIP pendente mudou ou não está mais disponível.", 409);
  }
  const manifest = await getIntegrityManifest(c, { id, archive_key: data.archiveKey,
    archive_size: data.archiveSize, package_type: "zip" }, integrityDependencies);
  if (!manifest || manifest.sourceEtag !== source.etag || manifest.sourceSize !== source.size) {
    fail("O ZIP ainda está sendo indexado. Aguarde antes de publicar.", 409);
  }
  if (!data.name || !data.imageKey || !data.installName || !data.archiveKey) {
    fail("Complete o cadastro do jogo antes de publicar.", 409);
  }
  await applyGameUpdate(c, prior, data, true);
  return { id, name: data.name };
}

export const CUSTOM_GAME_DOWNLOAD_PEOPLE_SQL = `SELECT s.license_id, COALESCE(l.name, 'Licença removida') AS name,
  COUNT(*) AS started, SUM(CASE WHEN s.outcome='completed' THEN 1 ELSE 0 END) AS completed,
  MAX(s.created_at) AS last_started
  FROM custom_game_download_sessions s LEFT JOIN licenses l ON l.id=s.license_id
  WHERE s.game_id=? AND s.created_at>=?
  GROUP BY s.license_id,l.name ORDER BY started DESC,last_started DESC,s.license_id ASC LIMIT 51 OFFSET ?`;

export function registerCustomGamesRoutes(app: Hono<{ Bindings: AppBindings }>) {
  registerGameUploadSessionRoutes(app);
  registerGameVersionRoutes(app, { findGame, assertLicenseAccess: requireGameLicenseAccessById });
  registerCustomGameIntegrityRoutes(app, { ...integrityDependencies, assertLicenseAccess: requireGameLicenseAccessById });
  app.get("/panel-api/custom-games/download-ranking", async c => {
    await requireAdminSession(c);
    const requested = Number(c.req.query("days") || 30);
    const days = Number.isInteger(requested) && requested >= 1 && requested <= 3650 ? requested : 30;
    const start = new Date(Date.now() - days * 86400000).toISOString();
    const rows = await c.env.merlin_db.prepare(`SELECT s.game_id, COALESCE(g.name, s.game_id) AS name,
      COUNT(*) AS started, COUNT(DISTINCT s.license_id) AS licenses,
      SUM(CASE WHEN s.outcome='completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN s.outcome='canceled' THEN 1 ELSE 0 END) AS canceled,
      SUM(CASE WHEN s.completed_at IS NOT NULL AND s.outcome IS NULL THEN 1 ELSE 0 END) AS unknown
      FROM custom_game_download_sessions s LEFT JOIN custom_games g ON g.id=s.game_id
      WHERE s.created_at >= ? GROUP BY s.game_id, g.name ORDER BY started DESC, name ASC`).bind(start).all();
    c.header("Cache-Control", "no-store");
    return c.json({ success: true, days, games: rows.results });
  });
  app.get("/panel-api/custom-games/:id/downloads", async c => {
    await requireAdminSession(c);
    const id = validGameId(c.req.param("id"));
    const requested = Number(c.req.query("days") || 30);
    const days = Number.isInteger(requested) && requested >= 1 && requested <= 1095 ? requested : 30;
    const pageValue = Number(c.req.query("page") || 1);
    const page = Number.isInteger(pageValue) && pageValue >= 1 && pageValue <= 10000 ? pageValue : 1;
    const start = new Date(Date.now() - days * 86400000).toISOString();
    const rows = await c.env.merlin_db.prepare(CUSTOM_GAME_DOWNLOAD_PEOPLE_SQL)
      .bind(id, start, (page - 1) * 50).all();
    c.header("Cache-Control", "no-store");
    return c.json({ success: true, page, hasMore: rows.results.length > 50, people: rows.results.slice(0, 50) });
  });
  app.get("/panel-api/custom-games", async c => {
    await requireAdminSession(c);
    const rows = await c.env.merlin_db.prepare("SELECT * FROM custom_games WHERE deleted_at IS NULL ORDER BY created_at DESC").all<GameRow>();
    const games = await mapConcurrent(rows.results, 4, async row => ({ ...mapAdminGame(row),
      ...(row.pending_archive_key ? { pendingPackage: await pendingGameStatus(c, row) } : {}) }));
    return c.json({ success: true, games });
  });

  app.post("/panel-api/custom-games/upload/initiate", async c => {
    await requireAdminSession(c, { mutate: true });
    const body = await c.req.json<{ gameId?: string; filename?: string; sizeBytes?: number; packageType?: "zip" | "folder" }>();
    const gameId = validGameId(body.gameId);
    const size = Number(body.sizeBytes);
    const packageType = body.packageType || "zip";
    const valid = packageType === "zip"
      ? /\.zip$/i.test(String(body.filename || "")) && size <= MAX_ARCHIVE_SIZE
      : packageType === "folder" && size <= MAX_GAME_FILE_SIZE;
    if (!valid || !Number.isSafeInteger(size) || size < 1) {
      fail(packageType === "zip" ? "Selecione um ZIP de até 100 GiB." : "Arquivo do jogo inválido ou acima do limite técnico do R2.");
    }
    const key = packageType === "zip" ? `${gameId}/archives/${crypto.randomUUID()}.zip` : `${gameId}/files/${crypto.randomUUID()}`;
    const upload = await c.env.CUSTOM_GAMES.createMultipartUpload(key, {
      httpMetadata: { contentType: packageType === "zip" ? "application/zip" : "application/octet-stream", cacheControl: "private, no-store" },
    });
    return c.json({ success: true, key, uploadId: upload.uploadId, partSize: PART_SIZE, packageType });
  });

  app.post("/panel-api/custom-games/upload/file", async c => {
    // Every folder can contain thousands of files. Validate the session on
    // each request without rewriting its D1 row for every individual file.
    await requireAdminSession(c, { mutate: true, touch: false });
    const size = Number(c.req.header("content-length"));
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_DIRECT_FILE_SIZE || !c.req.raw.body) {
      fail("Arquivo direto inválido. Use multipart para arquivos acima de 32 MB.");
    }
    const key = validGameFileKey(c.req.query("key"));
    if (c.req.header("x-upload-retry") === "1") {
      // A successful PUT can lose its HTTP response. Only retries need a HEAD.
      const existing = await c.env.CUSTOM_GAMES.head(key);
      if (existing) {
        if (existing.size !== size) fail("A chave de upload já foi usada para outro tamanho.", 409);
        return c.json({ success: true, key, sizeBytes: existing.size, etag: existing.etag });
      }
    }
    const object = await c.env.CUSTOM_GAMES.put(key, c.req.raw.body, {
      onlyIf: new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: "application/octet-stream", cacheControl: "private, no-store" },
    });
    if (!object) fail("A chave de upload já foi usada. Gere outra e tente novamente.", 409);
    if (object.size !== size) {
      await c.env.CUSTOM_GAMES.delete(key);
      fail("O tamanho do arquivo enviado não confere.", 409);
    }
    return c.json({ success: true, key, sizeBytes: object.size, etag: object.etag });
  });

  app.post("/panel-api/custom-games/upload/part", async c => {
    await requireAdminSession(c, { mutate: true, touch: false });
    const key = String(c.req.query("key") || "");
    if (!ARCHIVE_KEY_PATTERN.test(key) && !GAME_FILE_KEY_PATTERN.test(key)) fail("Arquivo de upload inválido.");
    const uploadId = String(c.req.query("uploadId") || "");
    const partNumber = Number(c.req.query("partNumber"));
    const contentLength = Number(c.req.header("content-length"));
    if (!uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_ARCHIVE_PARTS ||
        !Number.isInteger(contentLength) || contentLength < 1 || contentLength > PART_SIZE) fail("Parte de upload inválida.");
    if (!c.req.raw.body) fail("Parte vazia.");
    const upload = c.env.CUSTOM_GAMES.resumeMultipartUpload(key, uploadId);
    const part = await upload.uploadPart(partNumber, c.req.raw.body);
    return c.json({ success: true, partNumber: part.partNumber, etag: part.etag });
  });

  app.post("/panel-api/custom-games/upload/complete", async c => {
    await requireAdminSession(c, { mutate: true });
    const body = await c.req.json<{ key?: string; uploadId?: string; parts?: { partNumber: number; etag: string }[]; sizeBytes?: number }>();
    const key = String(body.key || "");
    const isArchive = ARCHIVE_KEY_PATTERN.test(key);
    if (!isArchive && !GAME_FILE_KEY_PATTERN.test(key)) fail("Arquivo de upload inválido.");
    const sizeBytes = Number(body.sizeBytes);
    const parts = body.parts || [];
    if (!body.uploadId || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > (isArchive ? MAX_ARCHIVE_SIZE : MAX_GAME_FILE_SIZE) ||
        !Array.isArray(parts) || parts.length !== Math.ceil(sizeBytes / PART_SIZE) ||
        parts.some((part, index) => part.partNumber !== index + 1 || typeof part.etag !== "string" ||
          !/^[A-Za-z0-9"_-]{1,128}$/.test(part.etag))) {
      fail("Partes do arquivo inválidas.");
    }
    const object = await completeGameMultipart(c.env.CUSTOM_GAMES, key, body.uploadId, parts, sizeBytes);
    if (isArchive) {
      const gameId = key.split("/")[0]!;
      if (GAME_ID_PATTERN.test(gameId)) {
        await enqueueGameIntegrity(c, { id: gameId, archive_key: key, archive_size: object.size,
          package_type: "zip" }, integrityDependencies);
      }
    }
    return c.json({ success: true, key, sizeBytes, etag: object.etag });
  });

  app.get("/panel-api/custom-games/upload/indexing", async c => {
    await requireAdminSession(c);
    const gameId = validGameId(c.req.query("gameId"));
    const key = String(c.req.query("archiveKey") || "");
    if (!ARCHIVE_KEY_PATTERN.test(key) || !key.startsWith(`${gameId}/`)) fail("ZIP inválido.");
    const record = await readJob(c.env, await integrityJobId(gameId, key));
    if (!record || record.job.archiveKey !== key) fail("Indexação não encontrada.", 404);
    return c.json({ success: true, status: record.job.status, phase: record.job.phase,
      processedBytes: record.job.processedBytes, totalBytes: record.job.totalBytes,
      processedFiles: record.job.processedFiles, totalFiles: record.job.totalFiles,
      error: record.job.status === "failed" ? record.job.error : undefined });
  });

  app.post("/panel-api/custom-games/upload/abort", async c => {
    await requireAdminSession(c, { mutate: true });
    const body = await c.req.json<{ key?: string; uploadId?: string }>();
    const key = String(body.key || "");
    if (!ARCHIVE_KEY_PATTERN.test(key) && !GAME_FILE_KEY_PATTERN.test(key)) fail("Arquivo de upload inválido.");
    if (!body.uploadId) fail("Upload inválido.");
    await c.env.CUSTOM_GAMES.resumeMultipartUpload(key, body.uploadId).abort();
    return c.json({ success: true });
  });

  app.post("/panel-api/custom-games/upload/folder/complete", async c => {
    const admin = await requireAdminSession(c, { mutate: true });
    const body = await readLegacyFolderCompleteBody(c) as { gameId?: string; manifestId?: string; sessionId?: string; files?: { id?: string; path?: string; key?: string; sizeBytes?: number; etag?: string; sha256?: string }[];
      bundles?: { id?: string; key?: string; sizeBytes?: number; sha256?: string; etag?: string; files?: { path?: string; sizeBytes?: number; sha256?: string }[] }[] };
    const gameId = validGameId(body.gameId);
    const manifestId = String(body.manifestId || crypto.randomUUID());
    if (!GAME_ID_PATTERN.test(manifestId)) fail("Identificador do pacote inválido.");
    const files = body.files;
    const bundles = body.bundles || [];
    if (!Array.isArray(files) || !Array.isArray(bundles) || bundles.length > MAX_GAME_BUNDLES ||
        files.length + bundles.reduce((sum, bundle) => sum + (Array.isArray(bundle?.files) ? bundle.files.length : 0), 0) < 1 ||
        files.length + bundles.reduce((sum, bundle) => sum + (Array.isArray(bundle?.files) ? bundle.files.length : 0), 0) > MAX_GAME_FILES) fail("Quantidade de arquivos inválida.");
    const paths: string[] = [];
    let totalSizeBytes = 0;
    for (const file of files) {
      const relativePath = validateGameFilePath(file.path);
      const key = validGameFileKey(file.key);
      if (!key.startsWith(`${gameId}/files/`)) fail("Arquivo pertence a outro jogo.");
      const sizeBytes = Number(file.sizeBytes);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > MAX_GAME_FILE_SIZE) fail("Tamanho de arquivo inválido.");
      const sha256 = validateSha256(file.sha256);
      if (sizeBytes === 0 && sha256 !== EMPTY_SHA256) fail("Hash do arquivo vazio inválido.");
      paths.push(relativePath.toLocaleLowerCase("en-US"));
      totalSizeBytes += sizeBytes;
      file.id = key.slice(key.lastIndexOf("/") + 1);
      file.path = relativePath;
      file.key = key;
      file.sizeBytes = sizeBytes;
      file.sha256 = sha256;
    }
    for (const bundle of bundles) {
      if (!bundle || typeof bundle !== "object") fail("Pacote de arquivos inválido.");
      const key = validGameFileKey(bundle.key);
      if (!key.startsWith(`${gameId}/files/`)) fail("Pacote duplicado ou de outro jogo.");
      const sizeBytes = Number(bundle.sizeBytes);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_NEW_BUNDLE_SIZE ||
          !Array.isArray(bundle.files) || bundle.files.length < 1 || bundle.files.length > 3000) fail("Pacote de arquivos inválido.");
      bundle.id = key.slice(-36);
      bundle.key = key;
      bundle.sizeBytes = sizeBytes;
      bundle.sha256 = validateSha256(bundle.sha256);
      for (const member of bundle.files) {
        const path = validateGameFilePath(member.path);
        const memberSize = Number(member.sizeBytes);
        const sha256 = validateSha256(member.sha256);
        if (!Number.isSafeInteger(memberSize) || memberSize < 0 || memberSize > MAX_BUNDLE_MEMBER_SIZE ||
            (memberSize === 0 && sha256 !== EMPTY_SHA256)) fail("Arquivo do pacote inválido.");
        paths.push(path.toLocaleLowerCase("en-US"));
        member.path = path;
        member.sizeBytes = memberSize;
        member.sha256 = sha256;
        totalSizeBytes += memberSize;
      }
    }
    validateSortedFolderPaths(paths, { duplicate: "A pasta contém caminhos duplicados.",
      conflict: "A pasta contém conflito entre arquivo e pasta." });
    const objects = [...files, ...bundles] as { key: string; sizeBytes: number; sha256?: string; etag?: string }[];
    objects.sort((left, right) => left.key! < right.key! ? -1 : left.key! > right.key! ? 1 : 0);
    for (let index = 1; index < objects.length; index++) {
      if (objects[index - 1]!.key === objects[index]!.key) fail("A pasta contém um arquivo duplicado.");
    }
    if (totalSizeBytes < 1 || totalSizeBytes > MAX_GAME_SIZE) fail("A pasta precisa ter conteúdo e tamanho válido.");
    await inspectFolderObjects(c.env.CUSTOM_GAMES, gameId, objects);
    const session = body.sessionId ? await beginGameUploadFinalization(c, body.sessionId,
      admin.session.admin_user_id, gameId, manifestId, objects) : null;
    const manifest: FolderManifest = {
      version: 3,
      files: files as FolderManifest["files"],
      bundles: bundles as FolderManifest["bundles"],
      totalSizeBytes,
    };
    const key = `${gameId}/manifests/${manifestId}.json`;
    await putImmutableFolderManifest(c.env, key, manifest, body.sessionId);
    if (session) await finishGameUploadFinalization(c, session, key);
    return c.json({ success: true, key, sizeBytes: totalSizeBytes, fileCount: files.length, packageType: "folder" }, 201);
  });

  app.post("/panel-api/custom-games/upload/discard", async c => {
    await requireAdminSession(c, { mutate: true });
    const body = await c.req.json<{ key?: string }>();
    const key = String(body.key || "");
    if (!ARCHIVE_KEY_PATTERN.test(key) && !MANIFEST_KEY_PATTERN.test(key) && !GAME_FILE_KEY_PATTERN.test(key)) fail("Pacote inválido.");
    const used = await c.env.merlin_db.prepare("SELECT id FROM custom_games WHERE archive_key=? LIMIT 1").bind(key).first();
    if (used) fail("Este ZIP já está vinculado a um jogo.", 409);
    const retained = await c.env.merlin_db.prepare("SELECT archive_key FROM custom_game_versions WHERE archive_key=? AND status!='deleted' LIMIT 1")
      .bind(key).first();
    if (retained) fail("Esta versão está reservada para downloads. A limpeza será feita automaticamente.", 409);
    if (GAME_FILE_KEY_PATTERN.test(key) && (await referencedGameFileKeys(c.env, [key])).has(key)) {
      fail("Este arquivo ainda pertence a um jogo ou versão reservada para download.", 409);
    }
    if (ARCHIVE_KEY_PATTERN.test(key) && GAME_ID_PATTERN.test(key.slice(0, 36))) {
      const record = await readJob(c.env, await integrityJobId(key.slice(0, 36), key));
      if (record && ["queued", "processing"].includes(record.job.status)) {
        const cancelled = { ...record.job, status: "cancelled" as const, phase: "cancelled" as const,
          updatedAt: new Date().toISOString() };
        delete cancelled.leaseToken; delete cancelled.leaseExpiresAt;
        if (!await writeJob(c.env, cancelled, record.etag)) {
          fail("A indexação mudou durante o descarte. Tente novamente.", 409);
        }
      }
    }
    if (MANIFEST_KEY_PATTERN.test(key)) await deletePackage(c, "folder", key);
    else await c.env.CUSTOM_GAMES.delete(key);
    return c.json({ success: true });
  });

  app.post("/panel-api/custom-games/stage-zip", async c => {
    await requireAdminSession(c, { mutate: true });
    const id = validGameId((await c.req.raw.clone().formData()).get("gameId"));
    const prior = await findGame(c, id);
    if (prior?.deleted_at) fail("Este jogo foi removido.", 404);
    const previous = prior ? pendingGameData(prior) : null;
    const formPrior = prior && previous ? { ...prior, image_key: previous.imageKey } : prior;
    const data = await readGameForm(c, id, formPrior, { allowPendingZip: true });
    if (data.packageType !== "zip" || !data.archiveKey.startsWith(`${id}/archives/`)) {
      fail("Selecione um ZIP enviado para este jogo.");
    }
    if (prior?.published && data.archiveKey === prior.archive_key) {
      fail("Este ZIP já está publicado. Envie uma versão nova para preparar uma atualização.", 409);
    }
    const source = await c.env.CUSTOM_GAMES.head(data.archiveKey);
    if (!source || source.size !== data.archiveSize) fail("O ZIP enviado não está disponível.", 409);
    await enqueueGameIntegrity(c, { id, archive_key: data.archiveKey, archive_size: data.archiveSize,
      package_type: "zip" }, integrityDependencies);
    if (prior) {
      const update = await c.env.merlin_db.prepare(`UPDATE custom_games SET pending_archive_key=?,pending_source_etag=?,
        pending_data_json=?,pending_base_archive_key=?,pending_created_at=?,updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND archive_key=? AND pending_archive_key IS ?`)
        .bind(data.archiveKey, source.etag, JSON.stringify(data), prior.archive_key, new Date().toISOString(),
          id, prior.archive_key, prior.pending_archive_key || null).run();
      if (!update.meta.changes) fail("Este jogo mudou enquanto você editava. Atualize e tente novamente.", 409);
    } else {
      await c.env.merlin_db.prepare(`INSERT INTO custom_games
        (id,name,install_name,admin_note,admin_notes_json,image_key,image_position_x,image_position_y,image_zoom,
         archive_key,archive_size,package_type,executable_path,published,origin,
         protected_paths_json,pending_archive_key,pending_source_etag,
         pending_data_json,pending_base_archive_key,pending_created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
          id, data.name, `draft-${id}`, data.note, data.notes, data.imageKey, data.imagePositionX,
          data.imagePositionY, data.imageZoom, `draft/${id}`, 0, "zip", data.executablePath, 0,
          data.origin, JSON.stringify(data.protectedPaths),
          data.archiveKey, source.etag, JSON.stringify(data),
          `draft/${id}`, new Date().toISOString()).run();
    }
    if (previous?.archiveKey && previous.archiveKey !== data.archiveKey) {
      await discardStagedZip(c, id, previous.archiveKey, prior?.archive_key || "");
    }
    if (previous?.imageKey && previous.imageKey !== data.imageKey && previous.imageKey !== prior?.image_key) {
      await c.env.CUSTOM_GAMES.delete(previous.imageKey);
    }
    return c.json({ success: true, id, indexStatus: "queued" }, prior ? 200 : 201);
  });

  app.post("/panel-api/custom-games/publish-ready", async c => {
    await requireAdminSession(c, { mutate: true });
    const body = await c.req.json<{ gameIds?: string[] }>();
    if (!Array.isArray(body.gameIds) || body.gameIds.length < 1 || body.gameIds.length > 50 ||
        body.gameIds.some(id => !GAME_ID_PATTERN.test(String(id))) || new Set(body.gameIds).size !== body.gameIds.length) {
      fail("Selecione até 50 jogos prontos para publicar.");
    }
    const published: { id: string; name: string }[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const id of body.gameIds) {
      try { published.push(await publishStagedZip(c, id)); }
      catch (error) { failed.push({ id, error: error instanceof Error ? error.message : "Falha ao publicar." }); }
    }
    return c.json({ success: failed.length === 0, published, failed });
  });

  app.post("/panel-api/custom-games/:id/publish-ready", async c => {
    await requireAdminSession(c, { mutate: true });
    return c.json({ success: true, published: await publishStagedZip(c, validGameId(c.req.param("id"))) });
  });

  app.post("/panel-api/custom-games/:id/discard-staged-zip", async c => {
    await requireAdminSession(c, { mutate: true });
    const prior = await findGame(c, validGameId(c.req.param("id")));
    if (!prior || prior.deleted_at || !prior.pending_archive_key) fail("ZIP pendente não encontrado.", 404);
    const staged = pendingGameData(prior);
    const result = await c.env.merlin_db.prepare(`UPDATE custom_games SET pending_archive_key=NULL,
      pending_source_etag=NULL,pending_data_json=NULL,pending_base_archive_key=NULL,pending_created_at=NULL,
      updated_at=CURRENT_TIMESTAMP WHERE id=? AND pending_archive_key=?`)
      .bind(prior.id, prior.pending_archive_key).run();
    if (!result.meta.changes) fail("O ZIP pendente mudou. Atualize e tente novamente.", 409);
    await discardStagedZip(c, prior.id, prior.pending_archive_key, prior.archive_key);
    if (staged?.imageKey && staged.imageKey !== prior.image_key) await c.env.CUSTOM_GAMES.delete(staged.imageKey);
    return c.json({ success: true });
  });

  app.post("/panel-api/custom-games", async c => {
    await requireAdminSession(c, { mutate: true });
    const id = validGameId((await c.req.raw.clone().formData()).get("gameId"));
    const data = await readGameForm(c, id);
    const snapshot = packageSnapshot(id, data);
    const insert = c.env.merlin_db.prepare(`INSERT INTO custom_games
      (id,name,install_name,admin_note,admin_notes_json,image_key,image_position_x,image_position_y,image_zoom,archive_key,archive_size,package_type,executable_path,published,
       origin,protected_paths_json,access_license_ids_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, data.name, data.installName, data.note, data.notes, data.imageKey,
      data.imagePositionX, data.imagePositionY, data.imageZoom, data.archiveKey, data.archiveSize,
      data.packageType, data.executablePath, data.published, data.origin, JSON.stringify(data.protectedPaths),
      JSON.stringify(data.accessLicenseIds));
    await publishBatch(c, [insert, ...(!data.archiveKey.startsWith("draft/")
      ? [gameVersionInsertStatement(c.env, snapshot)] : [])]);
    if (!data.archiveKey.startsWith("draft/")) await queuePublishedIntegrity(c, snapshot);
    return c.json({ success: true, id }, 201);
  });

  app.put("/panel-api/custom-games/:id", async c => {
    await requireAdminSession(c, { mutate: true });
    const prior = await findGame(c, c.req.param("id"));
    if (!prior || prior.deleted_at) fail("Jogo não encontrado.", 404);
    if (prior.pending_archive_key) fail("Este jogo tem um ZIP pendente. Edite ou publique esse pacote primeiro.", 409);
    const data = await readGameForm(c, prior.id, prior);
    await applyGameUpdate(c, prior, data);
    return c.json({ success: true, id: prior.id });
  });

  app.delete("/panel-api/custom-games/:id", async c => {
    await requireAdminSession(c, { mutate: true });
    const prior = await findGame(c, c.req.param("id"));
    if (!prior || prior.deleted_at) fail("Jogo não encontrado.", 404);
    if (!prior.archive_key.startsWith("draft/")) await ensureGameVersion(c.env, mapGame(prior));
    const now = new Date().toISOString();
    await c.env.merlin_db.batch([
      c.env.merlin_db.prepare("UPDATE custom_games SET published=0,deleted_at=?,install_name=? WHERE id=?")
        .bind(now, `deleted-${prior.id}`, prior.id),
      c.env.merlin_db.prepare(`UPDATE custom_game_versions SET status='retired',legacy_hold=0,retired_at=?,delete_after=?
        WHERE game_id=? AND status IN ('active','retired')`).bind(now, new Date(Date.now() + 86400_000).toISOString(), prior.id),
    ]);
    if (prior.image_key) await c.env.CUSTOM_GAMES.delete(prior.image_key);
    if (prior.pending_archive_key) {
      const staged = pendingGameData(prior);
      await discardStagedZip(c, prior.id, prior.pending_archive_key, prior.archive_key);
      if (staged?.imageKey && staged.imageKey !== prior.image_key) await c.env.CUSTOM_GAMES.delete(staged.imageKey);
    }
    if (!prior.archive_key.startsWith("draft/")) await queuePublishedIntegrity(c, mapGame(prior));
    return c.json({ success: true });
  });

  app.get("/api/custom-games", async c => {
    const license = await requireGoldLauncherLicense(c);
    const rows = await c.env.merlin_db.prepare("SELECT * FROM custom_games WHERE published=1 AND deleted_at IS NULL ORDER BY name COLLATE NOCASE")
      .all<GameRow>();
    const visibleRows = rows.results.filter(row => gameAvailableToLicense(row, license.id));
    const modern = c.req.header("x-merlin-custom-games-protocol") === "2";
    const games = modern ? visibleRows.map(mapGame) : await mapConcurrent(visibleRows, 6,
      async row => getLegacyGamePackage(c.env, mapGame(row)));
    return c.json({ success: true, games });
  });

  app.get("/api/custom-games/:id/image", async c => {
    const game = await findGame(c, c.req.param("id"));
    if (!game || !game.published) fail("Imagem não encontrada.", 404);
    const object = await c.env.CUSTOM_GAMES.get(game.image_key);
    if (!object) fail("Imagem não encontrada.", 404);
    return new Response(object.body, { status: 200, headers: {
      "content-type": object.httpMetadata?.contentType || "application/octet-stream",
      "cache-control": "public, max-age=86400",
    } });
  });

  app.get("/panel-api/custom-games/:id/image", async c => {
    await requireAdminSession(c);
    const game = await findGame(c, c.req.param("id"));
    if (!game) fail("Imagem não encontrada.", 404);
    const key = c.req.query("pending") === "1" ? pendingGameData(game)?.imageKey : game.image_key;
    if (!key) fail("Imagem não encontrada.", 404);
    const object = await c.env.CUSTOM_GAMES.get(key);
    if (!object) fail("Imagem não encontrada.", 404);
    return new Response(object.body, { status: 200, headers: {
      "content-type": object.httpMetadata?.contentType || "application/octet-stream",
      "cache-control": "private, no-store",
    } });
  });

  app.get("/api/custom-games/:id/manifest", async c => {
    const license = await requireGoldLauncherLicense(c);
    let game = await findGame(c, c.req.param("id"));
    if (game) requireGameLicenseAccess(game, license.id);
    if (game) game = await resolveGamePackage(c, game, license);
    if (!game || (!game.published && !c.req.query("downloadSessionId")) || (game.package_type || "zip") !== "folder") fail("Manifesto não encontrado.", 404);
    const sharded = await readShardedFolderIndex(c.env, game.archive_key);
    if (sharded) {
      if (sharded.totalSizeBytes !== game.archive_size) fail("Manifesto não corresponde ao catálogo.", 409);
      return new Response(streamShardedFolderManifest(c.env, sharded, game.id, game.archive_key), {
        headers: { "content-type": "application/json; charset=UTF-8", "cache-control": "private, no-store" },
      });
    }
    const manifest = await loadFolderManifest(c, game.archive_key);
    if (manifest.totalSizeBytes !== game.archive_size) fail("Manifesto não corresponde ao catálogo.", 409);
    return c.json({ success: true, gameId: game.id, archiveKey: game.archive_key, totalSizeBytes: manifest.totalSizeBytes,
      files: manifest.files.map(file => ({ id: file.id, path: file.path, sizeBytes: file.sizeBytes, etag: file.etag,
        ...(file.sha256 ? { sha256: file.sha256 } : {}) })),
      ...(manifest.bundles ? { bundles: manifest.bundles.map(bundle => ({ id: bundle.id, sizeBytes: bundle.sizeBytes,
        sha256: bundle.sha256, etag: bundle.etag, files: bundle.files })) } : {}) }, 200, {
      "cache-control": "private, no-store",
    });
  });

  app.get("/api/custom-games/:id/files/:fileId", async c => {
    const license = await requireGoldLauncherLicense(c);
    let game = await findGame(c, c.req.param("id"));
    if (game) requireGameLicenseAccess(game, license.id);
    if (game) game = await resolveGamePackage(c, game, license);
    const fileId = c.req.param("fileId");
    if (!game || (!game.published && !c.req.query("downloadSessionId")) || (game.package_type || "zip") !== "folder" || !/^[0-9a-f-]{36}$/i.test(fileId)) {
      fail("Arquivo não encontrado.", 404);
    }
    const sharded = await readShardedFolderIndex(c.env, game.archive_key);
    if (sharded && sharded.totalSizeBytes !== game.archive_size) fail("Manifesto não corresponde ao catálogo.", 409);
    const oldManifest = sharded ? null : await loadFolderManifest(c, game.archive_key);
    const file = sharded ? sharded.objects[fileId.toLowerCase()]
      : [...oldManifest!.files, ...(oldManifest!.bundles || [])].find(entry => entry.id.toLowerCase() === fileId.toLowerCase());
    if (!file) fail("Arquivo não encontrado.", 404);
    const match = /^bytes=(\d+)-(\d+)$/.exec(c.req.header("range") || "");
    if (!match) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.sizeBytes}` } });
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
        end >= file.sizeBytes || end - start + 1 > MAX_FOLDER_RANGE_SIZE) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.sizeBytes}` } });
    }
    const object = await c.env.CUSTOM_GAMES.get(file.key, { range: { offset: start, length: end - start + 1 } });
    if (!object) fail("Arquivo do jogo não encontrado.", 404);
    return new Response(object.body, { status: 206, headers: {
      "content-type": "application/octet-stream", "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${file.sizeBytes}`, "accept-ranges": "bytes",
      etag: object.etag,
      "cache-control": "private, no-store",
    } });
  });

  app.get("/api/custom-games/:id/entries/:entryIndex", async c => {
    const license = await requireGoldLauncherLicense(c);
    const current = await findGame(c, c.req.param("id"));
    if (!current) fail("Jogo não encontrado.", 404);
    requireGameLicenseAccess(current, license.id);
    const game = await resolveGamePackage(c, current, license, { requireSession: true });
    if (game.packageType !== "zip" || !/^\d{1,6}$/.test(c.req.param("entryIndex"))) fail("Arquivo não encontrado.", 404);
    const manifest = await getIntegrityManifest(c, game, integrityDependencies);
    if (!manifest) throw Object.assign(new HTTPException(409, { message: "O ZIP aguarda indexação para atualizar arquivos individualmente." }), { code: "integrity_index_pending" });
    const entry = manifest.files[Number(c.req.param("entryIndex"))];
    const zip = entry?.zip;
    if (!zip || ![0, 8, 9].includes(zip.method) || !Number.isSafeInteger(zip.offset) || zip.offset < 0 ||
        !Number.isSafeInteger(zip.compressedSize) || zip.compressedSize < 0 || zip.offset + zip.compressedSize > game.archiveSize)
      fail("Arquivo do índice ZIP inválido.", 409);
    const match = /^bytes=(\d+)-(\d+)$/.exec(c.req.header("range") || "");
    const start = Number(match?.[1]); const end = Number(match?.[2]);
    if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
        end >= zip.compressedSize || end - start + 1 > MAX_RANGE_SIZE)
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${zip.compressedSize}` } });
    // Serve only the indexed compressed payload; inflate and SHA-256 happen in the launcher.
    const object = await c.env.CUSTOM_GAMES.get(game.archiveKey, { range: { offset: zip.offset + start, length: end - start + 1 },
      ...(manifest.sourceEtag ? { onlyIf: { etagMatches: manifest.sourceEtag } } : {}) });
    if (!object || !("body" in object)) throw Object.assign(new HTTPException(409, { message: "O ZIP mudou desde a indexação." }), { code: "package_changed" });
    return new Response(object.body, { status: 206, headers: {
      "content-type": "application/octet-stream", "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${zip.compressedSize}`, "accept-ranges": "bytes",
      etag: object.etag, "cache-control": "private, no-store",
    } });
  });

  app.get("/api/custom-games/:id/archive", async c => {
    const license = await requireGoldLauncherLicense(c);
    let game = await findGame(c, c.req.param("id"));
    if (game) requireGameLicenseAccess(game, license.id);
    if (game) game = await resolveGamePackage(c, game, license);
    if (!game || (!game.published && !c.req.query("downloadSessionId")) || (game.package_type || "zip") !== "zip") fail("Jogo não encontrado.", 404);
    const match = /^bytes=(\d+)-(\d+)$/.exec(c.req.header("range") || "");
    if (!match) return new Response(null, { status: 416, headers: { "content-range": `bytes */${game.archive_size}` } });
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
        end >= game.archive_size || end - start + 1 > MAX_RANGE_SIZE) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${game.archive_size}` } });
    }
    const object = await c.env.CUSTOM_GAMES.get(game.archive_key, { range: { offset: start, length: end - start + 1 } });
    if (!object) fail("ZIP não encontrado.", 404);
    return new Response(object.body, { status: 206, headers: {
      "content-type": "application/zip",
      "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${game.archive_size}`,
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
    } });
  });
}
