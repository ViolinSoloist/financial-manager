import { getApp, getApps, initializeApp } from "firebase/app";
import type { FirebaseApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from "firebase/auth";
import type { Auth, User } from "firebase/auth";
import type { FirebaseWebConfig } from "./firebase-config";

export interface FirebaseAuthClient {
  readonly app: FirebaseApp;
  readonly auth: Auth;
  readonly signIn: () => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly watchUser: (
    next: (user: User | null) => void,
    error: (cause: Error) => void,
  ) => () => void;
}

export function createFirebaseAuthClient(
  config: FirebaseWebConfig,
): FirebaseAuthClient {
  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  const auth = getAuth(app);
  auth.languageCode = "pt-BR";
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  return {
    app,
    auth,
    signIn: async () => {
      try {
        await signInWithPopup(auth, provider);
      } catch (cause) {
        if (
          typeof cause === "object" &&
          cause !== null &&
          "code" in cause &&
          cause.code === "auth/popup-blocked"
        ) {
          await signInWithRedirect(auth, provider);
          return;
        }
        throw cause;
      }
    },
    signOut: async () => {
      await signOut(auth);
    },
    watchUser: (next, error) => onAuthStateChanged(auth, next, error),
  };
}

export function firebaseAuthErrorMessage(cause: unknown): string {
  if (!(cause instanceof Error)) {
    return "Não foi possível concluir a autenticação. Tente novamente.";
  }

  const code =
    "code" in cause && typeof cause.code === "string" ? cause.code : "";
  let message: string;
  switch (code) {
    case "auth/popup-blocked":
      message =
        "O navegador bloqueou a janela do Google. Permita pop-ups para este site e tente novamente.";
      break;
    case "auth/popup-closed-by-user":
      message =
        "A janela de acesso foi fechada antes da conclusão. Se ela fechou sozinha, confira o provedor Google e os domínios autorizados no Firebase.";
      break;
    case "auth/unauthorized-domain":
      message =
        "Este domínio ainda não está autorizado no Firebase Authentication.";
      break;
    case "auth/operation-not-allowed":
      message =
        "O acesso com Google não está habilitado no projeto Firebase.";
      break;
    case "auth/network-request-failed":
      message =
        "Não foi possível conectar ao Firebase. Confira sua conexão e tente novamente.";
      break;
    default:
      message =
        "Não foi possível concluir a autenticação. Confira a configuração do Firebase e tente novamente.";
  }

  const diagnosticCode = /^auth\/[a-z0-9-]+$/.test(code)
    ? ` (código: ${code})`
    : "";
  return `${message}${diagnosticCode}`;
}
