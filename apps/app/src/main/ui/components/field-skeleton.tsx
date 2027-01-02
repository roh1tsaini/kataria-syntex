import { Skeleton } from "@/ui/components/motion";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Textarea } from "@/ui/components/ui/textarea";
import { cn } from "@/ui/lib/cn";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";

/** A field with its real label over an empty control of the real size. */
export function FieldSkeleton({
  label,
  area = false,
  required = false,
  value,
}: {
  label: string;
  /** What the field will hold, when it is already known. */
  value?: string;
  required?: boolean;
  /** A text box, and how many lines it stands tall. */
  area?: boolean | number;
}) {
  return (
    <Field>
      <FieldLabel required={required}>{label}</FieldLabel>
      {area ? (
        <Textarea rows={area === true ? 2 : area} disabled />
      ) : value ? (
        <button
          type="button"
          disabled
          className={cn(
            SELECT_TRIGGER_CLASS,
            "h-(--control-h) w-full disabled:bg-card disabled:opacity-100",
          )}
        >
          {value}
        </button>
      ) : (
        <Skeleton shape="control" className="h-(--control-h) w-full" />
      )}
    </Field>
  );
}
