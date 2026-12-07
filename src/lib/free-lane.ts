/**
 * OpenCode's free models publish no remaining-quota number. Their only signal is what a real
 * turn actually got back: a success means the lane is open, a `FreeUsageLimitError`/429 means it
 * is throttled, and `FreeTierError` means this client or region is excluded. Nothing here sends a
 * request, so reporting an availability verdict never spends a prompt or a free-tier request.
 *
 * The state is shared through a global symbol because OpenCode can load one copy of the plugin
 * per config location in the same process.
 */

const FREE_LANE_STATE = Symbol.for("@slkiser/opencode-quota/opencode-free-lane/v1");
const DEFAULT_RETRY_MS = 6 * 60 * 60_000;

export type FreeLaneVerdict = "available" | "throttled" | "blocked" | "unknown";

export interface FreeModelObservation {
  model: string;
  verdict: FreeLaneVerdict;
  atMs: number;
  retryAfterMs?: number;
}

export interface FreeLaneFailure {
  type?: string;
  status?: number;
  response?: { body?: string };
  retryAfterMs?: number;
}

interface FreeLaneState {
  /** Last model each session selected, so a failure can be attributed without a new request. */
  sessions: Map<string, string>;
  models: Map<string, FreeModelObservation>;
}

const freeLaneState = ((globalThis as Record<symbol, unknown>)[FREE_LANE_STATE] ??= {
  sessions: new Map<string, string>(),
  models: new Map<string, FreeModelObservation>(),
}) as FreeLaneState;

/** Free models on Zen are the `-free` models; contributor models use `-free` in their id too. */
export function isFreeModel(model: string): boolean {
  return /-free$/iu.test(model);
}

export function modelReference(providerID: string | undefined, id: string): string {
  return providerID && !id.includes("/") ? `${providerID}/${id}` : id;
}

/** Records the model a session is using. Called from OpenCode's `session.model.selected` event. */
export function observeModelSelection(sessionID: string, model: string): void {
  freeLaneState.sessions.set(sessionID, model);
}

function observedModel(sessionID: string): string | undefined {
  const model = freeLaneState.sessions.get(sessionID);
  return model && isFreeModel(model) ? model : undefined;
}

function classifyFailure(error: FreeLaneFailure): FreeLaneVerdict | undefined {
  const body = error.response?.body ?? "";
  if (
    error.type === "FreeUsageLimitError" ||
    error.status === 429 ||
    /free usage limit|rate limit/i.test(body)
  ) {
    return "throttled";
  }
  if (error.type === "FreeTierError" || error.status === 403) {
    return "blocked";
  }
  return undefined;
}

/** Records the outcome of a real turn. Returns the observation when the turn used a free model. */
export function observeFailure(
  sessionID: string,
  error: FreeLaneFailure,
): FreeModelObservation | undefined {
  const model = observedModel(sessionID);
  const verdict = classifyFailure(error);
  if (!model || !verdict) return undefined;
  const observation: FreeModelObservation = {
    model,
    verdict,
    atMs: Date.now(),
    ...(verdict === "throttled"
      ? {
          retryAfterMs:
            typeof error.retryAfterMs === "number" && error.retryAfterMs > 0
              ? error.retryAfterMs
              : DEFAULT_RETRY_MS,
        }
      : {}),
  };
  freeLaneState.models.set(model, observation);
  return observation;
}

/** A successful free-model turn is direct evidence that the lane is open right now. */
export function observeSuccess(sessionID: string): FreeModelObservation | undefined {
  const model = observedModel(sessionID);
  if (!model) return undefined;
  const observation: FreeModelObservation = { model, verdict: "available", atMs: Date.now() };
  freeLaneState.models.set(model, observation);
  return observation;
}

/** Observations for every free model a real turn has touched, newest first. */
export function freeModelObservations(): FreeModelObservation[] {
  return [...freeLaneState.models.values()].sort((left, right) => right.atMs - left.atMs);
}

export interface FreeLaneSnapshot {
  verdict: FreeLaneVerdict;
  observations: FreeModelObservation[];
  retryAfterMs?: number;
}

/** One verdict for the free lane: the newest decision wins, but a live cooldown still blocks. */
export function readFreeLane(nowMs: number = Date.now()): FreeLaneSnapshot {
  const observations = freeModelObservations();
  const latest = observations[0];
  if (!latest) return { verdict: "unknown", observations };

  // Any still-live rate limit outranks a later, unrelated success on another free model: the
  // free-tier bucket is shared by all free models on one egress IP.
  const throttled = observations.find(
    (item) =>
      item.verdict === "throttled" &&
      item.retryAfterMs !== undefined &&
      item.atMs + item.retryAfterMs > nowMs,
  );
  if (throttled) {
    return {
      verdict: "throttled",
      observations,
      retryAfterMs: throttled.atMs + (throttled.retryAfterMs ?? 0) - nowMs,
    };
  }
  if (latest.verdict === "blocked") return { verdict: "blocked", observations };
  if (latest.verdict === "throttled") return { verdict: "unknown", observations };
  return { verdict: "available", observations };
}

function waitWords(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.ceil(minutes / 60)} h`;
}

/** The status text is the whole answer: no percentage is invented for a tier without a quota. */
export function freeLaneStatus(snapshot: FreeLaneSnapshot): string {
  switch (snapshot.verdict) {
    case "available":
      return "Available (a free-model turn succeeded)";
    case "throttled":
      return `Rate limited, retry in ${waitWords(snapshot.retryAfterMs ?? DEFAULT_RETRY_MS)}`;
    case "blocked":
      return "Blocked for this client or region";
    case "unknown":
      return snapshot.observations.length > 0
        ? "Last rate-limit window ended; not tested since"
        : "Not tested yet (no free-model turn observed)";
  }
}
