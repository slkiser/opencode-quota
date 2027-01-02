import type { QuotaSnapshot } from "../core/types.js";
import { finiteNumber, isRecord, nonEmptyString } from "../lib/json-guards.js";
import type { RuneSession } from "./host-types.js";

export const NAVIGATION_PREVIEW_MS = 500;
const MAX_AGE_MS = 5 * 60_000;
const MAX_LOCATIONS = 20;
const MAX_CHATS_PER_LOCATION = 20;
const MAX_RETIRED_SERVERS = 8;

type Preview = { snapshot: QuotaSnapshot; expires: number };
type Chat = { revision: number; cached?: Preview };
type Location = {
  serverId: string;
  generation?: number;
  blockedThrough?: number;
  folderRevision?: number;
  reconfirm?: boolean;
  retired: Set<string>;
  chats: Map<string, Chat>;
};

function validModel(model: QuotaSnapshot["previewModel"]) {
  return !!nonEmptyString(model?.providerID) && !!nonEmptyString(model?.id);
}

function remember<Key, Value>(map: Map<Key, Value>, key: Key, value: Value, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

/** Convert server timestamps to a local deadline without assuming synchronized clocks. */
function expiresAt(snapshot: QuotaSnapshot, now: number): number {
  let deadline = snapshot.generatedAtMs + MAX_AGE_MS;
  for (const provider of snapshot.providers) {
    if (!provider.rows.length) continue;
    deadline = Math.min(deadline, (provider.okAtMs ?? 0) + MAX_AGE_MS);
    for (const row of provider.rows) {
      if (row.resetsAt) deadline = Math.min(deadline, Date.parse(row.resetsAt));
      if (row.expiresAtMs !== undefined) deadline = Math.min(deadline, row.expiresAtMs);
    }
  }
  return now + deadline - snapshot.generatedAtMs;
}

/** Only this connected host's exact chats can preview a snapshot; never join or replace rows. */
export function createSessionCache(invalidate: () => void) {
  const locations = new Map<string, Location>();
  let epoch = 0;

  function clearChats(location: Location) {
    if (!location.chats.size) return;
    location.chats.clear();
    invalidate();
  }

  function observe(directory: string, value: unknown, direct = false): Location | undefined {
    if (!isRecord(value) || typeof value.serverId !== "string") return;
    const revision = finiteNumber(value.revision);
    if (revision === undefined) {
      const location = locations.get(directory);
      if (!direct && location && value.sessionID === undefined && value.revision === undefined)
        clearChats(location);
      return;
    }
    const generation =
      typeof value.generation === "number" && Number.isSafeInteger(value.generation)
        ? value.generation
        : undefined;
    let location = locations.get(directory);
    if (location?.retired.has(value.serverId)) return;
    if (location?.serverId !== value.serverId) {
      if (!direct && location) {
        // An announcement can invalidate a preview, but only an RPC can retire a server.
        clearChats(location);
        if (generation === undefined) location.reconfirm = true;
        return;
      }
      const retired = location?.retired ?? new Set<string>();
      if (location) {
        retired.add(location.serverId);
        if (retired.size > MAX_RETIRED_SERVERS) retired.delete(retired.values().next().value!);
        clearChats(location);
      }
      location = { serverId: value.serverId, retired, chats: new Map() };
      remember(locations, directory, location, MAX_LOCATIONS);
    }
    if (generation === undefined) {
      clearChats(location);
      return;
    }
    if (generation < (location.generation ?? -1) || generation <= (location.blockedThrough ?? -1))
      return;
    if (generation !== location.generation) {
      location.generation = generation;
      location.folderRevision = undefined;
      clearChats(location);
    }
    if (direct && location.reconfirm) {
      // After an unversioned replacement, use the first reply only to confirm the server.
      location.reconfirm = false;
      return;
    }
    if (location.folderRevision !== undefined && revision < location.folderRevision) return;
    if (!direct && value.sessionID === undefined) {
      location.folderRevision = revision;
      let removed = false;
      for (const [id, chat] of location.chats) {
        if (chat.revision < revision) {
          location.chats.delete(id);
          removed = true;
        }
      }
      if (removed) invalidate();
    }
    if (typeof value.sessionID === "string") {
      const previous = location.chats.get(value.sessionID);
      if (!previous || revision >= previous.revision) {
        const cached = previous?.cached;
        const keep =
          cached &&
          revision === previous.revision &&
          isRecord(value.previewModel) &&
          value.previewModel.providerID === cached.snapshot.previewModel?.providerID &&
          value.previewModel.id === cached.snapshot.previewModel?.id &&
          value.sourceScope === cached.snapshot.sourceScope;
        remember(
          location.chats,
          value.sessionID,
          { revision, ...(keep ? { cached } : {}) },
          MAX_CHATS_PER_LOCATION,
        );
        if (cached && !keep) invalidate();
      }
    }
    return location;
  }

  return {
    observe(directory: string, value: unknown) {
      observe(directory, value);
    },
    reset() {
      epoch++;
      locations.clear();
    },
    credentialsChanged() {
      epoch++;
      for (const location of locations.values()) {
        location.blockedThrough = location.generation;
        clearChats(location);
      }
    },
    modelChanged(sessionID: string) {
      epoch++;
      for (const location of locations.values()) {
        if (location.chats.delete(sessionID)) invalidate();
      }
    },
    capture(directory: string) {
      const started = epoch;
      const serverAtStart = locations.get(directory)?.serverId;
      return (snapshot: QuotaSnapshot) => {
        if (started !== epoch) return;
        const currentServer = locations.get(directory)?.serverId;
        if (currentServer && currentServer !== serverAtStart && currentServer !== snapshot.serverId)
          return;
        const location = observe(directory, snapshot, true);
        if (!location || !snapshot.sessionID || !validModel(snapshot.previewModel)) return;
        const previous = location.chats.get(snapshot.sessionID);
        if (!previous || snapshot.revision < previous.revision) return;
        const { sessionTokens: _tokens, resetNotices: _notices, ...quota } = snapshot;
        const now = Date.now();
        const expires = expiresAt(snapshot, now);
        previous.cached =
          expires > now ? { snapshot: { ...quota, resetNotices: [] }, expires } : undefined;
      };
    },
    preview(session: RuneSession): Preview | undefined {
      const cached = locations.get(session.directory)?.chats.get(session.id)?.cached;
      if (
        cached &&
        cached.expires > Date.now() &&
        validModel(cached.snapshot.previewModel) &&
        cached.snapshot.previewModel?.providerID === session.providerId &&
        cached.snapshot.previewModel?.id === session.modelId
      )
        return cached;
    },
  };
}
