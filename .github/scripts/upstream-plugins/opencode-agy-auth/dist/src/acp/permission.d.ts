import type { AcpPermissionRequest, AcpPermissionResponse } from "./process";
/**
 * Allows only `call_mcp_tool` aimed at the OpenCode bridge and rejects
 * everything else, including agy's built-in `read_file`: file reads go
 * through the OpenCode `read` tool so OpenCode permission rules apply.
 * Replies `cancelled` only when no option of the needed kind exists.
 */
export declare function decidePermission(req: AcpPermissionRequest): {
    response: AcpPermissionResponse;
    allowed: boolean;
};
