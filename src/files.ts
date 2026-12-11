import { renameSync } from "node:fs";

/** Writes next to the target then renames, so a present file is always complete. */
export async function writeAtomic(
  path: string,
  data: string | Uint8Array | Response,
): Promise<void> {
  if (data instanceof Response) await Bun.write(`${path}.part`, data);
  else await Bun.write(`${path}.part`, data);
  renameSync(`${path}.part`, path);
}
