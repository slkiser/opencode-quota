/**
 * Codex CLI quota: the ChatGPT quota of the account the Codex CLI is signed in to.
 *
 * OpenCode 2's "Sign in with ChatGPT" gets a token that only works for api.openai.com, and
 * ChatGPT's usage endpoint rejects it with 401 `no_matching_rule` (#316). The Codex CLI signs in
 * with another OAuth client whose token that endpoint accepts, so it is a second source of the
 * same numbers. It is opt-in, and the CLI's credentials stay its own: this reads them, never
 * refreshes them and never writes them.
 */
import type { OpenAIResult } from "./openai.js";
import type { QuotaError } from "./types.js";
/** The Codex CLI's own sign-in: the token it holds and the ChatGPT account it belongs to. */
export type CodexCliLogin =
  | {
      state: "missing";
    }
  | {
      state: "expired";
      accountId?: string;
      planType?: string;
    }
  | {
      state: "configured";
      accessToken: string;
      accountId?: string;
      planType?: string;
    };
/** Where the Codex CLI keeps its credentials: `$CODEX_HOME`, else `~/.codex`. */
export declare function codexCliHome(): string;
/** The Codex CLI's credential file. */
export declare function codexCliAuthPath(): string;
/**
 * The Codex CLI's sign-in, read from its credential file.
 *
 * A missing file, an unreadable one and a sign-in that uses an API key are all "missing": none
 * of them carries a token ChatGPT's usage endpoint accepts. An expired token is its own state,
 * because the fix is to sign in with the CLI again and not something this plugin can do: the
 * credentials belong to the CLI, so they are never refreshed or rewritten here.
 */
export declare function readCodexCliLogin(): Promise<CodexCliLogin>;
/** The Codex CLI's quota, read from the same endpoint OpenCode's own logins use. */
export declare function queryCodexCliQuota(options: {
  login: {
    accessToken: string;
    accountId?: string;
  };
  requestTimeoutMs?: number;
}): Promise<OpenAIResult>;
/** The Codex CLI's sign-in as a quota source: ready, expired, or nothing to read. */
export type CodexCliSource =
  | {
      state: "ready";
      login: {
        accessToken: string;
        accountId?: string;
      };
    }
  | {
      state: "expired";
      error: string;
    }
  | {
      state: "missing";
      error: string;
    };
/** The Codex CLI's sign-in as a quota source, with the guidance a missing one needs. */
export declare function readCodexCliSource(): Promise<CodexCliSource>;
export type CodexCliQuotaReply = OpenAIResult | QuotaError;
