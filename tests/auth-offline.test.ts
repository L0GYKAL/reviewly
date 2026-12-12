import { expect, test } from "bun:test";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";

import { Tauri, type TauriShape } from "@/effect/Tauri";
import { Auth, AuthLive, authStore } from "@/effect/services/Auth";

test("a saved GitHub session stays open during an outage and recovers on retry", async () => {
  const before = authStore.get();
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => "github.com", setItem: () => undefined },
  });
  const viewer = { login: "reviewer", name: null, avatar_url: "", html_url: "" };
  let response: unknown = { signed_in: true, offline: true, viewer: null, host: "github.com" };
  const backend = Layer.succeed(Tauri, {
    native: false,
    invoke: <A>(command: string, _args: Record<string, unknown>, schema: Schema.Codec<A, unknown>) => {
      return Effect.sync(() => {
        expect(command).toBe("auth_status");
        return response;
      }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)), Effect.orDie);
    },
    events: () => { throw new Error("Unexpected event subscription"); },
    listen: () => { throw new Error("Unexpected event listener"); },
  } satisfies TauriShape);
  const runtime = ManagedRuntime.make(AuthLive.pipe(Layer.provide(backend)));
  const probe = () => runtime.runPromise(Effect.flatMap(Auth, (auth) => auth.bootstrap));

  try {
    await probe();
    expect(authStore.get()).toMatchObject({ loading: false, signedIn: true, offline: true });

    response = { signed_in: true, offline: false, viewer, host: "github.com" };
    await probe();
    expect(authStore.get()).toMatchObject({ signedIn: true, offline: false, viewer });

    response = { signed_in: false, offline: false, viewer: null, host: "github.com" };
    await probe();
    expect(authStore.get()).toMatchObject({ signedIn: false, offline: false, viewer: null });
  } finally {
    await runtime.dispose();
    authStore.set(before);
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
