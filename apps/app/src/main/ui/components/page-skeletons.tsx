import { useContext, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  ChevronRight,
  Contrast,
  Ellipsis,
  Info,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  SunMoon,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { useDevicePermissionsSupported } from "@/lib/device-permissions";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { PageLayout } from "@/ui/components/page-layout";
import {
  OrderRowsSkeleton,
  PendingNeedChips,
} from "@/ui/components/order-rows/order-rows-skeleton";
import { OrdersModeSwitch } from "@/ui/components/order-rows/orders-mode-switch";
import { useOrdersMode } from "@/ui/components/order-rows/use-orders-mode";
import { PageHeader } from "@/ui/components/page-header";
import {
  PagePrimaryAction,
  PhonePrimaryActionHostContext,
} from "@/ui/components/page-primary-action";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { Skeleton } from "@/ui/components/motion";
import {
  PendingStatusLine,
  RegisterCard,
  PendingRegisterToolbar,
} from "@/ui/components/register-chrome";
import {
  ColorRecipeGridSkeleton,
  RegisterRowsSkeleton,
  masterListRowLayout,
} from "@/ui/components/register-loading";
import { ColorRecipeViewControl } from "@/ui/components/color-recipe-view-control";
import { SettingsRowsSkeleton } from "@/ui/components/settings-rows-skeleton";
import { Button } from "@/ui/components/ui/button";
import { Card } from "@/ui/components/ui/card";
import { Download } from "lucide-react";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useMoreFabOffset } from "@/ui/lib/more-fab-offset";
// The skeleton's classes live in the shell's own stylesheets, which load
// with the lazy app-shell and page chunks. Self-importing them keeps the
// boot skeleton styled from its first paint instead of flashing unstyled.
import "@/ui/components/shell.css";
import "@/ui/components/work-tabs.css";
import "@/ui/components/process-overview.css";
import "@/ui/styles/download.css";
export { ScanApproveSkeleton } from "@/ui/components/public-skeletons";

/**
 * Route-level loading skeletons. One skeleton per screen, mirroring that
 * screen's real layout: the shell renders these inside its
 * existing page gutter while a route chunk loads, so chrome never flashes.
 * Each skeleton copies the loaded screen's first frame (its real wrappers,
 * headings and control shapes), so the handoff never shifts geometry.
 */

/** The Settings section ids the URL may deep-link to, in the loaded page's
 *  own section order. Permissions exists only where the device exposes
 *  permission bridges. */
const SETTINGS_SECTION_IDS = [
  "appearance",
  "contrast",
  "controls",
  "updates",
  "permissions",
  "devices",
  "account",
] as const;

type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

/**
 * The page header every route skeleton renders for real: the loaded page's
 * own `PageHeader` element (same element, same classes) with the route's
 * real title and a disabled copy of its real primary action, so the header
 * the boot paints is the header the page lands on.
 */
function BootMoreAction({ label }: { label: string }) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useMoreFabOffset(phone && host !== null, host, triggerRef);
  if (!phone || !host) return null;
  return createPortal(
    <Button
      ref={triggerRef}
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      className="more-menu-fab"
      aria-label={label}
      disabled
    >
      <Ellipsis aria-hidden />
    </Button>,
    host,
  );
}

function StaticPageActions({
  more,
  action,
}: {
  more?: string;
  action?: { icon: React.ComponentType<{ className?: string }>; label: string };
}) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const Icon = action?.icon;
  if (!more && !(action && Icon)) return null;
  const capsule = action && Icon && (
    <PagePrimaryAction
      type="button"
      disabled
      icon={<Icon aria-hidden />}
      label={action.label}
    />
  );
  if (phone && host && capsule) {
    return (
      <>
        {more && <BootMoreAction label={more} />}
        {capsule}
      </>
    );
  }
  if (!more) return capsule;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button
        type="button"
        variant="outline"
        size="icon"
        shape="circle"
        aria-label={more}
        title={more}
        disabled
      >
        <Ellipsis aria-hidden />
      </Button>
      {capsule}
    </div>
  );
}

