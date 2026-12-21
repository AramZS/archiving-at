import { describe, expect, it, vi } from "vitest";
import { waitForRecordingWorker } from "./recorderLoader";
import { RECORDING_SCOPE } from "./recordingScope";

type Listener = () => void;

function fakeWorker(state: string) {
  const listeners = new Set<Listener>();
  return {
    state,
    addEventListener: (_: string, fn: Listener) => listeners.add(fn),
    removeEventListener: (_: string, fn: Listener) => listeners.delete(fn),
    setState(next: string) {
      this.state = next;
      for (const fn of [...listeners]) fn();
    },
    listenerCount: () => listeners.size,
  };
}

function fakeContainer(registration: unknown) {
  const getRegistration = vi.fn(async () => registration);
  return { container: { getRegistration } as unknown as ServiceWorkerContainer, getRegistration };
}

describe("waitForRecordingWorker", () => {
  it("rejects when service workers are unavailable", async () => {
    await expect(waitForRecordingWorker(undefined)).rejects.toThrow(/not available/);
  });

  it("looks up the registration for the recording scope", async () => {
    const { container, getRegistration } = fakeContainer({ active: {} });
    await waitForRecordingWorker(container);
    expect(getRegistration).toHaveBeenCalledWith(RECORDING_SCOPE);
  });

  it("resolves at once when the worker is already active", async () => {
    const { container } = fakeContainer({ active: {}, installing: null, waiting: null });
    await expect(waitForRecordingWorker(container)).resolves.toBeUndefined();
  });

  it("rejects when no registration exists for the scope", async () => {
    const { container } = fakeContainer(undefined);
    await expect(waitForRecordingWorker(container)).rejects.toThrow(/No service worker is registered/);
  });

  it("waits for an installing worker to activate", async () => {
    const worker = fakeWorker("installing");
    const { container } = fakeContainer({ active: null, installing: worker, waiting: null });
    let settled = false;
    const p = waitForRecordingWorker(container).then(() => (settled = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    worker.setState("installed");
    worker.setState("activating");
    await Promise.resolve();
    expect(settled).toBe(false);
    worker.setState("activated");
    await p;
    expect(settled).toBe(true);
    expect(worker.listenerCount()).toBe(0);
  });

  it("uses a waiting worker when nothing is installing", async () => {
    const worker = fakeWorker("installed");
    const { container } = fakeContainer({ active: null, installing: null, waiting: worker });
    const p = waitForRecordingWorker(container);
    await Promise.resolve();
    worker.setState("activated");
    await expect(p).resolves.toBeUndefined();
  });

  it("rejects when the worker becomes redundant", async () => {
    const worker = fakeWorker("installing");
    const { container } = fakeContainer({ active: null, installing: worker, waiting: null });
    const p = waitForRecordingWorker(container);
    await Promise.resolve();
    worker.setState("redundant");
    await expect(p).rejects.toThrow(/redundant/);
  });

  it("rejects after the timeout", async () => {
    vi.useFakeTimers();
    try {
      const worker = fakeWorker("installing");
      const { container } = fakeContainer({ active: null, installing: worker, waiting: null });
      const p = waitForRecordingWorker(container, 1000);
      const assertion = expect(p).rejects.toThrow(/did not activate in time/);
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
      expect(worker.listenerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
