import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RECORDER_PATH_PREFIX, recorderAssets } from "./recorderAssets";

type Middleware = (req: { url?: string }, res: FakeRes, next: () => void) => void;

interface FakeRes {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
  setHeader(name: string, value: string): void;
  end(body?: unknown): void;
}

function fakeRes(): FakeRes {
  return {
    statusCode: 0,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.body = body;
    },
  };
}

function fakePackage(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "awp-"));
  mkdirSync(path.join(dir, "dist/embed/replay"), { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version: "0.0.0-test" }));
  writeFileSync(path.join(dir, "dist/embed/ui.js"), "/* ui */");
  writeFileSync(path.join(dir, "dist/embed/replay/sw.js"), "/* sw */");
  return dir;
}

function middlewareFor(dir: string): Middleware {
  let mw: Middleware | undefined;
  const plugin = recorderAssets(dir);
  const server = { middlewares: { use: (fn: Middleware) => (mw = fn) } };
  (plugin.configureServer as (s: unknown) => void)(server);
  if (!mw) throw new Error("middleware not registered");
  return mw;
}

function request(mw: Middleware, url: string) {
  const res = fakeRes();
  const next = vi.fn();
  mw({ url }, res, next);
  return { res, next };
}

describe("recorder asset dev middleware", () => {
  const mw = middlewareFor(fakePackage());

  it("serves the recorder script and worker from the package", () => {
    const ui = request(mw, "/recorder/awp-ui.js");
    expect(ui.res.statusCode).toBe(200);
    expect(ui.res.headers["content-type"]).toBe("text/javascript");
    expect(String(ui.res.body)).toBe("/* ui */");

    const sw = request(mw, "/recorder/replay/sw.js?serveIndex=1");
    expect(sw.res.statusCode).toBe(200);
    expect(String(sw.res.body)).toBe("/* sw */");
  });

  it("returns 404 for the recorder page's replay/ui.js, not the SPA shell", () => {
    const { res, next } = request(mw, "/recorder/replay/ui.js");
    expect(res.statusCode).toBe(404);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 for any other unknown path under /recorder/", () => {
    for (const url of ["/recorder/", "/recorder/nope.js", "/recorder/replay/record.html?x=1"]) {
      const { res, next } = request(mw, url);
      expect(res.statusCode, url).toBe(404);
      expect(next, url).not.toHaveBeenCalled();
    }
  });

  it("passes every other path to the next handler", () => {
    for (const url of ["/", "/archive", "/replay/ui.js", "/view/replay/sw.js", "/recorder"]) {
      const { res, next } = request(mw, url);
      expect(next, url).toHaveBeenCalledOnce();
      expect(res.statusCode, url).toBe(0);
    }
  });
});

describe("static/_redirects", () => {
  const lines = readFileSync(path.join(__dirname, "../static/_redirects"), "utf8")
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((parts) => parts[0]);

  it("rewrites /recorder/* to itself before the SPA catch-all", () => {
    const recorder = lines.findIndex(
      ([from, to, status]) => from === `${RECORDER_PATH_PREFIX}*` && to === `${RECORDER_PATH_PREFIX}:splat` && status === "200",
    );
    const catchAll = lines.findIndex(([from]) => from === "/*");
    expect(recorder).toBeGreaterThanOrEqual(0);
    expect(catchAll).toBeGreaterThan(recorder);
  });
});