function StaticPageHeader({
  title,
  more,
  action,
}: {
  title: string;
  /** The loaded page keeps a header More menu; its own label, disabled. */
  more?: string;
  /** The loaded page's primary action: its real icon and label, disabled. */
  action?: { icon: React.ComponentType<{ className?: string }>; label: string };
}) {
  // The skeleton holds the action through the same component the page uses: on
  // a phone that means the floating capsule is in its final place, label and
  // size from the first paint, waiting in the shell's host for the rows. A bare
  // header capsule left the host empty until the page mounted, so the action
  // jumped in after the register had already painted.
  return (
    <PageHeader
      title={title}
      action={<StaticPageActions more={more} action={action} />}
    />
  );
}

/**
 * The Settings sections' copy, mirroring the loaded page's SECTION_META
 * (which stays in the settings chunk; the boot frame only needs the labels
 * and icons).
 */
const SETTINGS_SECTION_META: Record<
  SettingsSectionId,
  { label: string; icon: LucideIcon }
> = {
  appearance: {
    label: "Appearance",
    icon: SunMoon,
  },
  contrast: {
    label: "Contrast",
    icon: Contrast,
  },
  controls: {
    label: "Controls",
    icon: SlidersHorizontal,
  },
  updates: {
    label: "Updates",
    icon: RefreshCw,
  },
  permissions: {
    label: "Permissions",
    icon: ShieldCheck,
  },
  devices: {
    label: "Connected devices",
    icon: MonitorSmartphone,
  },
  account: {
    label: "Account",
    icon: UserRound,
  },
};

/** The quiet category headings the phone index groups its section rows under,
 *  mirroring the loaded page's SECTION_CATEGORIES. */
const SETTINGS_CATEGORIES: {
  label: string;
  sections: SettingsSectionId[];
}[] = [
  { label: "Account", sections: ["account", "devices"] },
  { label: "General", sections: ["appearance", "contrast"] },
  { label: "App & Device", sections: ["controls", "updates", "permissions"] },
];

/** Masters' per-list search copy, mirroring the loaded page's own map. */
const MASTER_SEARCH: Record<MasterKind, string> = {
  company: "Search companies",
  party: "Search parties",
  color: "Search colors",
  quality: "Search denier or quality",
  tare_item: "Search tare items",
};

type MasterKind = (typeof MASTER_LISTS)[number]["kind"];

function HomeSkeleton() {
  // Without Orders, Home holds no lanes to wait for.
  const orders = useAccess("orders").view;
  const lanes = orders
    ? (["Not sent", "With job workers", "Ready to deliver"] as const)
    : [];
  return (
    <div className="work-page-host">
      <PageLayout width="wide" role="status" aria-label="Loading Home…">
        <StaticPageHeader title="Home" />
        <section className="process-overview" aria-label="Home overview">
          <div className="home-lanes" aria-hidden>
            {lanes.map((title) => (
              <section key={title} className="home-lane">
                <div className="home-lane-head">
                  <div className="home-lane-title-group">
                    <h2 className="home-lane-title">{title}</h2>
                  </div>
                  <span className="home-lane-see-all">See all</span>
                </div>
                <div className="home-lane-loading">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              </section>
            ))}
          </div>
        </section>
      </PageLayout>
    </div>
  );
}

/**
 * One Settings section's list while its pane loads, mirroring the loaded
 * pane's own placeholder: Permissions and Devices still load a chunk with
 * two-line rows, while the panes that paint at once keep the modest list that
 * holds the page's height.
 */
function SettingsSectionRowsSkeleton({
  section,
}: {
  section: SettingsSectionId;
}) {
  return (
    <div aria-hidden>
      {section === "account" ? (
        <SettingsRowsSkeleton rows={2} twoLine label="Loading account…" />
      ) : section === "permissions" ? (
        <SettingsRowsSkeleton rows={4} twoLine label="Loading permissions…" />
      ) : section === "devices" ? (
        <SettingsRowsSkeleton
          rows={3}
          action
          twoLine
          label="Loading devices…"
        />
      ) : (
        <SettingsRowsSkeleton rows={3} label="Loading settings…" />
      )}
    </div>
  );
}

/**
 * Wide Settings opens the centered SettingsWindow dialog, not a page: the
 * scrim, the window's header (the muted "Settings" breadcrumb word, the
 * separator, the active section's title and the Close circle), the section
 * rail and the selected section's pane, all wearing the loaded dialog's own
 * classes so the dialog that replaces this placeholder lands in the same
 * box at the same place.
 */
