import { Input } from "@/ui/components/ui/input";

/** The last-4-characters input of a login code, shared by scan-approve and
 *  the approve dialog: uppercase alphanumerics only, clamped to 4. */
export function SuffixInput({
  id,
  value,
  onChange,
  error,
  describedBy,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null;
  describedBy?: string;
  disabled?: boolean;
}) {
  return (
    <Input
      id={id}
      disabled={disabled}
      value={value}
      onChange={(e) =>
        onChange(
          e.target.value
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, "")
            .slice(0, 4),
        )
      }
      placeholder="XXXX"
      className="text-(length:--text-body) tracking-[0.18em] tabular-nums"
      autoCapitalize="characters"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- The surrounding approval flow opens this field for immediate code entry.
      autoFocus
      aria-invalid={!!error}
      aria-describedby={error ? describedBy : undefined}
    />
  );
}
