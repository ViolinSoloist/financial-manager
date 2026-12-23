import type { LocalDate } from "./model";

export interface DateRange {
  readonly startOn: LocalDate;
  readonly endOn: LocalDate;
  readonly label: string;
}
