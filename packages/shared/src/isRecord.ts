/** An object whose fields can be read and checked one by one. Arrays pass too. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
