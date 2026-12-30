import { categoryName } from "../domain/categories";
import { formatMoney } from "../domain/money";
import { isCreditLedgerConflictGroup } from "./data-state";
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
    case "credit-card":
      return `${record.value.name} · fechamento dia ${record.value.closingDay}`;
    case "credit-purchase":
      return `${record.value.description} · ${formatMoney(record.value.totalAmountCents)}`;
    case "credit-installment":
      return `Parcela ${record.value.sequence} · ${record.value.statementMonth} · ${formatMoney(record.value.amountCents)}`;
    case "invoice-payment":
      return `${record.value.statementMonth} · ${formatMoney(record.value.amountCents)} pagos`;
    case "reporting-preference":
      return record.value === "accrual" ? "Competência" : "Caixa";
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
    case "credit-card":
      return "Cartão de crédito";
    case "credit-purchase":
      return "Compra no cartão";
    case "credit-installment":
      return "Parcela da fatura";
    case "invoice-payment":
      return "Pagamento de fatura";
    case "reporting-preference":
      return "Base dos relatórios";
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

  function versionCard(label: string, description: string): HTMLElement {
    const card = document.createElement("div");
    card.className = "sync-conflict-version";
    const heading = document.createElement("strong");
    heading.textContent = label;
    const content = document.createElement("span");
    content.textContent = description;
    card.append(heading, content);
    return card;
  }

  function creditLedgerVersionDescription(
    conflicts: readonly SyncConflict[],
    side: "local" | "remote",
  ): string {
    const labels = [
      ["credit-card", "cartão", "cartões"],
      ["credit-purchase", "compra", "compras"],
      ["credit-installment", "parcela", "parcelas"],
      ["invoice-payment", "pagamento", "pagamentos"],
    ] as const;
    const counts = new Map<string, number>();
    for (const conflict of conflicts) {
      const record = conflict[side];
      if (record) {
        counts.set(record.kind, (counts.get(record.kind) ?? 0) + 1);
      }
    }
    const summary = labels.flatMap(([kind, singular, plural]) => {
      const count = counts.get(kind) ?? 0;
      return count > 0
        ? [`${count} ${count === 1 ? singular : plural}`]
        : [];
    });
    const details = conflicts.flatMap((conflict) => {
      const record = conflict[side];
      return record ? [recordDescription(record)] : [];
    });
    return summary.length > 0
      ? `${summary.join(" · ")}: ${details.join("; ")}`
      : "Nenhum dos registros alterados";
  }

  function renderConflictCard(
    conflict: SyncConflict,
    relatedConflicts: readonly SyncConflict[],
  ): HTMLElement {
    const isCreditLedgerGroup = isCreditLedgerConflictGroup(conflict.group);
    const card = document.createElement("article");
    card.className = "sync-conflict-card";
    const heading = document.createElement("h3");
    heading.textContent = isCreditLedgerGroup
      ? "Conjunto de registros do cartão"
      : kindLabel(conflict);
    const versions = document.createElement("div");
    versions.className = "sync-conflict-versions";
    versions.append(
      versionCard(
        "Neste dispositivo",
        isCreditLedgerGroup
          ? creditLedgerVersionDescription(relatedConflicts, "local")
          : recordDescription(conflict.local),
      ),
      versionCard(
        "Na nuvem",
        isCreditLedgerGroup
          ? creditLedgerVersionDescription(relatedConflicts, "remote")
          : recordDescription(conflict.remote),
      ),
    );
    card.append(heading, versions);
    if (isCreditLedgerGroup) {
      const guidance = document.createElement("p");
      guidance.textContent =
        "Cartões, compras, parcelas e pagamentos relacionados serão escolhidos em conjunto.";
      card.append(guidance);
    }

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
    card.append(actions);
    return card;
  }

  return (conflicts) => {
    panel.hidden = conflicts.length === 0;
    const renderedCreditGroups = new Set<string>();
    list.replaceChildren(
      ...conflicts.flatMap((conflict) => {
        if (!isCreditLedgerConflictGroup(conflict.group)) {
          return [renderConflictCard(conflict, [conflict])];
        }
        if (renderedCreditGroups.has(conflict.group)) {
          return [];
        }
        renderedCreditGroups.add(conflict.group);
        const relatedConflicts = conflicts.filter(
          (item) => item.group === conflict.group,
        );
        return [renderConflictCard(conflict, relatedConflicts)];
      }),
    );
  };
}
