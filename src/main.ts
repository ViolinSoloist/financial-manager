import { initializeAnalyticsPage } from "./analytics-page";
import { initializeBudgetPage } from "./budget-page";
import { initializeDashboardPage } from "./dashboard-page";
import { initializeCreditCardsPage } from "./credit-cards-page";
import { initializeDemoDataPage } from "./demo-data-page";
import { firebaseConfigFromEnvironment } from "./firebase-config";
import { notifyFinancialDataChanged } from "./financial-data-events";
import { initializeFixedTemplatesPage } from "./fixed-templates-page";
import { initializeInvestmentPage } from "./investment-page";
import { initializeSettingsPage, loadCategoryCatalog } from "./settings-page";
import { initializeTransactionPage } from "./transaction-page";
import { navigationRouteFor, routeFromHash } from "./routes";
import {
  hasLegacyFinancialData,
  legacyMigrationDecisionKey,
  legacyMigrationOwnerKey,
  migrateLegacyFinancialRecords,
  readLegacyFinancialRecords,
} from "./sync/legacy-migration";
import {
  recordCountByKind,
} from "./sync/data-state";
import { initializeConflictResolutionPage } from "./sync/conflicts-page";
import type { SyncStatus } from "./sync/firebase-sync";
import { UserScopedStorage } from "./storage/user-scoped-storage";
import type { RemovableKeyValueStorage } from "./storage/user-scoped-storage";
import type { User } from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import { initializeProfileDialog } from "./profile-dialog";
import { initializeUiEnhancements } from "./ui-enhancements";

initializeProfileDialog();
initializeUiEnhancements();

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  }
  return element;
}

const applicationShell =
  requiredElement<HTMLElement>("#application-shell");
const authGate = requiredElement<HTMLElement>("#auth-gate");
const authGateTitle = requiredElement<HTMLElement>("#auth-gate-title");
const authGateCopy = requiredElement<HTMLElement>("#auth-gate-copy");
const authGateError = requiredElement<HTMLElement>("#auth-gate-error");
const authGateFootnote = requiredElement<HTMLElement>("#auth-gate-footnote");
const signInButton =
  requiredElement<HTMLButtonElement>("#google-sign-in");
const signOutButton =
  requiredElement<HTMLButtonElement>("#google-sign-out");
const accountStatus =
  requiredElement<HTMLElement>("#account-sync-status");
const accountError = requiredElement<HTMLElement>("#account-error");
const accountEmail = requiredElement<HTMLElement>("#account-email");
const accountLegacyNote =
  requiredElement<HTMLElement>("#account-legacy-note");
const legacyImportAgain =
  requiredElement<HTMLButtonElement>("#legacy-import-again");
const legacyMigrationPanel =
  requiredElement<HTMLElement>("#legacy-migration-panel");
const legacyMigrationSummary =
  requiredElement<HTMLElement>("#legacy-migration-summary");
const legacyMigrationError =
  requiredElement<HTMLElement>("#legacy-migration-error");
const legacyMigrateButton =
  requiredElement<HTMLButtonElement>("#legacy-migrate");
const legacySkipButton =
  requiredElement<HTMLButtonElement>("#legacy-skip");
const greetingName = requiredElement<HTMLElement>("#greeting-name");
const greetingDate = requiredElement<HTMLElement>("#greeting-date");

let greetingDateTimer: number | undefined;

function formatGreetingDate(date: Date): string {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
  return formatted.charAt(0).toLocaleUpperCase("pt-BR") + formatted.slice(1);
}

function updateGreetingDate(): void {
  const now = new Date();
  greetingDate.textContent = formatGreetingDate(now);

  if (greetingDateTimer !== undefined) {
    window.clearTimeout(greetingDateTimer);
  }
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    1,
  );
  greetingDateTimer = window.setTimeout(
    updateGreetingDate,
    Math.max(1_000, nextMidnight.getTime() - now.getTime()),
  );
}

updateGreetingDate();
window.addEventListener("focus", updateGreetingDate);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    updateGreetingDate();
  }
});

let startedForUser: string | null | undefined;
let activeUser: User | null = null;
let activeStorage: UserScopedStorage | null = null;
let activeDatabase: Firestore | null = null;
let activeSync: {
  resolveConflict: (
    key: string,
    choice: "local" | "remote",
  ) => Promise<void>;
} | null = null;
let applicationInitialized = false;

