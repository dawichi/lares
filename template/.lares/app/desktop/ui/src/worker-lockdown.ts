/**
 * Runs first in the Vega-Lite compile worker (LARES-042): the worker gets no way to make a request.
 * It only ever receives a chart spec (never vault rows, the token or the read API) and returns JSON.
 * The worker realm is deliberately not frozen: vega-lite patches Set.prototype at import. The page realm is.
 */
const scope = globalThis as unknown as Record<string, unknown>;
// A plain function (not an arrow), so `new XMLHttpRequest()` reaches it and throws this message too.
function refuse(): never {
  throw new Error("The chart compiler can't make requests.");
}
for (const name of [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "importScripts",
  "Request",
  "WebTransport",
]) {
  Object.defineProperty(scope, name, { value: refuse, writable: false, configurable: false, enumerable: false });
}

export {};
