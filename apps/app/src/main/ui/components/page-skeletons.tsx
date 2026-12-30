import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { useWindowHandoff } from "@/ui/lib/window-handoff";
import { canOpenHref } from "@/ui/lib/route-access";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { NoAccessPage } from "@/ui/pages/no-access";
import { NotFoundPage } from "@/ui/pages/not-found";
import { lazyRoute } from "@/lib/lazy-route";
import { likelyDownloadTarget } from "@/lib/likely-download-target";
import { warmLater } from "@/lib/warm-code";
import { lazy, Suspense, useContext, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  ChevronRight,
  CircleArrowUp,
  CircleUserRound,
  Ellipsis,
  Info,
  MonitorSmartphone,
  Paintbrush,
  Plus,
  Search,
  ShieldCheck,
  ToggleRight,
  type LucideIcon,
} from "lucide-react";

import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { useDevicePermissionsSupported } from "@/lib/device-permissions";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { PageLayout } from "@/ui/components/page-layout";
import {
  OrderRowsSkeleton,
  PendingNeedChips,
  orderRowsListKey,
  parseOrderRowNeed,
} from "@/ui/components/order-rows/order-rows-skeleton";
import {
  ORDER_ROW_NEED_DEFS,
  type OrderRowNeedFilter,
} from "@/ui/components/order-rows/order-row-helpers";
import { keptView } from "@/lib/restart-views";
import { WorkTabIdContext } from "@/ui/lib/tab-work-state";
import { OrdersModeSwitch } from "@/ui/components/order-rows/orders-mode-switch";
import { useOrdersMode } from "@/ui/components/order-rows/use-orders-mode";
import { useShellBackAction } from "@/ui/components/shell-back";
import { PageHeader } from "@/ui/components/page-header";
import {
  PagePrimaryAction,
  PhonePrimaryActionHostContext,
} from "@/ui/components/page-primary-action";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { Skeleton } from "@/ui/components/motion";
import {
  HistoryRowsSkeleton,
  HomeLanesSkeleton,
  JobWorkChipsSkeleton,
  JobWorkPhoneSearchSkeleton,
  JobWorkersSkeleton,
  RejectRowsSkeleton,
  TrackerRowsSkeleton,
  jobWorkListKey,
  jobWorkSkeletonKind,
  type JobWorkTab,
} from "@/ui/components/flow-skeletons";
import {
  CHALLAN_CHIP_IN_USE,
  CHALLAN_CHIPS_LIST,
  PendingChallanChips,
  challanListKey,
} from "@/ui/components/challan-chips";
import {
  TotalsStrip,
  TrackerViewChips,
  trackerTotalsForView,
  type TrackerView,
} from "@/ui/components/tracker/totals-strip";
import { loadedLabels, loadingRows } from "@/ui/lib/loaded-shape";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";
import {
  ChipCount,
  RegisterCard,
  PendingRegisterToolbar,
} from "@/ui/components/register-chrome";
import {
  ColorRecipeGridSkeleton,
  EmptyLoading,
  RegisterRowsSkeleton,
  masterListRowLayout,
} from "@/ui/components/register-loading";
import { ColorRecipeViewControl } from "@/ui/components/color-recipe-view-control";
import { SettingsTile } from "@/ui/components/settings-group";
import { SettingsPaneSkeleton } from "@/ui/components/settings-rows-skeleton";
import { Kbd } from "@/ui/components/ui/kbd";
import { Button } from "@/ui/components/ui/button";
import { DotsButton } from "@/ui/components/dots-button";
import { Card } from "@/ui/components/ui/card";
import {
  AndroidGlyph,
  AppleGlyph,
  LinuxGlyph,
  WindowsGlyph,
} from "@/ui/components/brand-icons";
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
    <DotsButton
      place="bar"
      ref={triggerRef}
      className="more-menu-fab"
      aria-label={label}
      disabled
    />,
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
      <DotsButton
        place="bar"

        aria-label={more}
        title={more}
        disabled
      />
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
    icon: Paintbrush,
  },
  controls: {
    label: "Controls",
    icon: ToggleRight,
  },
  updates: {
    label: "Updates",
    icon: CircleArrowUp,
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
    icon: CircleUserRound,
  },
};

