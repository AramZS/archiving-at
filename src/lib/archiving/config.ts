import { resolveCorsProxy } from "./corsProxy";

/** The only place the default CORS proxy URL appears in src/. */
export const DEFAULT_CORS_PROXY = "https://cors-proxy.webrecorder.net/proxy/";

export const corsProxyConfig = resolveCorsProxy(
  import.meta.env.VITE_CORS_PROXY_PREFIX,
  DEFAULT_CORS_PROXY,
);
