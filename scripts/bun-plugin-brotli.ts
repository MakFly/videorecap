import { dirname, join } from "node:path";
import type { BunPlugin } from "bun";

/**
 * brotli 2.2.0 (fontkit, under @react-pdf/renderer) maps `#dictionary-data` to a browser file that
 * imports decode.js back. The Bun browser bundle evaluates that cycle in the wrong order and the
 * PDF export fails with "Cannot read properties of null (reading 'decompress')". Resolve the import
 * to the plain data file, the one Bun already uses on the server: same dictionary, no cycle.
 */
const brotliDictionary: BunPlugin = {
  name: "videorecap-brotli-dictionary",
  setup(build) {
    build.onResolve({ filter: /^#dictionary-data$/ }, (args) =>
      args.importer.includes("/brotli/")
        ? { path: join(dirname(args.importer), "dictionary-data.js") }
        : undefined,
    );
  },
};

export default brotliDictionary;
