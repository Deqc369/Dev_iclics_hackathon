// Browser shim for the Node `events` builtin.
//
// Why it exists: `@meshsdk/core` pulls `cbor@10` (through `@harmoniclabs/uplc`)
// and `cbor` builds its encoder with `class Encoder extends stream.Transform`.
// The browser build of `stream` that Vite can reach — `readable-stream`, which
// ships inside Mesh's own dependency tree — is the real Node implementation, and
// it is built on `require('events').EventEmitter`. Vite cannot resolve the
// `events` builtin (no npm package by that name is installed here), so it
// rewrites the import to an empty module and `class Readable extends undefined`
// throws the blank-page error "Class extends value undefined is not a
// constructor or null" before React ever mounts.
//
// So this is the smallest faithful EventEmitter: the surface `readable-stream`
// v2 and its consumers actually call. It is a plain function (not a class)
// because `readable-stream` invokes its parent with `Stream.call(this)`.
//
// It is not a protocol decision and it does no I/O: events only order the CBOR
// encoder's chunks in memory.

export type Listener = (...args: unknown[]) => void;

type ListenerEntry = { readonly listener: Listener; readonly once: boolean };

/** Node's default; kept as a plain field so `setMaxListeners` has something to set. */
const DEFAULT_MAX_LISTENERS = 10;

export function EventEmitter(this: EventEmitter): void {
  // Callable both as `new EventEmitter()` and as `EventEmitter.call(this)`.
  Object.defineProperty(this, "_events", {
    value: Object.create(null) as Record<string, ListenerEntry[]>,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(this, "_maxListeners", {
    value: DEFAULT_MAX_LISTENERS,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface EventEmitter {
  _events: Record<string, ListenerEntry[]>;
  _maxListeners: number;
}

function store(emitter: EventEmitter): Record<string, ListenerEntry[]> {
  if (emitter._events === undefined) EventEmitter.call(emitter);
  return emitter._events;
}

function add(emitter: EventEmitter, name: string, listener: Listener, once: boolean): void {
  if (typeof listener !== "function") {
    throw new TypeError("El listener de un evento debe ser una función.");
  }
  const events = store(emitter);
  (events[name] ??= []).push({ listener, once });
}

function remove(emitter: EventEmitter, name: string, listener: Listener | undefined): void {
  const events = store(emitter);
  const entries = events[name];
  if (entries === undefined) return;
  if (listener === undefined) {
    delete events[name];
    return;
  }
  const kept = entries.filter((entry) => entry.listener !== listener);
  if (kept.length === 0) delete events[name];
  else events[name] = kept;
}

EventEmitter.prototype.on = function on(this: EventEmitter, name: string, listener: Listener) {
  add(this, name, listener, false);
  return this;
};

EventEmitter.prototype.addListener = EventEmitter.prototype.on;

EventEmitter.prototype.prependListener = function prependListener(
  this: EventEmitter,
  name: string,
  listener: Listener,
) {
  const events = store(this);
  const entries = events[name];
  const entry = { listener, once: false };
  if (entries === undefined) events[name] = [entry];
  else entries.unshift(entry);
  return this;
};

EventEmitter.prototype.once = function once(this: EventEmitter, name: string, listener: Listener) {
  add(this, name, listener, true);
  return this;
};

EventEmitter.prototype.off = function off(
  this: EventEmitter,
  name: string,
  listener: Listener,
) {
  remove(this, name, listener);
  return this;
};

EventEmitter.prototype.removeListener = function removeListener(
  this: EventEmitter,
  name: string,
  listener: Listener,
) {
  remove(this, name, listener);
  return this;
};

EventEmitter.prototype.removeAllListeners = function removeAllListeners(
  this: EventEmitter,
  name?: string,
) {
  const events = store(this);
  if (name === undefined) {
    for (const key of Object.keys(events)) delete events[key];
  } else {
    delete events[name];
  }
  return this;
};

EventEmitter.prototype.emit = function emit(
  this: EventEmitter,
  name: string,
  ...args: unknown[]
): boolean {
  const events = store(this);
  const entries = events[name] === undefined ? [] : [...events[name]];
  if (entries.length === 0) {
    // Node rethrows an unhandled `error`: keep that, it is what surfaces bugs.
    if (name === "error") {
      const [first] = args;
      throw first instanceof Error ? first : new Error(String(first));
    }
    return false;
  }
  for (const entry of entries) {
    if (entry.once) remove(this, name, entry.listener);
    entry.listener.apply(this, args);
  }
  return true;
};

EventEmitter.prototype.listenerCount = function listenerCount(
  this: EventEmitter,
  name: string,
): number {
  return (store(this)[name] ?? []).length;
};

EventEmitter.prototype.listeners = function listeners(this: EventEmitter, name: string): Listener[] {
  return (store(this)[name] ?? []).map((entry) => entry.listener);
};

EventEmitter.prototype.rawListeners = EventEmitter.prototype.listeners;

EventEmitter.prototype.eventNames = function eventNames(this: EventEmitter): string[] {
  return Object.keys(store(this));
};

EventEmitter.prototype.setMaxListeners = function setMaxListeners(
  this: EventEmitter,
  count: number,
) {
  this._maxListeners = count;
  return this;
};

EventEmitter.prototype.getMaxListeners = function getMaxListeners(this: EventEmitter): number {
  return this._maxListeners ?? DEFAULT_MAX_LISTENERS;
};

// Vite's alias replaces the bare specifier, and the CJS consumers it serves
// (`readable-stream`, `cbor`) reach the class as `require('events').EventEmitter`
// and as `require('events').default.EventEmitter`.
export default { EventEmitter };