/** The quiet category headings the phone index groups its section rows under,
 *  mirroring the loaded page's SECTION_CATEGORIES. */
const SETTINGS_CATEGORIES: {
  label: string;
  sections: SettingsSectionId[];
}[] = [
  { label: "Account", sections: ["account", "devices"] },
  {
    label: "App",
    sections: ["appearance", "controls", "updates", "permissions"],
  },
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
  // Without Orders, Home holds no lists to wait for.
  const orders = useAccess("orders").view;
  const send = useAccess("job_work").edit;
  const deliver = useAccess("challans").edit;
  const mastersEdit = useAccess("masters").edit;
  const ordersEdit = useAccess("orders").edit;
  return (
    <div className="work-page-host">
      <PageLayout width="wide" role="status" aria-label="Loading Home…">
        <StaticPageHeader title="Home" />
        {orders ? (
          <HomeLanesSkeleton
            canAct={{ to_send: send, at_worker: send, ready: deliver }}
            start={{
              addParty: mastersEdit,
              addDenier: mastersEdit,
              makeOrder: ordersEdit,
            }}
          />
        ) : (
          <RegisterCard>
            <EmptyLoading />
          </RegisterCard>
        )}
      </PageLayout>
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
  useWindowHandoff("loading");
  return (
    <>
      <div
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        className="ui-dialog settings-dialog fixed z-(--z-overlay) rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <h2
            data-slot="dialog-title"
            className="settings-dialog-title font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)"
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
            <div className="settings-search">
              <Search
                aria-hidden
                className="settings-search-icon size-(--icon-size-sm) shrink-0"
              />
              <input
                type="search"
                aria-label="Search settings"
                placeholder="Search"
                className="settings-search-input"
                disabled
              />
              <Kbd aria-hidden="true">/</Kbd>
            </div>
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
              <SettingsPaneSkeleton pane={selected} />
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
  const [, setParams] = useSearchParams();
  // The phone header shows Back, not the menu, from the first paint.
  useShellBackAction({
    onBack: () => setParams({}, { replace: true }),
    label: "Back to Settings",
  });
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
      <SettingsPaneSkeleton pane={section} />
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
                      <SettingsTile>
                        <Icon />
                      </SettingsTile>
                      <span>{label}</span>
                      <ChevronRight
                        className="settings-row-chevron"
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
          sortChars={"Listed until: furthest first".length}
          // The retention note is constant policy copy, so it rides the
          // loading state as real text and the card keeps its place.
          figures={
            <div className="register-note">
              <Info aria-hidden />
              <p>Restore a deleted record within 30 days.</p>
            </div>
          }
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="recycle"
            list="Deleted records"
            label="Loading deleted records…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function HistorySkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading logs…">
      <StaticPageHeader title="Logs" />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showSort={false}
          title="Logs"
          srOnlyTitle
          searchLabel="Search logs"
          placeholder="Search what changed or who"
        />
        <RegisterCard>
          <HistoryRowsSkeleton />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function UsersSkeleton() {
  const wide = useWideLayout();
  const add = { icon: Plus, label: "Add user" };
  return (
    <PageLayout role="status" aria-label="Loading users…">
      <StaticPageHeader title="Users" action={wide ? undefined : add} />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          title="Users"
          srOnlyTitle
          searchLabel="Search users"
          placeholder="Search name, phone or email"
          sortLabel="Name: A to Z"
          actions={wide ? <StaticPageActions action={add} /> : undefined}
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="users"
            list="Users"
            label="Loading users…"
          />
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
  "/logs",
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
  "/logs": <HistorySkeleton />,
  "/users": <UsersSkeleton />,
  "/downloads": <DownloadsSkeleton />,
  "/settings": <SettingsSkeleton />,
  "/masters": <MastersSkeleton />,
};

function OrdersSkeleton() {
  const phone = useFormFactor();
  const wide = useWideLayout();
  const [params] = useSearchParams();
  const tabId = useContext(WorkTabIdContext);
  const { mode } = useOrdersMode();
  const orders = useAccess("orders").edit;
  const send = useAccess("job_work").edit;
  const deliver = useAccess("challans").edit;
  const canSelect = send || deliver;
  const modeSwitch = <OrdersModeSwitch value={mode} disabled />;
  const newOrder = orders ? { icon: Plus, label: "New order" } : undefined;
  const rawStatus = keptView<string>(tabId, "/orders:status", "");
  const activeStatus =
    rawStatus === "open" ||
    rawStatus === "completed" ||
    rawStatus === "cancelled"
      ? rawStatus
      : "";
  const statusChipsRef = useSectionChipsScroll(activeStatus);
  const actions =
    wide && newOrder ? <StaticPageActions action={newOrder} /> : undefined;
  if (mode === "rows") {
    const needParam = params.get("needs");
    const hasNeedParam =
      needParam !== null &&
      ORDER_ROW_NEED_DEFS.some((def) => def.id === needParam);
    const need = parseOrderRowNeed(
      hasNeedParam
        ? needParam
        : keptView<OrderRowNeedFilter>(tabId, "/orders:need", "all_open"),
    );
    return (
      <PageLayout role="status" aria-label="Loading orders…">
        <StaticPageHeader title="Orders" action={wide ? undefined : newOrder} />
        <section className="register-section" aria-hidden>
          <PendingRegisterToolbar
            viewControl={modeSwitch}
            actions={actions}
            title="Orders"
            srOnlyTitle
            searchLabel="Search order rows"
            placeholder="Search party, order, denier, color"
            sortChars={"Due date: earliest first".length}
            lead={<PendingNeedChips active={need} />}
            figures={
              phone ? (
                <div className="orders-phone-top-row">
                  {modeSwitch}
                  {canSelect && loadingRows(orderRowsListKey(need)) > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="orders-select-toggle"
                      disabled
                    >
                      Select
                    </Button>
                  )}
                </div>
              ) : undefined
            }
          />
          <OrderRowsSkeleton view="rows" need={need} />
        </section>
      </PageLayout>
    );
  }
  return (
    <PageLayout role="status" aria-label="Loading orders…">
      <StaticPageHeader title="Orders" action={wide ? undefined : newOrder} />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          viewControl={modeSwitch}
          actions={actions}
          title="Orders"
          srOnlyTitle
          searchLabel="Search orders"
          placeholder="Search orders"
          sortChars={"Due date: earliest first".length}
          lead={
            <div
              ref={statusChipsRef}
              className="section-chips register-section-chips"
            >
              {[
                { id: "", label: "All" },
                { id: "open", label: "Open" },
                { id: "completed", label: "Completed" },
                { id: "cancelled", label: "Cancelled" },
              ].map(({ id, label }) => (
                <span
                  key={label}
                  className="section-chip"
                  aria-current={id === activeStatus ? "page" : undefined}
                >
                  {label}
                  <ChipCount />
                </span>
              ))}
            </div>
          }
          figures={
            phone ? (
              <div className="orders-phone-top-row">{modeSwitch}</div>
            ) : undefined
          }
        />
        <OrderRowsSkeleton view="orders" />
      </section>
    </PageLayout>
  );
}

function keptJobWorkTab(tabId: string | null): JobWorkTab {
  const saved = keptView<string>(tabId, "/job-work:filter", "out");
  return saved === "out" ||
    saved === "returned" ||
    saved === "all" ||
    saved === "rejected" ||
    saved === "workers"
    ? saved
    : "out";
}

function JobWorkSkeleton() {
  const phone = useFormFactor();
  const wide = useWideLayout();
  const canEdit = useAccess("job_work").edit;
  const tabId = useContext(WorkTabIdContext);
  const tab = keptJobWorkTab(tabId);
  const newChallan = canEdit ? { icon: Plus, label: "New challan" } : undefined;
  return (
    <PageLayout width="wide" role="status" aria-label="Loading job work…">
      <StaticPageHeader
        title="Job work"
        action={wide ? undefined : newChallan}
      />
      <section className="register-section jw-page" aria-hidden>
        <PendingRegisterToolbar
          title="Job work"
          srOnlyTitle
          showFilters={false}
          showSort={false}
          searchLabel="Search lots"
          placeholder="Search lot, denier, color or worker"
          actions={
            wide && newChallan ? (
              <StaticPageActions action={newChallan} />
            ) : undefined
          }
          lead={<JobWorkChipsSkeleton tab={tab} />}
          figures={phone ? <JobWorkPhoneSearchSkeleton /> : undefined}
        />
        {tab === "rejected" ? (
          <RejectRowsSkeleton canEdit={canEdit} />
        ) : tab === "workers" ? (
          phone ? (
            <JobWorkersSkeleton />
          ) : (
            <RegisterCard>
              <JobWorkersSkeleton />
            </RegisterCard>
          )
        ) : (
          <RegisterCard>
            <RegisterRowsSkeleton
              kind={jobWorkSkeletonKind(tab, canEdit)}
              list={jobWorkListKey(tab)}
              label="Loading job work lots…"
            />
          </RegisterCard>
        )}
      </section>
    </PageLayout>
  );
}

function ChallansSkeleton() {
  const wide = useWideLayout();
  const challans = useAccess("challans");
  const dispatch = challans.edit;
  const jobWork = useAccess("job_work").edit;
  const canEdit = dispatch || jobWork;
  const hasMore = challans.view || challans.edit;
  const moreLabel = hasMore ? "More challan actions" : undefined;
  const newChallan = canEdit ? { icon: Plus, label: "New challan" } : undefined;
  const tabId = useContext(WorkTabIdContext);
  const rawList = keptView<string>(
    tabId,
    "/challans:list",
    loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id ?? "",
  );
  const series = loadedLabels(CHALLAN_CHIPS_LIST);
  const activeList =
    rawList === "drafts" && canEdit
      ? "drafts"
      : rawList &&
          rawList !== "all" &&
          series.some((item) => item.id === rawList)
        ? rawList
        : (series[0]?.id ?? "");
  const isDrafts = activeList === "drafts";
  const hasChips = canEdit || series.length > 0;
  return (
    <PageLayout role="status" aria-label="Loading challans…">
      <StaticPageHeader
        title="Challans"
        more={wide ? undefined : moreLabel}
        action={wide ? undefined : newChallan}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Challans"
          srOnlyTitle
          searchLabel={isDrafts ? "Search drafts" : "Search challan entries"}
          placeholder={
            isDrafts
              ? "Search party, type, lot or color"
              : "Search challan no, party or lot"
          }
          sortLabel={
            isDrafts ? "Last saved: newest first" : "Date: newest first"
          }
          sortChars={
            isDrafts
              ? "Last saved: newest first".length
              : "Net kg: high to low".length
          }
          actions={
            wide ? (
              <StaticPageActions more={moreLabel} action={newChallan} />
            ) : undefined
          }
          lead={
            hasChips ? (
              <PendingChallanChips
                series={series}
                canMake={canEdit}
                active={activeList}
              />
            ) : undefined
          }
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="challan"
            list={challanListKey(activeList)}
            label="Loading challan rows…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function keptTrackerView(tabId: string | null): TrackerView {
  const saved = keptView<string>(tabId, "/tracker:view", "orders");
  return saved === "orders" || saved === "workers" || saved === "noOrder"
    ? saved
    : "orders";
}

function TrackerSkeleton() {
  const tabId = useContext(WorkTabIdContext);
  const view = keptTrackerView(tabId);
  const totalsLabel =
    view === "workers"
      ? "Job worker totals"
      : view === "noOrder"
        ? "No order totals"
        : "Filtered totals";
  const placeholder =
    view === "workers"
      ? "Search job worker"
      : view === "noOrder"
        ? "Search lot, worker, denier or color"
        : "Search party, order, denier or color";
  return (
    <PageLayout
      width="wide"
      className="tracker-page"
      role="status"
      aria-label="Loading tracker…"
    >
      <StaticPageHeader title="Tracker" />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Tracker"
          srOnlyTitle
          searchLabel="Search tracker"
          placeholder={placeholder}
          lead={<TrackerViewChips value={view} />}
          figures={
            <TotalsStrip
              items={trackerTotalsForView(view)}
              label={totalsLabel}
              loading
            />
          }
        />
        <TrackerRowsSkeleton view={view} />
      </section>
    </PageLayout>
  );
}

function ColorRecipesSkeleton() {
  const phone = useFormFactor();
  const wide = useWideLayout();
  const tabId = useContext(WorkTabIdContext);
  const { edit: canEdit, remove: canRemove } = useAccess("color_recipes");
  const view: "list" | "grid" =
    keptView<string>(tabId, "/color-recipes:view", "list") === "grid"
      ? "grid"
      : "list";
  const viewControl = <ColorRecipeViewControl value={view} disabled />;
  const add = canEdit ? { icon: Plus, label: "Add recipe" } : undefined;
  return (
    <PageLayout role="status" aria-label="Loading color recipes…">
      <StaticPageHeader title="Color recipes" action={wide ? undefined : add} />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          title="Color recipes"
          srOnlyTitle
          searchLabel="Search color recipes"
          placeholder="Search denier, color or note"
          sortLabel="Denier: A to Z"
          viewControl={viewControl}
          actions={wide && add ? <StaticPageActions action={add} /> : undefined}
          figures={
            phone ? (
              <div className="color-recipe-view-bar">{viewControl}</div>
            ) : undefined
          }
        />
        <RegisterCard>
          <ColorRecipeGridSkeleton
            view={view}
            showActions={canEdit || canRemove}
          />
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
  const wide = useWideLayout();
  const manager = useIsManager();
  const mastersAccess = useAccess("masters");
  const canEdit = list.kind === "company" ? manager : mastersAccess.edit;
  const canDelete = list.kind === "company" ? manager : mastersAccess.remove;
  const rowLayout = masterListRowLayout(list.kind, canEdit || canDelete);
  const add = canEdit
    ? { icon: Plus, label: `Add ${list.singular}` }
    : undefined;
  const actions = add && <StaticPageActions action={add} />;
  // The chosen list is in view from the first frame, as on the loaded page.
  const navRef = useSectionChipsScroll(list.kind);
  const masterNav = (
    <nav aria-hidden aria-label="Master lists">
      <div
        ref={navRef}
        className="section-chips register-section-chips master-list-nav"
      >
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
        <PendingRegisterToolbar
          showFilters={false}
          title={list.label}
          srOnlyTitle
          searchLabel={MASTER_SEARCH[list.kind]}
          placeholder={MASTER_SEARCH[list.kind]}
          sortLabel="Name: A to Z"
          actions={wide ? actions : undefined}
          lead={masterNav}
        />
        <RegisterCard className="master-register">
          <RegisterRowsSkeleton
            kind={rowLayout.skeletonKind}
            list={list.label}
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
    icon: WindowsGlyph,
    buttons: [
      {
        key: "win-x64",
        label: "64-bit",
        detail: "64-bit",
        ariaLabel: "Download for Windows, 64-bit",
      },
      {
        key: "win-arm64",
        label: "ARM",
        detail: "ARM",
        ariaLabel: "Download for Windows, ARM",
      },
    ],
  },
  {
    key: "mac",
    name: "macOS",
    icon: AppleGlyph,
    detail: "Apple Silicon",
    buttons: [
      {
        key: "mac-arm64",
        label: "Download",
        detail: "Apple Silicon",
        ariaLabel: "Download for macOS, Apple Silicon",
      },
    ],
  },
  {
    key: "linux",
    name: "Linux",
    icon: LinuxGlyph,
    buttons: [
      {
        key: "linux-x64",
        label: "64-bit",
        detail: "64-bit",
        ariaLabel: "Download for Linux, 64-bit",
      },
      {
        key: "linux-arm64",
        label: "ARM",
        detail: "ARM",
        ariaLabel: "Download for Linux, ARM",
      },
    ],
  },
  {
    key: "android",
    name: "Android",
    icon: AndroidGlyph,
    detail: "APK",
    buttons: [
      {
        key: "android",
        label: "Download",
        detail: "APK",
        ariaLabel: "Download for Android, APK",
      },
    ],
  },
] as const;

function DownloadsSkeleton() {
  const primaryKey = likelyDownloadTarget().target;
  const primaryRow = primaryKey
    ? (DOWNLOAD_SKELETON_ROWS.find((row) =>
        row.buttons.some((button) => button.key === primaryKey),
      ) ?? null)
    : null;
  const primaryButton = primaryRow?.buttons.find(
    (button) => button.key === primaryKey,
  );
  const PrimaryIcon = primaryRow?.icon;
  const listRows = DOWNLOAD_SKELETON_ROWS.flatMap((row) => {
    const buttons = row.buttons.filter((button) => button.key !== primaryKey);
    return buttons.length > 0 ? [{ row, buttons }] : [];
  });
  return (
    <PageLayout width="download" role="status" aria-label="Loading downloads…">
      <div className="download-head" data-has-version="true">
        <PageHeader title="Download app" />
        <div className="download-version">
          <Skeleton className="h-4 w-24" />
        </div>
      </div>
      <div className="download-cards" aria-hidden>
        {primaryRow && primaryButton && PrimaryIcon && (
          <Card className="download-primary">
            <div className="download-primary-main">
              <span className="download-icon-tile" aria-hidden="true">
                <PrimaryIcon />
              </span>
              <div className="download-primary-copy">
                <h2 className="section-title">{primaryRow.name}</h2>
                <p className="download-meta">{primaryButton.detail}</p>
              </div>
            </div>
            <Button
              size="default"
              disabled
              aria-label={primaryButton.ariaLabel}
              className="download-primary-action"
            >
              <Download aria-hidden />
              Download
            </Button>
          </Card>
        )}
        <Card className="download-list-card">
          <div className="download-list-head">
            <h2 className="section-title">
              {primaryKey ? "Other devices" : "All devices"}
            </h2>
          </div>
          <ul className="download-rows">
            {listRows.map(({ row, buttons }) => {
              const Icon = row.icon;
              const single = buttons.length === 1 ? buttons[0] : null;
              return (
                <li key={row.key} className="download-row">
                  <div className="download-row-main">
                    <span className="download-row-icon" aria-hidden="true">
                      <Icon />
                    </span>
                    <div className="download-row-copy">
                      <span className="download-row-name">{row.name}</span>
                      {single && (
                        <span className="download-meta">{single.detail}</span>
                      )}
                    </div>
                  </div>
                  <div className="download-row-actions">
                    {buttons.map((button) => (
                      <Button
                        key={button.ariaLabel}
                        variant="outline"
                        size="sm"
                        disabled
                        aria-label={button.ariaLabel}
                      >
                        <Download aria-hidden />
                        {single ? "Download" : button.label}
                      </Button>
                    ))}
                  </div>
                </li>
              );
            })}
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

/** Loading frames for forms and records, with the form styles they need. A
 *  start on such an address loads them before its first paint (main.tsx);
 *  every other start fetches them quietly later. */
export const TaskSkeleton = lazyRoute(() =>
  import("@/ui/components/task-skeleton").then((module) => ({
    default: module.TaskSkeleton,
  })),
);
warmLater(TaskSkeleton.preload);

function RouteSkeleton({ route }: { route: ShellRoute }) {
  const [params] = useSearchParams();
  const task = params.get(WORK_LAYER_PARAM);
  const page = SHELL_SKELETONS[route];
  const refused = useAuth(
    ({ user }) =>
      user !== null && !canOpenHref(user, `${route}?${params.toString()}`),
  );
  if (refused) return <NoAccessPage />;
  if (!task) return page;
  return (
    <Suspense fallback={null}>
      <TaskSkeleton route={route} task={task} page={page} />
    </Suspense>
  );
}

/**
 * Maps a shell pathname to the skeleton shaped like that screen, or like the
 * task its address opens. An address with no page, or one this person may not
 * open, has nothing to wait for: it says so at once.
 */
export function routeSkeleton(pathname: string): React.ReactNode {
  const normalized = normalizePathname(pathname);
  if (!isShellRoute(normalized)) return <NotFoundPage />;
  return <RouteSkeleton route={normalized} />;
}

/** Pages that list records. Their last row clears the floating controls of a
 *  phone, from the loading frame on. */
const NO_REGISTER: readonly string[] = ["/", "/settings", "/downloads"];

export function pageHasRegister(href: string): boolean {
  const pathname = normalizePathname(href.split(/[?#]/, 1)[0] ?? "/");
  return isShellRoute(pathname) && !NO_REGISTER.includes(pathname);
}
