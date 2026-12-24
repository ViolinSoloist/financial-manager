import { describe, expect, it } from "vitest";
import { firebaseAuthErrorMessage } from "./firebase-auth";
import { firebaseConfigFromEnvironment } from "./firebase-config";

describe("firebaseConfigFromEnvironment", () => {
  it("uses local-only mode when no Firebase settings are present", () => {
    expect(firebaseConfigFromEnvironment({})).toEqual({
      kind: "unconfigured",
    });
  });

  it("reports missing settings instead of partially initializing Firebase", () => {
    expect(
      firebaseConfigFromEnvironment({
        VITE_FIREBASE_API_KEY: "key",
      }),
    ).toEqual({
      kind: "invalid",
      missing: [
        "VITE_FIREBASE_AUTH_DOMAIN",
        "VITE_FIREBASE_PROJECT_ID",
        "VITE_FIREBASE_APP_ID",
      ],
    });
  });

  it("accepts a complete configuration after trimming values", () => {
    expect(
      firebaseConfigFromEnvironment({
        VITE_FIREBASE_API_KEY: " key ",
        VITE_FIREBASE_AUTH_DOMAIN: " example.firebaseapp.com ",
        VITE_FIREBASE_PROJECT_ID: " project ",
        VITE_FIREBASE_APP_ID: " app ",
      }),
    ).toEqual({
      kind: "configured",
      config: {
        apiKey: "key",
        authDomain: "example.firebaseapp.com",
        projectId: "project",
        appId: "app",
      },
    });
  });
});

describe("firebaseAuthErrorMessage", () => {
  it("explains provider configuration errors in Portuguese", () => {
    expect(
      firebaseAuthErrorMessage(
        Object.assign(new Error("not enabled"), {
          code: "auth/operation-not-allowed",
        }),
      ),
    ).toContain("não está habilitado");
  });

  it("shows Firebase's diagnostic code for popup failures", () => {
    expect(
      firebaseAuthErrorMessage(
        Object.assign(new Error("popup closed"), {
          code: "auth/popup-closed-by-user",
        }),
      ),
    ).toContain("código: auth/popup-closed-by-user");
  });
});
