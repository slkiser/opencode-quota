/**
 * The terminal command's read-only login reader
 *
 * `opencode-quota show` and `status` bind this source while one report runs, so they work
 * with OpenCode closed. It is the only code that queries OpenCode's `credential` table. It
 * never refreshes or writes a login: a sign-in whose token expired stays expired here until
 * OpenCode refreshes it. The server plugin and the TUI must never import this file
 * (`tests/tui-dist-import-graph.test.ts`).
 */

import { existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";

import { isRecord, nonEmptyString } from "./json-guards.js";
import {
  type CredentialMethod,
  type CredentialRow,
  type CredentialSource,
  getCredentialDatabasePaths,
} from "./opencode-auth.js";
import { parseOpenCodeConfig, readOpenCodeConfigs } from "./opencode-config-files.js";
import { getOpencodeRuntimeDirs } from "./opencode-runtime-paths.js";
import { openOpenCodeSqliteReadOnly, type SqliteConn } from "./opencode-sqlite.js";

const MAX_GUNZIP_BYTES = 64 * 1024 * 1024;

/** An id may be registered without a display name. Cache the multi-MB catalog once per database. */
type Providers = ReadonlyMap<string, string | undefined>;
const cachedCatalogs = new Map<string, Providers | null>();

/** The OpenCode 2 method of a parsed credential value (the reader maps a stored `key` to `api`). */
function credentialMethod(value: Record<string, unknown>): CredentialMethod | undefined {
  if (value.type === "oauth") return "oauth";
  if (value.type === "api" || value.type === "key") return "key";
  return undefined;
}

/** OpenCode 2.5.1 stores base64-encoded gzipped provider snapshots in `base`. */
function parseSnapshotCatalog(value: string): Providers | null {
  const entry: unknown = JSON.parse(value);
  if (!isRecord(entry) || typeof entry.base !== "string") return null;
  const bytes = gunzipSync(Buffer.from(entry.base, "base64"), {
    maxOutputLength: MAX_GUNZIP_BYTES,
  });
  const snapshots: unknown = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(snapshots) || snapshots.length === 0) return null;

  const providers = new Map<string, string | undefined>();
  for (const snapshot of snapshots) {
    // As in OpenCode, reject the entire catalog if any snapshot is malformed. A partial
    // list could incorrectly mark a working login as unregistered.
    if (!isRecord(snapshot) || !isRecord(snapshot.info) || !Array.isArray(snapshot.models))
      return null;
    const id = nonEmptyString(snapshot.info.id);
    if (!id) return null;
    providers.set(id, nonEmptyString(snapshot.info.name));
  }
  return providers;
}

/** Older versions stored the provider record as a JSON string in `body`. */
function parseLegacyCatalog(value: string): Providers | null {
  const entry: unknown = JSON.parse(value);
  if (!isRecord(entry)) return null;
  const body: unknown = typeof entry.body === "string" ? JSON.parse(entry.body) : entry.body;
  if (!isRecord(body)) return null;
  const providers = new Map<string, string | undefined>();
  for (const [id, item] of Object.entries(body)) {
    if (!id.trim() || !isRecord(item)) return null;
    providers.set(id, nonEmptyString(item.name));
  }
  return providers.size ? providers : null;
}

function readCachedCatalog(database: SqliteConn, path: string): Providers | null {
  const cached = cachedCatalogs.get(path);
  if (cached !== undefined) return cached;

  let catalog: Providers | null = null;
  try {
    const sql = "SELECT value FROM kv WHERE key = ?";
    const current = database.get<{ value: unknown }>(sql, ["models-dev:v7:catalog"]);
    if (current) {
      if (typeof current.value === "string") catalog = parseSnapshotCatalog(current.value);
    } else {
      const legacy = database.get<{ value: unknown }>(sql, ["models-dev:v2:catalog"]);
      if (typeof legacy?.value === "string") catalog = parseLegacyCatalog(legacy.value);
    }
  } catch {
    // No kv table or unreadable catalog. Keep all logins, even if an old catalog remains.
  }
  cachedCatalogs.set(path, catalog);
  return catalog;
}

