/**
 * Measured input-token limits of Cursor model routes that silently drop older
 * history well inside their advertised window, without summarizing it.
 *
 * Cursor CLI has no client-side context check: it sends, and Cursor's agent
 * harness summarizes what does not fit. That holds for most routes. A route
 * listed here was measured to cut its input at a fixed size instead, so a seed
 * that size would lose its oldest turns without notice; the provider checks
 * seeds against this limit only for these routes. Models not listed get no
 * check. Hand-recorded: add or remove an entry only with live evidence, by the
 * methodology in `docs/effective-context.md`.
 */
export declare const CURSOR_EFFECTIVE_CONTEXT: Readonly<Record<string, number>>;
/** Share of a measured limit a seed may fill, leaving room for the request and reply. */
export declare const MEASURED_CONTEXT_SHARE = 0.8;
