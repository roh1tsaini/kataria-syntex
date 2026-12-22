import { createRoot } from "react-dom/client";
import { Flashlight, X } from "lucide-react";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import { RowSheetDialog } from "@/ui/components/ui/row-sheet";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import "@/ui/globals.css";

if (!import.meta.env.DEV || import.meta.env.MODE !== "dev-mode")
  throw new Error("Test fixtures require local Dev mode.");

/** Every circular family and the shared footer, outside any screen CSS. */
function Buttons() {
  return (
    <main
      style={{
        padding: "var(--space-grid)",
        display: "grid",
        gap: "var(--space-grid)",
        maxWidth: "100%",
        background: "var(--background)",
      }}
    >
      <section
        aria-label="Circles"
        style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
      >
        <BackButton label="Page back" />
        <BackButton label="Overlay back" surface="overlay" />
        <CloseButton label="Overlay close" />
        <Button
          variant="outline"
          size="icon"
          shape="circle"
          aria-label="Torch off"
          aria-pressed={false}
        >
          <Flashlight aria-hidden />
        </Button>
        <Button
          variant="outline"
          size="icon"
          shape="circle"
          aria-label="Torch on"
          aria-pressed
        >
          <Flashlight aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          shape="circle"
          aria-label="Quiet clear"
        >
          <X aria-hidden />
        </Button>
      </section>
      <section aria-label="Theme" style={{ display: "flex", gap: 8 }}>
        <ThemeSelect variant="icon" />
      </section>
      <section
        aria-label="Destructive"
        style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
      >
        <Button variant="outline">Plain outline</Button>
        <Button variant="destructive-outline">Revoke</Button>
        <Button variant="destructive-solid">Delete</Button>
      </section>
      <section
        aria-label="Small controls"
        style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
      >
        <Button size="sm" variant="outline">
          Sort records
        </Button>
        <Button size="xs" variant="ghost">
          Clear
        </Button>
      </section>
      <section
        aria-label="Footer"
        style={{
          padding: "var(--overlay-padding)",
          background: "var(--popover)",
        }}
      >
        <div
          data-slot="dialog-footer"
          className="ui-dialog-footer ui-responsive-footer gap-(--space-2) pt-(--space-1)"
        >
          <Button variant="destructive-outline">Revoke device</Button>
          <Button variant="outline">Done</Button>
        </div>
      </section>
      <section
        aria-label="Three actions"
        style={{
          padding: "var(--overlay-padding)",
          background: "var(--popover)",
        }}
      >
        <div
          data-slot="dialog-footer"
          className="ui-dialog-footer ui-responsive-footer gap-(--space-2) pt-(--space-1)"
        >
          <Button variant="outline">Keep order</Button>
          <Button variant="destructive-outline">Cancel remaining</Button>
          <Button variant="destructive-solid">Cancel whole order</Button>
        </div>
      </section>
      {/* A modal makes the rest of the page inert, so it opens on request. */}
      {new URLSearchParams(location.search).has("row-sheet") && (
        <RowSheetDialog
          open
          onOpenChange={() => undefined}
          title="Add item"
          submitLabel="Add item"
          onSubmit={() => false}
        >
          <p>Row fields</p>
        </RowSheetDialog>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing test fixture root.");
createRoot(root).render(<Buttons />);
