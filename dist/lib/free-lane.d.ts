/**
 * OpenCode's free models publish no remaining-quota number. Their only signal is what a real
 * turn actually got back: a success means the lane is open, a `FreeUsageLimitError`/429 means it
 * is throttled, and `FreeTierError` means this client or region is excluded. Nothing here sends a
 * request, so reporting an availability verdict never spends a prompt or a free-tier request.
 *
 * The state is shared through a global symbol because OpenCode can load one copy of the plugin
 * per config location in the same process.
 */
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
    response?: {
        body?: string;
    };
    retryAfterMs?: number;
}
/** Free models on Zen are the `-free` models; contributor models use `-free` in their id too. */
export declare function isFreeModel(model: string): boolean;
export declare function modelReference(providerID: string | undefined, id: string): string;
/** Records the model a session is using. Called from OpenCode's `session.model.selected` event. */
export declare function observeModelSelection(sessionID: string, model: string): void;
/** Records the outcome of a real turn. Returns the observation when the turn used a free model. */
export declare function observeFailure(sessionID: string, error: FreeLaneFailure): FreeModelObservation | undefined;
/** A successful free-model turn is direct evidence that the lane is open right now. */
export declare function observeSuccess(sessionID: string): FreeModelObservation | undefined;
/** Observations for every free model a real turn has touched, newest first. */
export declare function freeModelObservations(): FreeModelObservation[];
export interface FreeLaneSnapshot {
    verdict: FreeLaneVerdict;
    observations: FreeModelObservation[];
    retryAfterMs?: number;
}
/** One verdict for the free lane: the newest decision wins, but a live cooldown still blocks. */
export declare function readFreeLane(nowMs?: number): FreeLaneSnapshot;
/** The status text is the whole answer: no percentage is invented for a tier without a quota. */
export declare function freeLaneStatus(snapshot: FreeLaneSnapshot): string;
