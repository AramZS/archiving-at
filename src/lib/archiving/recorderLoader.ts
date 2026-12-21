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