function SettingsWindowSkeleton({
  sections,
  selected,
}: {
  sections: SettingsSectionId[];
  selected: SettingsSectionId;
}) {
  return (
    <>
      <div
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-50 bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        className="ui-dialog settings-dialog fixed z-50 rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <h2
            data-slot="dialog-title"
            className="settings-dialog-title font-heading text-(length:--text-title) leading-snug font-semibold tracking-(--tracking-section)"
          >
            Settings
          </h2>
          <span className="settings-dialog-separator" aria-hidden="true">
            /
          </span>
          <h1
            id="settings-section-title"
            className="settings-dialog-section-title"
          >
            {SETTINGS_SECTION_META[selected].label}
          </h1>
          <CloseButton
            label="Close settings"
            className="settings-dialog-close"
            disabled
          />
        </header>
        <div className="settings-dialog-body">
          <nav
            className="settings-dialog-navigation"
            aria-label="Settings sections"
          >
            <div className="settings-nav-list">
              {SETTINGS_CATEGORIES.map((category) => {
                const ids = category.sections.filter((id) =>
                  sections.includes(id),
                );
                if (ids.length === 0) return null;
                return (
                  <div key={category.label} className="settings-nav-group">
                    <p className="settings-nav-category">{category.label}</p>
                    {ids.map((id) => {
                      const { icon: Icon, label } = SETTINGS_SECTION_META[id];
                      return (
                        <div
                          key={id}
                          className="settings-nav-item"
                          aria-current={id === selected ? "page" : undefined}
                        >
                          <Icon aria-hidden />
                          <span>{label}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </nav>
          <div className="settings-dialog-main">
            <section
              className="settings-dialog-pane"
              aria-labelledby="settings-section-title"
            >
              <SettingsSectionRowsSkeleton section={selected} />
            </section>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * A phone Settings section page (`?section=`): the heading with its Back
 * topline, hidden on phone exactly as the loaded page hides it, above
 * the section's list rows.
 */
function SettingsSectionPageSkeleton({
  section,
}: {
  section: SettingsSectionId;
}) {
  return (
    <PageLayout
      width="compact"
      className="settings-page"
      role="status"
      aria-label="Loading Settings section…"
    >
      <div className="settings-page-heading" aria-hidden>
        <nav
          className="work-page-topline settings-back-wide"
          aria-label="Settings location"
        >
          <BackButton
            label="Back to Settings"
            className="work-page-back"
            disabled
          />
        </nav>
        <PageHeader title={SETTINGS_SECTION_META[section].label} />
      </div>
      <SettingsSectionRowsSkeleton section={section} />
    </PageLayout>
  );
}

function SettingsSkeleton() {
  const phone = useFormFactor();
  const permissionsSupported = useDevicePermissionsSupported();
  const [params] = useSearchParams();
  // Settings opens the same sections the shell reports: the Android permission
  // section exists only where the device exposes permission bridges.
  const sections = SETTINGS_SECTION_IDS.filter(
    (id) => id !== "permissions" || permissionsSupported,
  );
  // A deep link names one section; an unknown id resolves exactly as the
  // loaded page does: wide keeps Appearance selected, phone shows the index.
  const active = sections.find((id) => id === params.get("section")) ?? null;
  if (!phone) {
    return (
      <div role="status" aria-label="Loading Settings…">
        <SettingsWindowSkeleton
          sections={sections}
          selected={active ?? "appearance"}
        />
      </div>
    );
  }
  if (active) return <SettingsSectionPageSkeleton section={active} />;
  return (
    <PageLayout
      width="compact"
      className="settings-page"
      role="status"
      aria-label="Loading Settings…"
    >
      <div className="settings-page-heading" aria-hidden>
        <PageHeader title="Settings" />
      </div>
      <nav className="settings-page-navigation" aria-label="Settings sections">
        {SETTINGS_CATEGORIES.map((category, index) => {
          const ids = category.sections.filter((id) => sections.includes(id));
          if (ids.length === 0) return null;
          return (
            <section
              key={category.label}
              className="settings-nav-group"
              aria-labelledby={`settings-group-${index}`}
            >
              <h2
                id={`settings-group-${index}`}
                className="settings-nav-category"
              >
                {category.label}
              </h2>
              <div className="settings-nav-list">
                {ids.map((id) => {
                  const { icon: Icon, label } = SETTINGS_SECTION_META[id];
                  return (
                    <div key={id} className="settings-nav-item">
                      <Icon aria-hidden />
                      <span>{label}</span>
                      <ChevronRight
                        className="size-(--icon-size-sm) shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </nav>
    </PageLayout>
  );
}

function RecycleBinSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading recycle bin…">
      <StaticPageHeader title="Recycle bin" />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Deleted records"
          srOnlyTitle
          searchLabel="Search deleted records"
          placeholder="Search deleted records"
          // The retention note is constant policy copy, so it rides the
          // loading state as real text and the card keeps its place.
          lead={
            <div className="register-note">
              <Info aria-hidden />
              <p>
                Deleted records are listed here for 30 days and can be restored
                during that time. Older records stay stored until deleted.
              </p>
            </div>
          }
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="recycle"
            rows={3}
            label="Loading deleted records…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function HistorySkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading History…">
      <StaticPageHeader title="History" />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showSort={false}
          title="History"
          srOnlyTitle
          searchLabel="Search history"
          placeholder="Search what changed or who"
        />
        <RegisterCard>
          <div className="grid gap-(--space-2) p-4">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function UsersSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading users…">
      <StaticPageHeader
        title="Users"
        action={{ icon: Plus, label: "Add user" }}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          title="Users"
          srOnlyTitle
          searchLabel="Search users"
          placeholder="Search name, phone or email"
          sortLabel="Name: A to Z"
        />
        <RegisterCard>
          <RegisterRowsSkeleton kind="users" rows={3} label="Loading users…" />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

/* Route mapping ------------------------------------------------------------ */

/**
 * Signed-in boot: mirror the shell chrome while auth resolves so the sidebar,
 * header and page surface do not appear only after a standalone splash.
 */
/**
 * The shell's screens: the one route set App.tsx's router and the skeleton
 * map below are typed against. A new route fails typecheck until
 * `SHELL_SKELETONS` has its skeleton, so no shell screen can ship without one.
 * Both the route set and the skeleton map stay exported for the route/skeleton
 * contract test: every shell route needs one unique, matching skeleton.
 */
export const SHELL_ROUTES = [
  "/",
  "/orders",
  "/job-work",
  "/challans",
  "/tracker",
  "/color-recipes",
  "/recycle-bin",
  "/history",
  "/users",
  "/downloads",
  "/settings",
  "/masters",
] as const;

export type ShellRoute = (typeof SHELL_ROUTES)[number];

export const SHELL_SKELETONS: Record<ShellRoute, React.ReactNode> = {
  "/": <HomeSkeleton />,
  "/orders": <OrdersSkeleton />,
  "/job-work": <JobWorkSkeleton />,
  "/challans": <ChallansSkeleton />,
  "/tracker": <TrackerSkeleton />,
  "/color-recipes": <ColorRecipesSkeleton />,
  "/recycle-bin": <RecycleBinSkeleton />,
  "/history": <HistorySkeleton />,
  "/users": <UsersSkeleton />,
  "/downloads": <DownloadsSkeleton />,
  "/settings": <SettingsSkeleton />,
  "/masters": <MastersSkeleton />,
};

function OrdersSkeleton() {
  const phone = useFormFactor();
  const { mode } = useOrdersMode();
  const modeSwitch = <OrdersModeSwitch value={mode} disabled />;
  const newOrder = useAccess("orders").edit
    ? { icon: Plus, label: "New order" }
    : undefined;
  if (mode === "rows") {
    return (
      <PageLayout role="status" aria-label="Loading orders…">
        <StaticPageHeader title="Orders" action={newOrder} />
        <section className="register-section" aria-hidden>
          {phone && <div className="orders-phone-top-row">{modeSwitch}</div>}
          <PendingRegisterToolbar
            viewControl={modeSwitch}
            title="Orders"
            srOnlyTitle
            searchLabel="Search order rows"
            placeholder="Search party, order, denier, color"
            lead={<PendingNeedChips />}
          />
          <OrderRowsSkeleton />
        </section>
      </PageLayout>
    );
  }
  return (
    <PageLayout role="status" aria-label="Loading orders…">
      <StaticPageHeader title="Orders" action={newOrder} />
      {phone && <div className="mb-3">{modeSwitch}</div>}
      <MetricStrip
        className="register-summary"
        label="Order summary"
        metrics={[
          { label: "Open", value: undefined },
          { label: "In progress", value: undefined },
          { label: "Completed", value: undefined },
          // Cancelled holds its own figure on the loaded strip, so the fourth
          // tile keeps the same phone grid and the same column tracks.
          { label: "Cancelled", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          viewControl={modeSwitch}
          title="Orders"
          srOnlyTitle
          searchLabel="Search orders"
          placeholder="Search orders"
          lead={
            phone && (
              <div className="section-chips register-section-chips">
                <span className="section-chip">All</span>
                <span className="section-chip">Open</span>
                <span className="section-chip">In progress</span>
                <span className="section-chip">Completed</span>
                <span className="section-chip">Cancelled</span>
              </div>
            )
          }
        />
        <RegisterCard>
          <RegisterRowsSkeleton kind="orders" label="Loading orders…" />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function JobWorkSkeleton() {
  const phone = useFormFactor();
  const canEdit = useAccess("job_work").edit;
  const canEditSeries = useAccess("challans").edit;
  return (
    <PageLayout width="wide" role="status" aria-label="Loading job work…">
      <StaticPageHeader
        title="Job work"
        more={canEdit && canEditSeries ? "More job work actions" : undefined}
        action={
          canEdit
            ? {
                icon: Plus,
                label: phone ? "New challan" : "New Job Work Challan",
              }
            : undefined
        }
      />
      <section className="register-section" aria-hidden>
        <div className="section-chips register-section-chips">
          <span className="section-chip">With job worker</span>
          <span className="section-chip">Returned</span>
          <span className="section-chip">All</span>
          <span className="section-chip">Rejected</span>
        </div>
        <PendingStatusLine />
        <RegisterCard>
          <div className="p-4 grid gap-(--space-2)">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ChallansSkeleton() {
  const canEdit = useAccess("challans").edit;
  return (
    <PageLayout role="status" aria-label="Loading challans…">
      <StaticPageHeader
        title="Challans"
        more="More challan actions"
        action={canEdit ? { icon: Plus, label: "New challan" } : undefined}
      />
      <MetricStrip
        className="register-summary"
        label="Challan summary"
        metrics={[
          { label: "Total net", value: undefined, unit: "kg" },
          { label: "Total rows", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Challans"
          srOnlyTitle
          searchLabel="Search challan entries"
          placeholder="Search challan no, party or lot"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="challan"
            rows={3}
            label="Loading challan rows…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function TrackerSkeleton() {
  return (
    <PageLayout width="wide" role="status" aria-label="Loading tracker…">
      <StaticPageHeader title="Tracker" />
      <section className="register-section" aria-hidden>
        <div className="grid gap-(--space-2) p-(--space-4) border border-border rounded-(--radius-surface) bg-card">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </section>
    </PageLayout>
  );
}

function ColorRecipesSkeleton() {
  const phone = useFormFactor();
  const canEdit = useAccess("color_recipes").edit;
  const viewControl = <ColorRecipeViewControl value="list" disabled />;
  return (
    <PageLayout role="status" aria-label="Loading color recipes…">
      <StaticPageHeader
        title="Color recipes"
        action={canEdit ? { icon: Plus, label: "Add recipe" } : undefined}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          title="Color recipes"
          srOnlyTitle
          searchLabel="Search color recipes"
          placeholder="Search denier, color or note"
          sortLabel="Denier: A to Z"
          viewControl={viewControl}
          lead={
            phone && <div className="color-recipe-view-bar">{viewControl}</div>
          }
        />
        <RegisterCard>
          <ColorRecipeGridSkeleton rows={6} label="Loading color recipes…" />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function MastersSkeleton() {
  const [params] = useSearchParams();
  // An absent or unknown list opens Companies, exactly as the loaded page
  // resolves it.
  const list =
    MASTER_LISTS.find((item) => item.kind === params.get("list")) ??
    MASTER_LISTS[0];
  // The route skeleton wears the row shape the addressed list paints, so the
  // handoff to the loaded page never changes the columns or the card layout.
  const rowLayout = masterListRowLayout(list.kind);
  const wide = useWideLayout();
  const manager = useIsManager();
  const mastersEdit = useAccess("masters").edit;
  const add = (list.kind === "company" ? manager : mastersEdit)
    ? { icon: Plus, label: `Add ${list.singular}` }
    : undefined;
  const actions = add && <StaticPageActions action={add} />;
  const masterNav = (
    <nav aria-hidden aria-label="Master lists">
      <div className="section-chips register-section-chips master-list-nav">
        {MASTER_LISTS.map((item) => (
          <span
            key={item.kind}
            className="section-chip"
            aria-current={item.kind === list.kind ? "page" : undefined}
          >
            {item.label}
          </span>
        ))}
      </div>
    </nav>
  );
  return (
    <PageLayout role="status" aria-label="Loading Masters…">
      <StaticPageHeader title="Masters" action={wide ? undefined : add} />
      <section className="register-section" aria-hidden>
        {wide && masterNav}
        <PendingRegisterToolbar
          showFilters={false}
          title={list.label}
          srOnlyTitle
          searchLabel={MASTER_SEARCH[list.kind]}
          placeholder={MASTER_SEARCH[list.kind]}
          sortLabel="Name: A to Z"
          actions={wide ? actions : undefined}
          lead={wide ? undefined : masterNav}
        />
        <RegisterCard className="master-register">
          <RegisterRowsSkeleton
            kind={rowLayout.skeletonKind}
            cardMenu={rowLayout.titleRowMenu ? "title" : "footer"}
            cardDetails={rowLayout.hasDetails}
            label={`Loading ${list.label.toLowerCase()}…`}
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

const DOWNLOAD_SKELETON_ROWS = [
  {
    key: "windows",
    name: "Windows",
    buttons: [
      { label: "64-bit", ariaLabel: "Download for Windows, 64-bit" },
      { label: "ARM", ariaLabel: "Download for Windows, ARM" },
    ],
  },
  {
    key: "mac",
    name: "macOS",
    detail: "Apple Silicon",
    buttons: [
      { label: "Download", ariaLabel: "Download for macOS, Apple Silicon" },
    ],
  },
  {
    key: "linux",
    name: "Linux",
    buttons: [
      { label: "64-bit", ariaLabel: "Download for Linux, 64-bit" },
      { label: "ARM", ariaLabel: "Download for Linux, ARM" },
    ],
  },
  {
    key: "android",
    name: "Android",
    detail: "APK",
    buttons: [{ label: "Download", ariaLabel: "Download for Android, APK" }],
  },
] as const;

function DownloadsSkeleton() {
  return (
    <PageLayout width="download" role="status" aria-label="Loading downloads…">
      <div className="download-head" data-has-version="true">
        <PageHeader title="Download app" />
        <div className="download-version">
          <Skeleton className="h-4 w-24" />
        </div>
      </div>
      <div className="download-cards" aria-hidden>
        <Card className="download-list-card">
          <div className="download-list-head">
            <h2 className="download-list-title">All devices</h2>
          </div>
          <ul className="download-rows">
            {DOWNLOAD_SKELETON_ROWS.map((row) => (
              <li key={row.key} className="download-row">
                <div className="download-row-main">
                  <span className="download-row-icon">
                    <Skeleton shape="control" className="size-full" />
                  </span>
                  <div className="download-row-copy">
                    <span className="download-row-name">{row.name}</span>
                    {"detail" in row && (
                      <span className="download-meta">{row.detail}</span>
                    )}
                  </div>
                </div>
                <div className="download-row-actions">
                  {row.buttons.map((button) => (
                    <Button
                      key={button.ariaLabel}
                      variant="outline"
                      size="sm"
                      disabled
                      aria-label={button.ariaLabel}
                    >
                      <Download aria-hidden />
                      {button.label}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </PageLayout>
  );
}

/** Trailing slashes resolve to the same screen; `/` stays `/`. */
function normalizePathname(pathname: string): string {
  const stripped = pathname.replace(/\/+$/, "");
  return stripped === "" ? "/" : stripped;
}

function isShellRoute(pathname: string): pathname is ShellRoute {
  return SHELL_ROUTES.some((route) => route === pathname);
}

/** Maps a shell pathname to the skeleton shaped like that screen.
 * Outside the shell route set (standalone route, 404) there is
 * no page to shape, so nothing renders. */
export function routeSkeleton(pathname: string): React.ReactNode {
  const normalized = normalizePathname(pathname);
  if (!isShellRoute(normalized)) return undefined;
  return SHELL_SKELETONS[normalized];
}
