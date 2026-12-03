// A small form dialog any action can await: new workspace, new section, add resource,
// property field, description… `ask` resolves with the field values, or null on cancel.
import { signal } from "@preact/signals";

export interface Field {
  name: string;
  label: string;
  type?: "text" | "textarea" | "select" | "url" | "checks" | "date";
  value?: string;
  placeholder?: string;
  required?: boolean;
  /** For select (one value) and checks (several, joined by "\n"). */
  options?: { value: string; label: string; hint?: string }[];
}
export interface FormSpec {
  title: string;
  text?: string;
  fields: Field[];
  submit: string;
  danger?: boolean;
}
type Values = Record<string, string>;
export const form = signal<(FormSpec & { resolve: (v: Values | null) => void }) | null>(null);

export function ask(spec: FormSpec): Promise<Values | null> {
  form.value?.resolve(null);
  return new Promise((resolve) => {
    form.value = { ...spec, resolve };
  });
}
export const confirmAsk = async (title: string, text: string, submit: string, danger = true) =>
  (await ask({ title, text, fields: [], submit, danger })) !== null;
