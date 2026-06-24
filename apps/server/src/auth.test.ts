import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import type { Context } from "hono";
import { describe, expect, it, vi } from "vitest";
import { createAuthResolver, createSignedAuthToken } from "./auth.js";

const now = Date.parse("2026-06-23T00:00:00.000Z");

function authContext(token: string): Context {
  return {
    req: {
      header(name: string) {
        return name.toLowerCase() === "authorization" ? `Bearer ${token}` : undefined;
      }
    }
  } as unknown as Context;
}

function headerAuthContext(headers: Record<string, string>): Context {
  return {
    req: {
      header(name: string) {
        return headers[name.toLowerCase()];
      }
    }
  } as unknown as Context;
}

function encodedJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function signedJwt(input: {
  privateKey: KeyObject;
  kid: string;
  payload: Record<string, unknown>;
}): string {
  const header = encodedJson({ alg: "RS256", kid: input.kid, typ: "JWT" });
  const payload = encodedJson(input.payload);
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  signer.end();
  return `${header}.${payload}.${signer.sign(input.privateKey).toString("base64url")}`;
}

function rsaJwk(kid = "test-key-1") {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    privateKey,
    publicJwk: {
      ...publicKey.export({ format: "jwk" }),
      alg: "RS256",
      kid,
      use: "sig"
    }
  };
}

describe("auth resolver", () => {
  it("uses the local personal subject when personal mode is enabled without external auth", async () => {
    const resolver = createAuthResolver({ IDEAMAP_AUTH_PERSONAL_MODE: "true" });

    await expect(resolver(headerAuthContext({}))).resolves.toEqual({ externalSubjectId: "local|default" });
  });

  it("lets an allowed trusted header override personal mode", async () => {
    const resolver = createAuthResolver({
      IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER: "true",
      IDEAMAP_AUTH_PERSONAL_MODE: "true"
    });

    await expect(resolver(headerAuthContext({ "x-ideamap-subject": "local|header-user" }))).resolves.toEqual({
      externalSubjectId: "local|header-user"
    });
  });

  it("authenticates provider JWTs through OIDC JWKS and caches keys", async () => {
    const { privateKey, publicJwk } = rsaJwk();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    const token = signedJwt({
      privateKey,
      kid: "test-key-1",
      payload: {
        iss: "https://auth.example.test/",
        aud: ["ideamap-api"],
        sub: "provider|user-1",
        iat: Math.floor(now / 1000) - 10,
        exp: Math.floor(now / 1000) + 300
      }
    });
    const resolver = createAuthResolver(
      {
        IDEAMAP_AUTH_JWKS_URL: "https://auth.example.test/.well-known/jwks.json",
        IDEAMAP_AUTH_ISSUER: "https://auth.example.test/",
        IDEAMAP_AUTH_AUDIENCE: "ideamap-api"
      },
      { fetch: fetchMock, now: () => now }
    );

    await expect(resolver(authContext(token))).resolves.toEqual({ externalSubjectId: "provider|user-1" });
    await expect(resolver(authContext(token))).resolves.toEqual({ externalSubjectId: "provider|user-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects provider JWTs with the wrong issuer or audience", async () => {
    const { privateKey, publicJwk } = rsaJwk();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    const token = signedJwt({
      privateKey,
      kid: "test-key-1",
      payload: {
        iss: "https://wrong.example.test/",
        aud: "wrong-api",
        sub: "provider|user-1",
        exp: Math.floor(now / 1000) + 300
      }
    });
    const resolver = createAuthResolver(
      {
        IDEAMAP_AUTH_JWKS_URL: "https://auth.example.test/.well-known/jwks.json",
        IDEAMAP_AUTH_ISSUER: "https://auth.example.test/",
        IDEAMAP_AUTH_AUDIENCE: "ideamap-api"
      },
      { fetch: fetchMock, now: () => now }
    );

    await expect(resolver(authContext(token))).resolves.toBeNull();
  });

  it("keeps internal signed tokens available when OIDC is configured", async () => {
    const secret = "test-auth-secret-32-bytes-minimum-value";
    const fetchMock = vi.fn();
    const resolver = createAuthResolver(
      {
        IDEAMAP_AUTH_TOKEN_SECRET: secret,
        IDEAMAP_AUTH_JWKS_URL: "https://auth.example.test/.well-known/jwks.json",
        IDEAMAP_AUTH_ISSUER: "https://auth.example.test/",
        IDEAMAP_AUTH_AUDIENCE: "ideamap-api"
      },
      { fetch: fetchMock, now: () => now }
    );
    const currentSeconds = Math.floor(Date.now() / 1000);
    const token = createSignedAuthToken({
      sub: "internal|user-1",
      iat: currentSeconds - 10,
      exp: currentSeconds + 300
    }, secret);

    await expect(resolver(authContext(token))).resolves.toEqual({ externalSubjectId: "internal|user-1" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
