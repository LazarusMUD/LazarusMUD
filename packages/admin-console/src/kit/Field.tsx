// Form rows. Wording rules 1, 3 and 7: a label names the thing; every input shows a real-looking example as its
// placeholder (so `placeholder` is required here); a blank field's hint says what it falls back to.
import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

/** A label beside (or, on a phone, above) its control, with an optional hint under the control. */
export function Field({ label, hint, children, htmlFor, optional }: { label: ReactNode; hint?: ReactNode; children: ReactNode; htmlFor?: string; optional?: boolean }) {
  return (
    <div className="field">
      <div className="field-label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {optional && <span className="hint">Optional</span>}
      </div>
      <div className="field-control">
        {children}
        {hint && <span className="hint">{hint}</span>}
      </div>
    </div>
  );
}

/** A text box's example reads as an example, never as a saved value (owner pick s429, SYS-platform-beta/console-placeholder-vs-value):
 *  "e.g. " before it, in italic (console.css `.in::placeholder`). Number boxes keep the bare number, beside their unit. */
export const eg = (text: string): string => (/^e\.g\./i.test(text) || !text ? text : `e.g. ${text}`); // copy-ok: the one place "e.g." is allowed (§5)

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "placeholder"> & { placeholder: string };
export const TextInput = (p: InputProps) => <input type="text" {...p} placeholder={eg(p.placeholder)} className={`in${p.className ? ` ${p.className}` : ""}`} />;

type NumberProps = Omit<InputHTMLAttributes<HTMLInputElement>, "placeholder" | "type"> & { placeholder: string; before?: ReactNode; after?: ReactNode };
/** A number box with its example (rule 3) and any fixed unit beside it (rule 5): `× [1.5]`, `[5] minutes`. Pages use this,
 *  never a bare `<input type="number">` (copy.test.ts). */
export function NumberInput({ before, after, className, ...p }: NumberProps) {
  const box = <input type="number" {...p} className={`in num${className ? ` ${className}` : ""}`} />;
  if (!before && !after) return box;
  return <span className="affix">{before && <span className="muted">{before}</span>}{box}{after && <span className="muted">{after}</span>}</span>;
}

type AreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "placeholder"> & { placeholder: string };
export const TextArea = (p: AreaProps) => <textarea {...p} placeholder={eg(p.placeholder)} className={`in${p.className ? ` ${p.className}` : ""}`} />;

export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`in${p.className ? ` ${p.className}` : ""}`} />;

/** A labelled field whose input gets an id of its own. */
export function InputField({ label, hint, optional, ...input }: InputProps & { label: ReactNode; hint?: ReactNode; optional?: boolean }) {
  const auto = useId();
  const id = input.id ?? auto;
  return <Field label={label} hint={hint} optional={optional} htmlFor={id}><TextInput {...input} id={id} /></Field>;
}

/** A yes/no switch with its words beside it. */
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
