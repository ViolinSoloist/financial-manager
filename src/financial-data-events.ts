export const financialDataChangedEvent = "organiza:financial-data-changed";

export function notifyFinancialDataChanged(): void {
  window.dispatchEvent(new Event(financialDataChangedEvent));
}
