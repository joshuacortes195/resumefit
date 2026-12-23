// every way a worker has to reach the network or start something that could
const WAYS_OUT = ["fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "WebTransport", "EventSource", "Worker", "importScripts"];

// takes all of them away for good. whatever runs in the worker after this can only talk to the page that started it
export function cutNetwork(world: object): void {
  for (const name of WAYS_OUT) if (name in world) Object.defineProperty(world, name, { value: undefined, writable: false, configurable: false });
}
