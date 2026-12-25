function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export function initializeProfileDialog(): void {
  const dialog = byId<HTMLDialogElement>("profile-dialog");
  if (!dialog) {
    return;
  }

  const avatarTarget = byId<HTMLElement>("profile-dialog-avatar");
  const titleTarget = byId<HTMLElement>("profile-dialog-title");
  const emailTarget = byId<HTMLElement>("profile-dialog-email");
  const storageTarget = byId<HTMLElement>("profile-dialog-storage");
  const legacyRow = byId<HTMLElement>("profile-dialog-legacy-row");
  const legacyNoteTarget = byId<HTMLElement>("profile-dialog-legacy-note");
  const errorTarget = byId<HTMLElement>("profile-dialog-error");
  const secondaryBox = byId<HTMLElement>("profile-dialog-secondary");
  const importButton = byId<HTMLButtonElement>("profile-dialog-import");
  const conflictsLink = byId<HTMLAnchorElement>("profile-dialog-conflicts");
  const signOutButton = byId<HTMLButtonElement>("profile-dialog-sign-out");

  const openTriggers = Array.from(
    document.querySelectorAll<HTMLElement>("[data-open-profile-dialog]"),
  );
  const closeTriggers = Array.from(
    dialog.querySelectorAll<HTMLButtonElement>("[data-close-profile-dialog]"),
  );

  function syncProfileDialog(): void {
    const sourceProfile = document.getElementById("sidebar-profile");
    const sourceAvatar =
      sourceProfile?.querySelector<HTMLElement>("[data-user-avatar]") ??
      document.querySelector<HTMLElement>("[data-user-avatar]");
    const sourceName =
      sourceProfile?.querySelector<HTMLElement>("[data-user-name]") ??
      document.querySelector<HTMLElement>("[data-user-name]");

    const sourceEmail = byId<HTMLElement>("account-email");
    const sourceStorage = byId<HTMLElement>("account-sync-status");
    const sourceLegacyNote = byId<HTMLElement>("account-legacy-note");
    const sourceError = byId<HTMLElement>("account-error");
    const sourceSignOut = byId<HTMLButtonElement>("google-sign-out");
    const sourceImport = byId<HTMLButtonElement>("legacy-import-again");
    const sourceConflicts = byId<HTMLElement>("sync-conflicts-panel");

    if (avatarTarget && sourceAvatar) {
      avatarTarget.replaceChildren(
        ...Array.from(sourceAvatar.childNodes, (node) => node.cloneNode(true)),
      );
    }

    if (titleTarget) {
      titleTarget.textContent = sourceName?.textContent?.trim() || "Conta local";
    }

    if (emailTarget) {
      const emailText =
        sourceEmail && !sourceEmail.hidden
          ? sourceEmail.textContent?.trim()
          : "";
      emailTarget.textContent = emailText || "Não conectado";
    }

    if (storageTarget) {
      storageTarget.textContent =
        sourceStorage?.textContent?.trim() || "Somente neste navegador";
    }

    if (legacyRow && legacyNoteTarget) {
      const noteText =
        sourceLegacyNote && !sourceLegacyNote.hidden
          ? sourceLegacyNote.textContent?.trim()
          : "";
      legacyNoteTarget.textContent = noteText || "";
      legacyRow.hidden = !noteText;
    }

    if (errorTarget) {
      const errorText =
        sourceError && !sourceError.hidden
          ? sourceError.textContent?.trim()
          : "";
      errorTarget.textContent = errorText || "";
      errorTarget.hidden = !errorText;
    }

    if (signOutButton) {
      signOutButton.hidden = !sourceSignOut || sourceSignOut.hidden;
      signOutButton.disabled = Boolean(sourceSignOut?.disabled);
    }

    if (importButton) {
      importButton.hidden = !sourceImport || sourceImport.hidden;
      importButton.disabled = Boolean(sourceImport?.disabled);
    }

    if (conflictsLink) {
      conflictsLink.hidden = !sourceConflicts || sourceConflicts.hidden;
    }

    if (secondaryBox) {
      const hasImport = Boolean(importButton && !importButton.hidden);
      const hasConflicts = Boolean(conflictsLink && !conflictsLink.hidden);
      secondaryBox.hidden = !hasImport && !hasConflicts;
    }
  }

  for (const trigger of openTriggers) {
    trigger.addEventListener("click", () => {
      syncProfileDialog();
      if (!dialog.open) {
        dialog.showModal();
      }
    });
  }

  for (const trigger of closeTriggers) {
    trigger.addEventListener("click", () => {
      dialog.close();
    });
  }

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });

  signOutButton?.addEventListener("click", () => {
    const sourceSignOut = byId<HTMLButtonElement>("google-sign-out");
    dialog.close();
    sourceSignOut?.click();
  });

  importButton?.addEventListener("click", () => {
    const sourceImport = byId<HTMLButtonElement>("legacy-import-again");
    dialog.close();
    sourceImport?.click();
  });

  conflictsLink?.addEventListener("click", () => {
    dialog.close();
  });

  // Mantém o modal sincronizado caso a conta/status atualize enquanto ele estiver aberto.
  const observer = new MutationObserver(() => {
    if (dialog.open) {
      syncProfileDialog();
    }
  });
  const settingsSection = byId<HTMLElement>("settings");
  const sidebarProfile = byId<HTMLElement>("sidebar-profile");
  const config: MutationObserverInit = {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden", "disabled"],
  };
  if (settingsSection) {
    observer.observe(settingsSection, config);
  }
  if (sidebarProfile) {
    observer.observe(sidebarProfile, config);
  }
}