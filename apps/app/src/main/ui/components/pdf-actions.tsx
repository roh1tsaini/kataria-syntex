import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type SVGProps,
} from "react";
import {
  Download,
  Monitor,
  MonitorSmartphone,
  Printer,
  Share2,
} from "lucide-react";
import type { PrintStation } from "@kataria-syntex/shared/printing-core";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import { toastError } from "@kataria-syntex/app-core/toast";
import type { PdfFile } from "@/lib/pdf/pdf-file";
import { warmLater } from "@/lib/warm-code";
import { WHATSAPP_MARK } from "@/lib/whatsapp-mark";
import { LoadingButton } from "@/ui/components/loading-button";
import type { HeadingActions } from "@/ui/components/pdf-page-parts";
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

/** The PCs that print for other devices, online now. */
export type PrintPlaces = {
  stations: readonly PrintStation[];
  /** The menu opens: who is online is asked again behind it. */
  onOpen: () => void;
  onPick: (station: PrintStation) => void;
  /** From the three-dot menu, which has no room for a menu of its own. */
  onAsk: () => void;
};

/**
 * Print and Share for the PDF on screen, for a page's own action bar. It prints
 * and sends nothing itself: the page passes what its device can do.
 */
export function PdfActions({
  file,
  onPrint,
  places,
  onShare,
  shareTargets,
  crowded = false,
  inRow = "all",
  busy = null,
}: {
  /** Both buttons wait, in place, until there is a file. */
  file: PdfFile | null;
  onPrint: (file: PdfFile) => void;
  /** With a PC online, Print opens a menu of where. Without, it prints here. */
  places?: PrintPlaces;
  onShare: (target: PdfShareTarget, file: PdfFile) => void;
  /** What the page's `pdfShareTargets()` says. One target is a plain button, several open a menu, none hides Share. */
  shareTargets: readonly PdfShareTarget[];
  /** A main button follows: a narrow phone then shows these as icons. */
  crowded?: boolean;
  /** Those that have room in the row. The page puts the rest in its menu. */
  inRow?: HeadingActions;
  busy?: "print" | "share" | null;
}) {
  if (inRow === "none") return null;
  return (
    <>
      <PrintButton
        crowded={crowded}
        loading={busy === "print"}
        disabled={!file || busy === "share"}
        places={places}
        onHere={() => file && onPrint(file)}
      />
      {inRow === "all" && shareTargets.length > 0 && (
        <ShareButton
          targets={shareTargets}
          crowded={crowded}
          loading={busy === "share"}
          disabled={!file || busy === "print"}
          onPick={(target) => file && onShare(target, file)}
        />
      )}
    </>
  );
}

/** Print and Share as menu rows, for those without room in the row. */
export function pdfMenuItems({
  file,
  onPrint,
  places,
  onShare,
  shareTargets,
  inRow,
  busy = null,
}: Omit<ComponentProps<typeof PdfActions>, "crowded">): MoreMenuItem[] {
  const disabled = !file || busy !== null;
  const items: MoreMenuItem[] = [];
  if (inRow === "none")
    items.push({
      id: "print",
      label: "Print",
      icon: Printer,
      disabled,
      onSelect: () =>
        places?.stations.length ? places.onAsk() : file && onPrint(file),
    });
  if (inRow !== "all")
    for (const target of MENU_ORDER)
      if (shareTargets.includes(target))
        items.push({
          id: target,
          ...TARGETS[target],
          disabled,
          onSelect: () => file && onShare(target, file),
        });
  return items;
}

function PrintButton({
  places,
  onHere,
  ...button
}: Pick<MenuButtonProps, "crowded" | "loading" | "disabled"> & {
  places?: PrintPlaces;
  onHere: () => void;
}) {
  return (
    <MenuButton
      {...button}
      label="Print"
      icon={Printer}
      onOpen={places?.onOpen}
      onPress={places?.stations.length ? undefined : onHere}
      items={[
        {
          id: "here",
          label: "This device",
          icon: MonitorSmartphone,
          onSelect: onHere,
        },
        ...(places?.stations ?? []).map((station) => ({
          id: station.id,
          label: station.name,
          icon: Monitor,
          onSelect: () => places?.onPick(station),
        })),
      ]}
    />
  );
}

function ShareButton({
  targets,
  onPick,
  ...button
}: Pick<MenuButtonProps, "crowded" | "loading" | "disabled"> & {
  targets: readonly PdfShareTarget[];
  onPick: (target: PdfShareTarget) => void;
}) {
  const [only] = targets;
  const single = targets.length === 1 ? only : undefined;
  // A device that can only save says so.
  const { label, icon } =
    single === "save" ? TARGETS.save : { label: "Share", icon: Share2 };
  return (
    <MenuButton
      {...button}
      label={label}
      icon={icon}
      onPress={single && (() => onPick(single))}
      items={MENU_ORDER.filter((target) => targets.includes(target)).map(
        (target) => ({
          id: target,
          ...TARGETS[target],
          onSelect: () => onPick(target),
        }),
      )}
    />
  );
}

type MenuButtonProps = {
  label: string;
  icon: NonNullable<MoreMenuItem["icon"]>;
  crowded: boolean;
  loading: boolean;
  disabled: boolean;
  items: readonly MoreMenuItem[];
  /** With nothing to choose, the button acts at once. */
  onPress?: () => void;
  onOpen?: () => void;
};

/** A button of the bar that opens a menu where there is something to choose. */
function MenuButton({
  label,
  icon: Icon,
  crowded,
  loading,
  disabled,
  items,
  onPress,
  onOpen,
}: MenuButtonProps) {
  const phone = useFormFactor();
  const id = useId();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // The rows stand still while the menu is open, whatever comes in meanwhile.
  const [shown, setShown] = useState<readonly MoreMenuItem[]>([]);
  const [menu, setMenu] = useState<{ Overlay: Menu } | null>(null);
  const [fetching, setFetching] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const openMenu = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setShown(items);
    onOpen?.();
    if (menu) {
      setOpen(true);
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
        className={crowded ? "pdf-action" : undefined}
        loading={loading || fetching}
        disabled={disabled}
        aria-haspopup={onPress ? undefined : "menu"}
        aria-expanded={onPress ? undefined : open}
        onPointerEnter={onPress ? undefined : warm}
        onFocus={onPress ? undefined : warm}
        onClick={onPress ?? openMenu}
      >
        <Icon aria-hidden />
        <span className="pdf-action-label">{label}</span>
      </LoadingButton>
      {menu && (
        <menu.Overlay
          open={open}
          onOpenChange={setOpen}
          items={shown}
          label={label}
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
