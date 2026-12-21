import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const PACKAGE_NAME = "@webrecorder/archivewebpage";

/** Every recorder file is served under this path. */
export const RECORDER_PATH_PREFIX = "/recorder/";

export interface RecorderAsset {
  /** Path relative to the package directory. */
  source: string;
  /** Output file name, relative to the site root. */
  fileName: string;
}

export const RECORDER_ASSETS: RecorderAsset[] = [
  { source: "dist/embed/ui.js", fileName: "recorder/awp-ui.js" },
  { source: "dist/embed/replay/sw.js", fileName: "recorder/replay/sw.js" },
];

function resolvePackageDir(): string {
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve(`${PACKAGE_NAME}/package.json`));
}

function packageVersion(dir: string): string {
  try {
    return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version ?? "unknown";
  } catch {
    return "unknown";
  }
}

function missingMessage(dir: string, asset: RecorderAsset): string {
  return `Recorder asset ${asset.source} is missing from ${PACKAGE_NAME}@${packageVersion(dir)} (expected at ${path.join(dir, asset.source)})`;
}

/**
 * Serves and emits the recorder files straight from the installed package,
 * so nothing is copied into the repository.
 * `packageDir` is only for tests.
 */
export function recorderAssets(packageDir?: string): Plugin {
  const dir = () => packageDir ?? resolvePackageDir();

  return {
    name: "recorder-assets",

    buildStart() {
      const d = dir();
      for (const asset of RECORDER_ASSETS) {
        if (!existsSync(path.join(d, asset.source))) {
          this.error(missingMessage(d, asset));
        }
      }
    },

    generateBundle() {
      const d = dir();
      for (const asset of RECORDER_ASSETS) {
        this.emitFile({
          type: "asset",
          fileName: asset.fileName,
          source: new Uint8Array(readFileSync(path.join(d, asset.source))),
        });
      }
    },

    configureServer(server) {
      // Registered directly (not in a returned callback) so it runs before the SPA fallback.
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        const asset = RECORDER_ASSETS.find((a) => `/${a.fileName}` === pathname);
        if (!asset) {
          // Unknown paths under /recorder/ (such as the recorder page's
          // `replay/ui.js`) get a 404, not the SPA's index.html, so the
          // recorder falls back to injecting awp-ui.js. Matches the
          // `/recorder/*` rule in static/_redirects.
          if (pathname.startsWith(RECORDER_PATH_PREFIX)) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "text/plain");
            res.end("Not found");
            return;
          }
          return next();
        }
        const d = dir();
        const file = path.join(d, asset.source);
        if (!existsSync(file)) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "text/plain");
          res.end(missingMessage(d, asset));
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/javascript");
        res.end(readFileSync(file));
      });
    },
  };
}
