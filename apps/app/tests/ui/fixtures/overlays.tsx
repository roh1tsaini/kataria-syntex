import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/ui/components/ui/alert-dialog";
import { Button } from "@/ui/components/ui/button";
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
  const [expanded, setExpanded] = useState(false);
  const [unit, setUnit] = useState("kg");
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
      ) : kind === "alert" ? (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
              <AlertDialogDescription>
                The changes on this page are not saved yet.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button
                variant="destructive-solid"
                onClick={() => setOpen(false)}
              >
                Discard
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : kind === "morph" ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            presentation="form"
            showCloseButton={false}
            className="gap-0 p-0"
          >
            <div className="border-b border-border p-4">
              <DialogTitle>Sheet motion</DialogTitle>
            </div>
            <div className="flex flex-col gap-3 p-4">
              <button
                data-testid="resize"
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? "Less details" : "More details"}
              </button>
              {expanded && (
                <div
                  data-testid="extra-details"
                  className="flex flex-col gap-3"
                >
                  <p>First description for this record</p>
                  <p>Another important piece of record information</p>
                  <p>Third detail from this operation</p>
                  <p>Fourth detail from this operation</p>
                </div>
              )}
              <Select
                value={unit}
                items={[
                  { value: "kg", label: "Kilograms" },
                  { value: "g", label: "Grams" },
                ]}
                onValueChange={(value) => value && setUnit(value)}
                sheetTitle="Weight unit"
              >
                <SelectTrigger aria-label="Weight unit" layout="field">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectItem value="kg">Kilograms</SelectItem>
                  <SelectItem value="g">Grams</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </DialogContent>
        </Dialog>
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
