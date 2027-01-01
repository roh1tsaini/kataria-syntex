import { useEffect, useId, useRef, useState, type SVGProps } from "react";
import { Download, Printer, Share2, type LucideIcon } from "lucide-react";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import { toastError } from "@kataria-syntex/app-core/toast";
import type { PdfFile } from "@/lib/pdf/pdf-file";
import { warmLater } from "@/lib/warm-code";
import { WHATSAPP_MARK } from "@/lib/whatsapp-mark";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  MORE_MENU_POPUP_CLASS,
  MoreMenuScroll,
  type MoreMenuItem,
} from "@/ui/components/more-menu";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

const loadMenu = () => import("@/ui/components/more-menu-overlay");
type Menu = Awaited<ReturnType<typeof loadMenu>>["MoreMenuOverlay"];
warmLater(loadMenu);

function WhatsAppGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d={WHATSAPP_MARK.d} transform={WHATSAPP_MARK.transform} />
    </svg>
  );
}

const TARGETS: Record<
  PdfShareTarget,
  { label: string; icon: NonNullable<MoreMenuItem["icon"]> }
> = {
  whatsapp: { label: "WhatsApp", icon: WhatsAppGlyph },
  save: { label: "Save PDF", icon: Download },
  system: { label: "Other apps", icon: Share2 },
};
const MENU_ORDER: readonly PdfShareTarget[] = ["whatsapp", "save", "system"];

/**
 * Print and Share for the PDF on screen, for a page's own action bar. It prints
 * and sends nothing itself: the page passes what its device can do.
 */
export function PdfActions({
  file,
  onPrint,
  onShare,
  shareTargets,
  busy = null,
}: {
  /** Both buttons wait, in place, until there is a file. */
  file: PdfFile | null;
  onPrint: (file: PdfFile) => void;
  onShare: (target: PdfShareTarget, file: PdfFile) => void;
  /** What the page's `pdfShareTargets()` says. One target is a plain button, several open a menu, none hides Share. */
  shareTargets: readonly PdfShareTarget[];
  busy?: "print" | "share" | null;
}) {
  return (
    <>
      <LoadingButton
        type="button"
        variant="outline"
        loading={busy === "print"}
        disabled={!file || busy === "share"}
        onClick={() => file && onPrint(file)}
      >
        <Printer aria-hidden />
        Print
      </LoadingButton>
      {shareTargets.length > 0 && (
        <ShareButton
          targets={shareTargets}
          loading={busy === "share"}
          disabled={!file || busy === "print"}
          onPick={(target) => file && onShare(target, file)}
        />
      )}
    </>
  );
}

function ShareButton({
  targets,
  loading,
  disabled,
  onPick,
}: {
  targets: readonly PdfShareTarget[];
  loading: boolean;
  disabled: boolean;
  onPick: (target: PdfShareTarget) => void;
}) {
  const phone = useFormFactor();
  const id = useId();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ Overlay: Menu } | null>(null);
  const [fetching, setFetching] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [only] = targets;
  const single = targets.length === 1 ? only : undefined;
  // A device that can only save says so.
  const { label, icon: Icon } =
    single === "save"
      ? TARGETS.save
      : { label: "Share", icon: Share2 satisfies LucideIcon };

  const openMenu = () => {
    if (menu) {
      setOpen(!open);
      return;
    }
    setFetching(true);
    loadMenu()
      .then(({ MoreMenuOverlay }) => {
        if (!mounted.current) return;
        setMenu({ Overlay: MoreMenuOverlay });
        setOpen(true);
      })
      .catch(() => {
        if (mounted.current)
          toastError("Could not open the menu", "Try again.");
      })
      .finally(() => {
        if (mounted.current) setFetching(false);
      });
  };
  const warm = () => void loadMenu().catch(() => undefined);

  return (
    <>
      <LoadingButton
        ref={anchorRef}
        id={id}
        type="button"
        variant="outline"
        loading={loading || fetching}
        disabled={disabled}
        aria-haspopup={single ? undefined : "menu"}
        aria-expanded={single ? undefined : open}
        onPointerEnter={single ? undefined : warm}
        onFocus={single ? undefined : warm}
        onClick={() => (single ? onPick(single) : openMenu())}
      >
        <Icon aria-hidden />
        {label}
      </LoadingButton>
      {menu && !single && (
        <menu.Overlay
          open={open}
          onOpenChange={setOpen}
          items={MENU_ORDER.filter((target) => targets.includes(target)).map(
            (target) => ({
              id: target,
              ...TARGETS[target],
              onSelect: () => onPick(target),
            }),
          )}
          label="Share"
          phone={phone}
          anchorRef={anchorRef}
          triggerId={id}
          popupClassName={MORE_MENU_POPUP_CLASS}
          scrollComponent={MoreMenuScroll}
        />
      )}
    </>
  );
}
