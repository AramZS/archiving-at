import { RECORDER_SCRIPT_URL, RECORDING_SCOPE, RECORDING_SW_URL } from "./recordingScope";

export interface LoaderEnv {
  document: Document;
  registry: CustomElementRegistry;
  legacyWaitMs?: number;
}

const RECORDER_ELEMENT = "archive-web-page";
const VIEWER_ELEMENT = "replay-web-page";
const DEFAULT_LEGACY_WAIT_MS = 5000;

let inFlight: Promise<void> | null = null;

function defaultEnv(): LoaderEnv {
  return { document, registry: customElements };
}

function waitForViewerElement(registry: CustomElementRegistry, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    registry.whenDefined(VIEWER_ELEMENT).then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

/** Installs an own `define` that skips names that are already defined. Returns a remover. */
function installDefineGuard(registry: CustomElementRegistry): () => void {
  const original = registry.define.bind(registry);
  const guard = ((name: string, ctor: CustomElementConstructor, options?: ElementDefinitionOptions) => {
    if (registry.get(name)) return;
    original(name, ctor, options);
  }) as CustomElementRegistry["define"];
  Object.defineProperty(registry, "define", {
    value: guard,
    configurable: true,
    writable: true,
  });
  return () => {
    if (Object.getOwnPropertyDescriptor(registry, "define")?.value === guard) {
      delete (registry as unknown as Record<string, unknown>).define;
    }
  };
}

async function load(env: LoaderEnv): Promise<void> {
  const { document: doc, registry } = env;
  await waitForViewerElement(registry, env.legacyWaitMs ?? DEFAULT_LEGACY_WAIT_MS);

  if (registry.get(RECORDER_ELEMENT)) return;

  const removeGuard = installDefineGuard(registry);
  await new Promise<void>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = RECORDER_SCRIPT_URL;
    script.addEventListener("load", () => {
      removeGuard();
      if (registry.get(RECORDER_ELEMENT)) {
        resolve();
      } else {
        reject(new Error(`The recorder script loaded but <${RECORDER_ELEMENT}> is not defined`));
      }
    });
    script.addEventListener("error", () => {
      removeGuard();
      script.remove();
      reject(new Error(`The recorder script ${RECORDER_SCRIPT_URL} could not be loaded`));
    });
    doc.head.appendChild(script);
  });
}

export function ensureRecorderLoaded(env: LoaderEnv = defaultEnv()): Promise<void> {
  if (env.registry.get(RECORDER_ELEMENT)) return Promise.resolve();
  if (inFlight) return inFlight;

  const promise = load(env).catch((err: unknown) => {
    if (inFlight === promise) inFlight = null;
    throw err;
  });
  inFlight = promise;
  return promise;
}

export async function registerRecordingWorker(container?: ServiceWorkerContainer): Promise<void> {
  if (!container) {
    throw new Error("Service workers are not available in this browser or context");
  }
  await container.register(RECORDING_SW_URL, { scope: RECORDING_SCOPE });
}

/**
 * Resolves once the Recording_Worker registered at RECORDING_SCOPE is active.
 *
 * The page hosting the recorder is outside RECORDING_SCOPE, so
 * `navigator.serviceWorker.ready` never resolves for it. This looks up the
 * registration for the scope directly instead.
 */
export async function waitForRecordingWorker(
  container?: ServiceWorkerContainer,
  timeoutMs = 30_000,
): Promise<void> {
  if (!container) {
    throw new Error("Service workers are not available in this browser or context");
  }
  // A relative clientURL is resolved against the page's base URL.
  const registration = await container.getRegistration(RECORDING_SCOPE);
  if (!registration) {
    throw new Error(`No service worker is registered for ${RECORDING_SCOPE}`);
  }
  if (registration.active) return;

  const pending = registration.installing ?? registration.waiting;
  if (!pending) {
    throw new Error(`The service worker for ${RECORDING_SCOPE} has no installing or waiting worker`);
  }

  const worker: ServiceWorker = pending;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.removeEventListener("statechange", onChange);
      reject(new Error(`The service worker for ${RECORDING_SCOPE} did not activate in time`));
    }, timeoutMs);
    function onChange() {
      if (worker.state === "activated") {
        clearTimeout(timer);
        worker.removeEventListener("statechange", onChange);
        resolve();
      } else if (worker.state === "redundant") {
        clearTimeout(timer);
        worker.removeEventListener("statechange", onChange);
        reject(new Error(`The service worker for ${RECORDING_SCOPE} became redundant`));
      }
    }
    worker.addEventListener("statechange", onChange);
    onChange();
  });
}