interface PendingMigration {
  readonly user: User;
  readonly storage: UserScopedStorage;
  readonly database: Firestore;
  readonly alreadyRunning: boolean;
}

let pendingMigration: PendingMigration | null = null;

function updateIdentity(user: User | null, localOnly: boolean): void {
  const displayName = localOnly
    ? "Perfil local"
    : user?.displayName?.trim() || user?.email?.split("@")[0] || "Conta Google";
  const firstName = displayName.split(/\s+/)[0] ?? displayName;
  const initials = displayName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase("pt-BR") ?? "")
    .join("");

  for (const name of document.querySelectorAll<HTMLElement>("[data-user-name]")) {
    name.textContent = displayName;
  }
  for (const subtitle of document.querySelectorAll<HTMLElement>(
    "[data-user-subtitle]",
  )) {
    subtitle.textContent = localOnly
      ? "Somente neste navegador"
      : "Conta Google";
  }
  for (const avatar of document.querySelectorAll<HTMLElement>(
    "[data-user-avatar]",
  )) {
    avatar.textContent = initials || "O";
    const photoUrl = user?.photoURL;
    if (photoUrl?.startsWith("https://")) {
      const image = document.createElement("img");
      image.className = "avatar-photo";
      image.src = photoUrl;
      image.alt = "";
      image.setAttribute("aria-hidden", "true");
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => image.remove(), { once: true });
      avatar.append(image);
    }
  }
  greetingName.textContent = localOnly
    ? "Organize suas finanças"
    : `Olá, ${firstName}`;

  accountEmail.textContent = user?.email ?? "";
  accountEmail.hidden = !user?.email;
  signOutButton.hidden = !user;
  accountLegacyNote.hidden = true;
  legacyImportAgain.hidden = true;
}

function updateNavigationIndicator(
  route: string,
  selectedNavigationRoute: string | null,
): void {
  const sideNav = requiredElement<HTMLElement>(".side-nav");
  const activeSidebarLink = Array.from(
    sideNav.querySelectorAll<HTMLAnchorElement>(".nav-link"),
  ).find((link) => link.dataset.route === route);
  if (activeSidebarLink) {
    const linkBounds = activeSidebarLink.getBoundingClientRect();
    const navBounds = sideNav.getBoundingClientRect();
    sideNav.dataset.indicatorHidden = String(linkBounds.height === 0);
    sideNav.style.setProperty(
      "--nav-indicator-offset",
      `${linkBounds.top - navBounds.top}px`,
    );
    sideNav.style.setProperty(
      "--nav-indicator-height",
      `${linkBounds.height}px`,
    );
  } else {
    sideNav.dataset.indicatorHidden = "true";
  }

  const mobileNav = requiredElement<HTMLElement>(".mobile-nav");
  const activeMobileLink = Array.from(
    mobileNav.querySelectorAll<HTMLAnchorElement>("a"),
  ).find(
    (link) =>
      link.dataset.route === route ||
      (selectedNavigationRoute !== null &&
        link.dataset.routeGroup === selectedNavigationRoute),
  );
  if (activeMobileLink) {
    const linkBounds = activeMobileLink.getBoundingClientRect();
    const navBounds = mobileNav.getBoundingClientRect();
    mobileNav.dataset.indicatorHidden = String(linkBounds.width === 0);
    mobileNav.style.setProperty(
      "--nav-indicator-offset",
      `${linkBounds.left - navBounds.left}px`,
    );
    mobileNav.style.setProperty(
      "--nav-indicator-width",
      `${linkBounds.width}px`,
    );
  } else {
    mobileNav.dataset.indicatorHidden = "true";
  }
}

function renderRoute(): void {
  const pages = Array.from(
    document.querySelectorAll<HTMLElement>("[data-page]"),
  );
  const routeLinks = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("[data-route]"),
  );
  const route = routeFromHash(window.location.hash);
  const activePage = pages.find((page) => page.dataset.page === route);

  if (!activePage) {
    throw new Error(`A página "${route}" não foi encontrada no documento.`);
  }

  for (const page of pages) {
    page.hidden = page !== activePage;
  }

  const selectedNavigationRoute = navigationRouteFor(route);
  for (const link of routeLinks) {
    const isCurrent =
      link.dataset.route === route ||
      (selectedNavigationRoute !== null &&
        link.dataset.routeGroup === selectedNavigationRoute);

    link.classList.toggle("current", isCurrent);
    if (isCurrent) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  updateNavigationIndicator(route, selectedNavigationRoute);

  document.title = `Organiza — ${activePage.dataset.title ?? "Finanças pessoais"}`;
}

