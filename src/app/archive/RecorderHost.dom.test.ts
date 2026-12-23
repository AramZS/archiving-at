import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import RecorderHost from "./RecorderHost.svelte";

type RecorderEl = HTMLElement & { inited?: boolean };

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const baseProps = {
  coll: "c1",
  url: "https://example.com/",
  proxyPrefix: "https://proxy.example/proxy/",
  onPageLoaded: () => {},
  onFinish: () => {},
  onProxyError: () => {},
};

let app: ReturnType<typeof mount> | null = null;

afterEach(() => {
  if (app) unmount(app);
  app = null;
  document.body.innerHTML = "";
});

function getElement(): RecorderEl {
  const el = document.querySelector("archive-web-page") as RecorderEl | null;
  if (!el) throw new Error("archive-web-page not rendered");
  return el;
}

describe("RecorderHost worker readiness", () => {
  it("sets inited only after the worker is ready", async () => {
    const ready = deferred();
    app = mount(RecorderHost, {
      target: document.body,
      props: { ...baseProps, waitForWorker: () => ready.promise },
    });
    flushSync();
    const el = getElement();
    expect(el.inited).not.toBe(true);
    ready.resolve();
    await ready.promise;
    await Promise.resolve();
    expect(el.inited).toBe(true);
  });

  it("reports an error and leaves inited unset when the worker fails", async () => {
    const ready = deferred();
    const onWorkerError = vi.fn();
    app = mount(RecorderHost, {
      target: document.body,
      props: { ...baseProps, waitForWorker: () => ready.promise, onWorkerError },
    });
    flushSync();
    const el = getElement();
    ready.reject(new Error("boom"));
    await ready.promise.catch(() => {});
    await Promise.resolve();
    expect(onWorkerError).toHaveBeenCalledWith("boom");
    expect(el.inited).not.toBe(true);
  });

  it("does nothing after unmount", async () => {
    const ready = deferred();
    const onWorkerError = vi.fn();
    app = mount(RecorderHost, {
      target: document.body,
      props: { ...baseProps, waitForWorker: () => ready.promise, onWorkerError },
    });
    flushSync();
    const el = getElement();
    unmount(app);
    app = null;
    ready.resolve();
    await ready.promise;
    await Promise.resolve();
    expect(el.inited).not.toBe(true);
  });
});
