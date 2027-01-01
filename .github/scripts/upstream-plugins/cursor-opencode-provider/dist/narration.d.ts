/** Only for unmarked blocks. The completion flag takes precedence over style. */
export declare function canBeProgressUpdate(thinkingStyle: unknown): boolean;
/**
 * Host parts cannot change kind after their first delta. Hold one block until
 * ThinkingCompletedUpdate.narration arrives. Some Runs omit it. In that case
 * infer a note only from a pair of nonempty DEFAULT blocks immediately before
 * a tool, interaction or turn end. A third block or ordinary text rules it out.
 */
export declare class ThinkingBlocks {
    private readonly reasoning;
    private readonly narration;
    private text;
    private style;
    private sequence;
    private candidate;
    constructor(reasoning: (text: string) => void, narration: (text: string) => void);
    append(text: string, style: number): void;
    complete(flag: boolean | undefined): void;
    boundary(allowInferredNote?: boolean): void;
    private flush;
}
