import {
  CHALLAN_PANES,
  type PaneSwitchProps,
} from "@/ui/components/challan-pane-switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";

/** The same choices in one button, for a heading without room for the row. */
export function ChallanPaneSelect({
  value,
  panes,
  onChange,
  onNear,
}: PaneSwitchProps) {
  const items = CHALLAN_PANES.filter(({ id }) => panes.includes(id)).map(
    ({ id, label }) => ({ value: id, label }),
  );
  // The box also holds the select's hidden field, out of the heading's row.
  return (
    <div className="pdf-page-select">
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next) onChange?.(next);
        }}
      >
        <SelectTrigger
          aria-label="Show"
          layout="field"
          onPointerEnter={onNear}
          onFocus={onNear}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
