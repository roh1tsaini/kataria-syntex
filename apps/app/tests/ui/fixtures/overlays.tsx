import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Dialog, DialogContent, DialogTitle } from "@/ui/components/ui/dialog";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/ui/components/ui/select";
import "@/ui/globals.css";

if (!import.meta.env.DEV || import.meta.env.MODE !== "demo")
  throw new Error("Test fixtures require the local UI demo.");

function Overlays() {
  const [open, setOpen] = useState(false);
  const kind = new URLSearchParams(location.search).get("kind");
  return (
    <>
      {kind !== "popover" && kind !== "select" && (
        <button data-testid="toggle" onClick={() => setOpen((value) => !value)}>
          Toggle overlay
        </button>
      )}
      {kind === "sheet" ? (
        <FieldActionSheet open={open} onOpenChange={setOpen} title="Options">
          <button>Choose option</button>
        </FieldActionSheet>
      ) : kind === "popover" ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger data-testid="toggle">Open popover</PopoverTrigger>
          <PopoverContent>Filter options</PopoverContent>
        </Popover>
      ) : kind === "select" ? (
        <Select
          open={open}
          onOpenChange={setOpen}
          items={[{ value: "kg", label: "kg" }]}
          defaultValue="kg"
        >
          <SelectTrigger data-testid="toggle">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value="kg">kg</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            presentation={
              kind === "form"
                ? "form"
                : kind === "fullscreen"
                  ? "fullscreen"
                  : "dialog"
            }
          >
            <DialogTitle>Motion check</DialogTitle>
            <button>Overlay action</button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing test fixture root.");
createRoot(root).render(<Overlays />);
