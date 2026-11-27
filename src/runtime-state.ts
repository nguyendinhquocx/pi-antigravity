// Cross-module-instance shared runtime state.
//
// Li's extension loader creates each extension's jiti instance with
// `moduleCache:false`, and jiti rewrites dynamic import() into jitiImport —
// so a lazily imported module is re-executed per import path instead of
// sharing the static start-time module instance. Any mutable state that must
// stay consistent across the static registration world and the lazily loaded
// runtime world (catalog, balancer, diagnostics, enum caches, trajectory
// map) therefore has to live in a process-wide registry, not module scope.
const REGISTRY = Symbol.for("pi-antigravity:runtime-state");

type StateRegistry = Record<string, unknown>;

function registry(): StateRegistry {
  const holder = globalThis as typeof globalThis & { [REGISTRY]?: StateRegistry };
  return (holder[REGISTRY] ??= {});
}

/** Get (or lazily initialize) process-wide shared state for `key`. */
export function sharedState<T>(key: string, init: () => T): T {
  const store = registry();
  if (!(key in store)) store[key] = init();
  return store[key] as T;
}