/** OpenCode also registers providers defined by the user, independently of models.dev. */
async function readConfiguredProviders(directory: string): Promise<Providers> {
  const providers = new Map<string, string | undefined>();
  const configs: Record<string, unknown>[] = (await readOpenCodeConfigs(directory)).map(
    ({ config }) => config,
  );
  const inlineContent = process.env.OPENCODE_CONFIG_CONTENT;
  if (inlineContent !== undefined) {
    const inlineConfig = parseOpenCodeConfig(inlineContent);
    if (inlineConfig) configs.push(inlineConfig);
  }
  for (const config of configs) {
    for (const section of [config.provider, config.providers]) {
      if (!isRecord(section)) continue;
      for (const [id, entry] of Object.entries(section)) {
        if (isRecord(entry)) providers.set(id, nonEmptyString(entry.name) ?? providers.get(id));
      }
    }
  }
  return providers;
}

/** Drops the parsed catalogs, so the next read in this process reads them again. */
export function clearCredentialCatalogCacheForTests(): void {
  cachedCatalogs.clear();
}

async function readCredentialDatabase(path: string, directory?: string): Promise<CredentialRow[]> {
  if (!existsSync(path)) return [];

  let database: SqliteConn | undefined;
  try {
    database = await openOpenCodeSqliteReadOnly(path);
    const catalog = readCachedCatalog(database, path);
    const configured = catalog
      ? await readConfiguredProviders(directory ?? getOpencodeRuntimeDirs().configDir)
      : undefined;
    const rows = database.all<Record<string, unknown>>(
      "SELECT id, integration_id, label, active, value FROM credential WHERE integration_id IS NOT NULL ORDER BY active DESC, time_updated DESC, id DESC",
    );
    const credentials: CredentialRow[] = [];

    for (const row of rows) {
      if (
        typeof row.id !== "string" ||
        typeof row.integration_id !== "string" ||
        typeof row.label !== "string" ||
        typeof row.value !== "string"
      )
        continue;
      const value = parseCredentialValue(row.value);
      if (value) {
        const integrationName =
          configured?.get(row.integration_id) ?? catalog?.get(row.integration_id);
        credentials.push({
          id: row.id,
          integrationId: row.integration_id,
          label: row.label,
          active: row.active === 1,
          value,
          ...(catalog
            ? {
                registered:
                  catalog.has(row.integration_id) || configured?.has(row.integration_id) === true,
              }
            : {}),
          ...(integrationName ? { integrationName } : {}),
        });
      }
    }

    return credentials;
  } catch {
    return [];
  } finally {
    database?.close();
  }
}

/** The stored JSON value with metadata fields on top and a `key` login as `api`. */
function parseCredentialValue(value: string): Record<string, unknown> | null {
  let credential: unknown;
  try {
    credential = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isRecord(credential)) return null;
  const authEntry = {
    ...(isRecord(credential.metadata) ? credential.metadata : {}),
    ...credential,
  };
  if (authEntry.type === "key" && typeof authEntry.key === "string") authEntry.type = "api";
  return authEntry;
}

/**
 * Logins from OpenCode's database, in database order (active first, then most recently
 * updated), not in request order. The database path is resolved on every read, so
 * `OPENCODE_DB` and `XDG_DATA_HOME` apply. Any read error means no logins.
 */
export function createSqliteCredentialSource(
  options: { directory?: string } = {},
): CredentialSource {
  return {
    kind: "sqlite",
    async readRows({ integrationIds, firstOnly, methods }) {
      const [path] = getCredentialDatabasePaths();
      const seenIntegrationIds = new Set<string>();
      return (path ? await readCredentialDatabase(path, options.directory) : []).filter((row) => {
        if (!integrationIds.includes(row.integrationId)) return false;
        // firstOnly keeps each id's first row before the method filter, so an
        // active login of another method yields nothing for that id.
        if (firstOnly) {
          if (seenIntegrationIds.has(row.integrationId)) return false;
          seenIntegrationIds.add(row.integrationId);
        }
        if (!methods) return true;
        const method = credentialMethod(row.value);
        return method !== undefined && methods.includes(method);
      });
    },
  };
}
