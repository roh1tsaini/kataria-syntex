import { createRoot } from "react-dom/client";
import { ChevronDown, Moon } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import "@/ui/globals.css";

if (!import.meta.env.DEV || import.meta.env.MODE !== "dev-mode")
  throw new Error("Test fixtures require local Dev mode.");

const longLabel =
  "A long selected value with descenders: kilograms, packaging and dyeing";
const items = [
  { value: "long", label: longLabel },
  { value: "short", label: "kg" },
];

function Controls() {
  return (
    <main
      style={{
        padding: "var(--space-grid)",
        display: "grid",
        gap: "var(--space-grid)",
        maxWidth: "100%",
      }}
    >
      <section
        aria-label="Compact selector"
        style={{ width: "4rem", maxWidth: "100%" }}
      >
        <Select items={[{ value: "kg", label: "kg" }]} defaultValue="kg">
          <SelectTrigger aria-label="Compact kilograms" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="kg">kg</SelectItem>
          </SelectContent>
        </Select>
      </section>
      <section
        aria-label="Field selector"
        style={{ width: "14rem", maxWidth: "100%" }}
      >
        <Select items={items} defaultValue="long">
          <SelectTrigger layout="field" aria-label="Wrapped selected value">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                <Moon aria-hidden />
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </section>
      <section aria-label="Action" style={{ width: "8rem", maxWidth: "100%" }}>
        <Button className="w-full">
          <ChevronDown aria-hidden />
          Show packaging details
        </Button>
      </section>
      <section
        aria-label="Suffix field"
        style={{ width: "12rem", maxWidth: "100%" }}
      >
        <InputGroup>
          <InputGroupInput aria-label="Weight" defaultValue="123.456" />
          <InputGroupAddon align="inline-end">kg</InputGroupAddon>
        </InputGroup>
      </section>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing test fixture root.");
createRoot(root).render(<Controls />);
