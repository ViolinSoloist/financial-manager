import { categoryName } from "../domain/categories";
import { formatMoney } from "../domain/money";
import type { SyncConflict, SyncRecord } from "./data-state";
import type { ConflictChoice } from "./firebase-sync";

function recordDescription(record: SyncRecord | null): string {
  if (!record) {
    return "Excluído nesta versão";
  }
  switch (record.kind) {
    case "transaction":
      return `${record.value.description} · ${formatMoney(record.value.amountCents)} · ${record.value.status === "settled" ? "realizado" : "pendente"}`;
    case "template":
      return `${record.value.name} · ${formatMoney(record.value.amountCents)}`;
    case "budget":
      return `${categoryName(record.value.categoryId) ?? record.value.categoryId} · ${record.value.month} · ${formatMoney(record.value.limitCents)}`;
    case "asset":
      return `${record.value.name} · ${record.value.institution} · ${formatMoney(record.value.currentValueCents)}`;
    case "suppression":
      return "Remoção de lançamento automático";
    case "category-catalog":
      return `${record.value.length} categorias personalizadas`;
  }
}

function kindLabel(conflict: SyncConflict): string {
  switch (conflict.kind) {
    case "transaction":
      return "Lançamento";
    case "template":
      return "Compromisso";
    case "budget":
      return "Orçamento";
    case "asset":
      return "Reserva ou investimento";
    case "suppression":
      return "Lançamento automático removido";
    case "category-catalog":
      return "Categorias personalizadas";
  }
}

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  }
  return element;
}

export function initializeConflictResolutionPage(
  resolveConflict: (
    key: string,
    choice: ConflictChoice,
  ) => Promise<void>,
): (conflicts: readonly SyncConflict[]) => void {
  const panel = requiredElement<HTMLElement>("#sync-conflicts-panel");
  const list = requiredElement<HTMLElement>("#sync-conflict-list");
  const error = requiredElement<HTMLElement>("#account-error");

  function versionCard(label: string, record: SyncRecord | null): HTMLElement {
    const card = document.createElement("div");
    card.className = "sync-conflict-version";
    const heading = document.createElement("strong");
    heading.textContent = label;
    const content = document.createElement("span");
    content.textContent = recordDescription(record);
    card.append(heading, content);
    return card;
  }

  return (conflicts) => {
    panel.hidden = conflicts.length === 0;
    list.replaceChildren(
      ...conflicts.map((conflict) => {
        const card = document.createElement("article");
        card.className = "sync-conflict-card";
        const heading = document.createElement("h3");
        heading.textContent = kindLabel(conflict);
        const versions = document.createElement("div");
        versions.className = "sync-conflict-versions";
        versions.append(
          versionCard("Neste dispositivo", conflict.local),
          versionCard("Na nuvem", conflict.remote),
        );
        const actions = document.createElement("div");
        actions.className = "sync-conflict-actions";
        for (const [choice, label] of [
          ["local", "Manter deste dispositivo"],
          ["remote", "Usar versão da nuvem"],
        ] as const) {
          const button = document.createElement("button");
          button.type = "button";
          button.className =
            choice === "remote"
              ? "entry-action"
              : "entry-action remove-action";
          button.textContent = label;
          button.addEventListener("click", async () => {
            error.hidden = true;
            button.disabled = true;
            try {
              await resolveConflict(conflict.key, choice);
            } catch (cause) {
              error.textContent =
                cause instanceof Error
                  ? cause.message
                  : "Não foi possível resolver o conflito. As duas versões foram mantidas.";
              error.hidden = false;
            } finally {
              button.disabled = false;
            }
          });
          actions.append(button);
        }
        card.append(heading, versions, actions);
        return card;
      }),
    );
  };
}
