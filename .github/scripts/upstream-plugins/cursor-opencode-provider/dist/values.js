/** Structural wire values, including objects with a prototype. */
export function asRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? value : undefined;
}
export function stringOrEmpty(value) {
    return typeof value === "string" ? value : "";
}
