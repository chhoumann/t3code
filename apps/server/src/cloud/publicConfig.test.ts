import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

import { makeCloudCliOAuthConfig, resolveRelayClientTracingConfig } from "./publicConfig.ts";

const provideEnv = (env: Readonly<Record<string, string>>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })));

it.effect("derives direct Clerk OAuth endpoints from statically injected public config", () =>
  Effect.gen(function* () {
    const config = yield* makeCloudCliOAuthConfig({
      clerkPublishableKeyFallback: "pk_test_Y2xlcmsuZXhhbXBsZS50ZXN0JA==",
      clerkCliOAuthClientIdFallback: "oauth_client_embedded",
    }).pipe(provideEnv({}));

    assert.deepEqual(config, {
      tokenEndpoint: "https://clerk.example.test/oauth/token",
      deviceAuthorizationEndpoint: "https://clerk.example.test/oauth/device_authorization",
      clientId: "oauth_client_embedded",
      loopbackPort: 34338,
      redirectUri: "http://127.0.0.1:34338/callback",
      scopes: ["openid", "profile", "email", "offline_access"],
    });
  }),
);

it("relay tracing exports to any OTLP receiver, with or without headers", () => {
  const env = { T3CODE_RELAY_CLIENT_OTLP_TRACES_URL: "https://otel.example.test/v1/traces" };

  assert.deepEqual(resolveRelayClientTracingConfig(env, {}), {
    tracesUrl: "https://otel.example.test/v1/traces",
  });
  assert.deepEqual(
    resolveRelayClientTracingConfig(
      { ...env, T3CODE_RELAY_CLIENT_OTLP_TRACES_HEADERS: "x-api-key=runtime" },
      { tracesHeaders: "x-api-key=embedded" },
    ),
    {
      tracesUrl: "https://otel.example.test/v1/traces",
      tracesHeaders: { "x-api-key": "runtime" },
    },
  );
  assert.deepEqual(
    resolveRelayClientTracingConfig({}, { tracesUrl: env.T3CODE_RELAY_CLIENT_OTLP_TRACES_URL }),
    { tracesUrl: "https://otel.example.test/v1/traces" },
  );
  assert.equal(
    resolveRelayClientTracingConfig(
      {
        ...env,
        T3CODE_RELAY_CLIENT_OTLP_TRACES_HEADERS: "x-api-key=runtime",
        T3CODE_TELEMETRY_ENABLED: "false",
      },
      {},
    ),
    null,
  );
});

it("relay tracing stays off when nothing names a receiver", () => {
  assert.equal(resolveRelayClientTracingConfig({}, {}), null);
});
