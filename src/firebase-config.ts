export interface FirebaseWebConfig {
  readonly apiKey: string;
  readonly authDomain: string;
  readonly projectId: string;
  readonly appId: string;
}

export interface FirebaseEnvironment {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
}

export type FirebaseConfigResult =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "invalid"; readonly missing: readonly string[] }
  | { readonly kind: "configured"; readonly config: FirebaseWebConfig };

const configEnvironmentKeys = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_APP_ID",
] as const;

export function firebaseConfigFromEnvironment(
  env: FirebaseEnvironment,
): FirebaseConfigResult {
  const values = configEnvironmentKeys.map((key) => env[key]?.trim() ?? "");
  if (values.every((value) => value.length === 0)) {
    return { kind: "unconfigured" };
  }

  const missing = configEnvironmentKeys.filter((key) => !env[key]?.trim());
  if (missing.length > 0) {
    return { kind: "invalid", missing };
  }

  return {
    kind: "configured",
    config: {
      apiKey: env.VITE_FIREBASE_API_KEY!.trim(),
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN!.trim(),
      projectId: env.VITE_FIREBASE_PROJECT_ID!.trim(),
      appId: env.VITE_FIREBASE_APP_ID!.trim(),
    },
  };
}
