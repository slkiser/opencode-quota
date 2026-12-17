import { createSignal } from "solid-js";
import {
  createQuotaClient as createCore,
  type ClientHost,
  type QuotaClient,
} from "../client/quota-client.js";
import type { QuotaSnapshot } from "../core/types.js";
export * from "../client/quota-client.js";

export function createQuotaClient(
  host: ClientHost,
  onSnapshot?: (snapshot: QuotaSnapshot) => void,
  onFailure?: (error: unknown) => void,
): QuotaClient {
  return createCore(createSignal, host, onSnapshot, onFailure);
}
