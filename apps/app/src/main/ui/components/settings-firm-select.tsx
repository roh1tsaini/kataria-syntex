import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

/** Which firm's settings the pane shows. It never changes the app's own firm. */
export function SettingsFirmSelect({
  firms,
  value,
  onChange,
}: {
  firms: readonly { id: string; name: string }[];
  value: string;
  onChange: (firm: string) => void;
}) {
  const items = firms.map(({ id, name }) => ({ value: id, label: name }));
  return (
    <div className="settings-firm phone-pinned">
      <Select
        items={items}
        value={value}
        sheetTitle="Company"
        onValueChange={(next) => {
          if (next && next !== value) onChange(next);
        }}
      >
        <SelectTrigger aria-label="Company" layout="field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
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
