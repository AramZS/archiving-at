// Test setup: any outbound request attempted by a test fails that test.
// Tests that need `fetch` must stub it themselves.
import net from "node:net";

globalThis.fetch = (() => {
  throw new Error("Network access is blocked in tests: fetch() was called");
}) as typeof fetch;

if (typeof process !== "undefined" && process.versions?.node) {
  net.Socket.prototype.connect = function connect() {
    throw new Error("Network access is blocked in tests: net.Socket.connect() was called");
  } as typeof net.Socket.prototype.connect;
}