function initializeApplication(storage: RemovableKeyValueStorage): void {
  initializeSettingsPage(storage);
  initializeCreditCardsPage(storage);
  const fixedTemplateCatalog = initializeFixedTemplatesPage(storage);
  initializeTransactionPage(fixedTemplateCatalog, storage);
  initializeDashboardPage(fixedTemplateCatalog, storage);
  initializeAnalyticsPage(fixedTemplateCatalog, storage);
  initializeBudgetPage(storage);
  initializeInvestmentPage(storage);
  initializeDemoDataPage(storage);

  window.addEventListener("hashchange", renderRoute);
  window.addEventListener(
    "resize",
    () => {
      const route = routeFromHash(window.location.hash);
      updateNavigationIndicator(route, navigationRouteFor(route));
    },
    { passive: true },
  );
  renderRoute();
}

function showGate(
  title: string,
  copy: string,
  error?: string,
  canSignIn = false,
): void {
  applicationShell.hidden = true;
  authGate.hidden = false;
  authGateTitle.textContent = title;
  authGateCopy.textContent = copy;
  authGateError.textContent = error ?? "";
  authGateError.hidden = !error;
  authGateFootnote.hidden = !canSignIn;
  signInButton.hidden = !canSignIn;
  legacyMigrationPanel.hidden = true;
}

function updateSyncStatus(status: SyncStatus): void {
  accountStatus.textContent = status.message;
  accountStatus.dataset.syncState = status.indicator;
}

function setSignInBusy(isBusy: boolean): void {
  signInButton.disabled = isBusy;
  signInButton.textContent = isBusy
    ? "Conectando com o Google…"
    : "Entrar com Google";
}

function startLocalMode(): void {
  updateIdentity(null, true);
  accountStatus.textContent =
    "Firebase não configurado. Seus registros ficam apenas neste navegador.";
  signOutButton.hidden = true;
  applicationShell.hidden = false;
  authGate.hidden = true;
  initializeApplication(window.localStorage);
}

function summarizeLegacyData(
  counts: ReturnType<typeof recordCountByKind>,
): string {
  return [
    `${counts.transaction} ${counts.transaction === 1 ? "lançamento" : "lançamentos"}`,
    `${counts.template} ${counts.template === 1 ? "compromisso" : "compromissos"}`,
    `${counts.budget} ${counts.budget === 1 ? "orçamento" : "orçamentos"}`,
    `${counts.asset} ${counts.asset === 1 ? "saldo financeiro" : "saldos financeiros"}`,
    `${counts["category-catalog"]} ${counts["category-catalog"] === 1 ? "categoria personalizada" : "categorias personalizadas"}`,
  ].join(" · ");
}

function updateLegacyImportButton(
  user: User,
  storage: UserScopedStorage,
): void {
  const owner = window.localStorage.getItem(legacyMigrationOwnerKey);
  const decision = storage.getItem(legacyMigrationDecisionKey);
  const canImport =
    hasLegacyFinancialData(window.localStorage) &&
    owner === user.uid &&
    decision === "skipped";
  legacyImportAgain.hidden = !canImport;
}

async function startFirebaseSession(
  user: User,
  storage: UserScopedStorage,
  database: Firestore,
  legacyNote?: string,
): Promise<void> {
  updateIdentity(user, false);
  accountError.hidden = true;
  if (legacyNote) {
    accountLegacyNote.textContent = legacyNote;
    accountLegacyNote.hidden = false;
  }
  updateLegacyImportButton(user, storage);

  if (!applicationInitialized) {
    try {
      loadCategoryCatalog(storage);
      const { FirebaseFinancialSync } = await import("./sync/firebase-sync");
      const renderConflicts = initializeConflictResolutionPage(
        async (key, choice) => {
          if (!activeSync) {
            throw new Error("A sincronização ainda não está disponível.");
          }
          await activeSync.resolveConflict(key, choice);
        },
      );
      const coordinator = new FirebaseFinancialSync({
        database,
        userId: user.uid,
        storage,
        onStatus: updateSyncStatus,
        onConflicts: renderConflicts,
      });
      activeSync = coordinator;
      coordinator.start();
    } catch (cause) {
      console.error("Firebase synchronization setup error", cause);
      activeSync = null;
      updateSyncStatus({
        indicator: "error",
        message:
          cause instanceof Error
            ? cause.message
            : "Não foi possível iniciar a sincronização. Os dados locais foram preservados.",
      });
    }
    initializeApplication(storage);
    applicationInitialized = true;
  }

  applicationShell.hidden = false;
  authGate.hidden = true;
}

function showLegacyMigration(
  user: User,
  storage: UserScopedStorage,
  database: Firestore,
  alreadyRunning: boolean,
): void {
  pendingMigration = { user, storage, database, alreadyRunning };
  showGate(
    "Transfira os dados deste navegador",
    "Encontramos dados criados antes do login. Escolha se quer copiá-los para esta conta Google.",
  );
  legacyMigrationPanel.hidden = false;
  legacyMigrationError.hidden = true;
  legacyMigrateButton.disabled = false;
  try {
    loadCategoryCatalog(window.localStorage);
    const records = readLegacyFinancialRecords(window.localStorage);
    const counts = recordCountByKind(records);
    legacyMigrationSummary.textContent =
      records.size > 0
        ? summarizeLegacyData(counts)
        : "Há dados salvos, mas não há registros financeiros para transferir.";
  } catch (cause) {
    legacyMigrationSummary.textContent =
      "Há dados antigos, mas eles não passaram pela validação necessária para transferência.";
    legacyMigrationError.textContent =
      cause instanceof Error
        ? cause.message
        : "Os dados não foram alterados. Você pode continuar sem importá-los.";
    legacyMigrationError.hidden = false;
    legacyMigrateButton.disabled = true;
  }
}

async function finishLegacyMigration(importData: boolean): Promise<void> {
  const context = pendingMigration;
  if (!context) {
    return;
  }
  legacyMigrationError.hidden = true;
  legacyMigrateButton.disabled = true;
  legacySkipButton.disabled = true;
  try {
    if (importData) {
      migrateLegacyFinancialRecords(window.localStorage, context.storage);
      context.storage.setItem(legacyMigrationDecisionKey, "imported");
    } else {
      context.storage.setItem(legacyMigrationDecisionKey, "skipped");
    }
    const owner = window.localStorage.getItem(legacyMigrationOwnerKey);
    if (owner === null) {
      window.localStorage.setItem(legacyMigrationOwnerKey, context.user.uid);
    } else if (owner !== context.user.uid) {
      throw new Error(
        "Os dados antigos deste navegador já foram associados a outra conta e não foram transferidos.",
      );
    }

    pendingMigration = null;
    if (context.alreadyRunning) {
      applicationShell.hidden = false;
      authGate.hidden = true;
      updateLegacyImportButton(context.user, context.storage);
      if (importData) {
        notifyFinancialDataChanged();
      }
    } else {
      await startFirebaseSession(
        context.user,
        context.storage,
        context.database,
      );
    }
  } catch (cause) {
    legacyMigrationError.textContent =
      cause instanceof Error
        ? cause.message
        : "A transferência falhou. Os dados deste navegador foram mantidos.";
    legacyMigrationError.hidden = false;
    legacyMigrateButton.disabled = false;
  } finally {
    legacySkipButton.disabled = false;
  }
}

async function prepareSignedInUser(
  user: User,
  app: import("firebase/app").FirebaseApp,
  authErrorMessage: (cause: unknown) => string,
): Promise<void> {
  activeUser = user;
  const storage = new UserScopedStorage(window.localStorage, user.uid);
  activeStorage = storage;
  let database: Firestore;
  try {
    const { createFirestoreClient } = await import("./firebase-sync-store");
    database = createFirestoreClient(app);
  } catch (cause) {
    console.error("Firestore initialization error", cause);
    updateIdentity(user, false);
    updateSyncStatus({
      indicator: "error",
      message:
        cause instanceof Error
          ? cause.message
          : "Não foi possível iniciar a sincronização. Os dados locais foram preservados.",
    });
    applicationShell.hidden = false;
    authGate.hidden = true;
    initializeApplication(storage);
    applicationInitialized = true;
    return;
  }
  activeDatabase = database;

  const legacyOwner = window.localStorage.getItem(legacyMigrationOwnerKey);
  const legacyDecision = storage.getItem(legacyMigrationDecisionKey);
  const legacyExists = hasLegacyFinancialData(window.localStorage);
  if (legacyExists && legacyOwner !== null && legacyOwner !== user.uid) {
    await startFirebaseSession(
      user,
      storage,
      database,
      "Dados antigos deste navegador estão associados a outra conta; eles não foram carregados nem transferidos.",
    );
    return;
  }
  if (
    legacyExists &&
    legacyDecision === null &&
    (legacyOwner === null || legacyOwner === user.uid)
  ) {
    showLegacyMigration(user, storage, database, false);
    return;
  }

  try {
    await startFirebaseSession(user, storage, database);
  } catch (cause) {
    showGate(
      "Não foi possível abrir sua conta",
      "Os dados locais foram preservados. Tente novamente.",
      authErrorMessage(cause),
      true,
    );
  }
}

legacyMigrateButton.addEventListener("click", () => {
  void finishLegacyMigration(true);
});
legacySkipButton.addEventListener("click", () => {
  void finishLegacyMigration(false);
});
legacyImportAgain.addEventListener("click", () => {
  if (activeUser && activeStorage && activeDatabase) {
    showLegacyMigration(
      activeUser,
      activeStorage,
      activeDatabase,
      true,
    );
  }
});

const firebaseConfig = firebaseConfigFromEnvironment(import.meta.env);
if (firebaseConfig.kind === "unconfigured") {
  startLocalMode();
} else if (firebaseConfig.kind === "invalid") {
  const missing = firebaseConfig.missing.join(", ");
  showGate(
    "Configuração do Firebase incompleta",
    "Complete as variáveis de ambiente para habilitar o acesso seguro.",
    `Faltam: ${missing}`,
  );
} else {
  showGate(
    "Preparando o acesso seguro",
    "Aguarde enquanto conectamos ao Firebase.",
  );
  void import("./firebase-auth")
    .then(({ createFirebaseAuthClient, firebaseAuthErrorMessage }) => {
      try {
        const client = createFirebaseAuthClient(firebaseConfig.config);
        signInButton.addEventListener("click", async () => {
          authGateError.hidden = true;
          setSignInBusy(true);
          try {
            await client.signIn();
          } catch (cause) {
            authGateError.textContent = firebaseAuthErrorMessage(cause);
            authGateError.hidden = false;
          } finally {
            setSignInBusy(false);
          }
        });

        signOutButton.addEventListener("click", async () => {
          accountError.hidden = true;
          signOutButton.disabled = true;
          try {
            await client.signOut();
          } catch (cause) {
            accountError.textContent = firebaseAuthErrorMessage(cause);
            accountError.hidden = false;
          } finally {
            signOutButton.disabled = false;
          }
        });

        showGate(
          "Entre para acessar suas finanças",
          "Use sua conta Google para abrir seus dados financeiros privados.",
          undefined,
          true,
        );
        client.watchUser(
          (user) => {
            if (!user) {
              if (startedForUser) {
                window.location.reload();
                return;
              }
              showGate(
                "Entre para acessar suas finanças",
                "Use sua conta Google para abrir seus dados financeiros privados.",
                undefined,
                true,
              );
              return;
            }

            if (startedForUser && startedForUser !== user.uid) {
              window.location.reload();
              return;
            }
            if (startedForUser === user.uid) {
              return;
            }

            startedForUser = user.uid;
            void prepareSignedInUser(
              user,
              client.app,
              firebaseAuthErrorMessage,
            );
          },
          (cause) => {
            showGate(
              "Não foi possível verificar sua conta",
              "Confira sua conexão e a configuração do Firebase antes de tentar novamente.",
              firebaseAuthErrorMessage(cause),
              true,
            );
          },
        );
      } catch (cause) {
        showGate(
          "Não foi possível iniciar o Firebase",
          "Confira os dados do projeto e tente recarregar a página.",
          firebaseAuthErrorMessage(cause),
        );
      }
    })
    .catch((cause: unknown) => {
      showGate(
        "Não foi possível carregar o acesso seguro",
        "Confira sua conexão e recarregue a página.",
        cause instanceof Error
          ? cause.message
          : "O SDK do Firebase não pôde ser carregado.",
      );
    });
}
