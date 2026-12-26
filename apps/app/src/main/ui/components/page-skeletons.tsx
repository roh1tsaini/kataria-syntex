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
  Search,
  ShieldCheck,
  SlidersHorizontal,
  SunMoon,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { useDevicePermissionsSupported } from "@/lib/device-permissions";
import { useMasters } from "@/store/masters";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import {
  PagePrimaryAction,
  PhonePrimaryActionHostContext,
} from "@/ui/components/page-primary-action";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { Skeleton } from "@/ui/components/motion";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  CountPillSkeleton,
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
import {
  RegisterSectionChips,
  REGISTER_ALL_SECTION,
} from "@/ui/components/register-sections";
import { Button } from "@/ui/components/ui/button";
import { useRegisterView } from "@/ui/hooks/use-register-view";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useMoreFabOffset } from "@/ui/lib/more-fab-offset";
// The skeleton's classes live in the shell's own stylesheets, which load
// with the lazy app-shell and page chunks. Self-importing them keeps the
// boot skeleton styled from its first paint instead of flashing unstyled.
import "@/ui/components/shell.css";
import "@/ui/components/work-tabs.css";
import "@/ui/components/process-overview.css";
import "@/ui/styles/analysis-skeleton.css";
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
  const phone = useFormFactor();
  const { view: savedView } = useRegisterView("board");
  // Phone has no List/Board switch: it loads the section chip row over the list.
  const view = phone ? "list" : savedView;
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const companyName = companies.find(
    (company) => company.id === companyId,
  )?.name;
  return (
    <PageLayout width="wide" role="status" aria-label="Loading overview…">
      <StaticPageHeader title="Home" />
      <MetricStrip
        className="register-summary home-summary"
        label="Company process summary"
        caption={companyName ?? COMPANY_DETAILS.name}
        reserveNotes
        metrics={[
          {
            label: "Active orders",
            singular: "Active order",
            value: undefined,
          },
          {
            label: "With job workers",
            singular: "Job Work Challan",
            value: undefined,
          },
          {
            label: "Challans",
            singular: "Challan",
            value: undefined,
          },
        ]}
      />
      <section
        className="register-section process-overview"
        data-view={view}
        aria-hidden
      >
        <div className="register-tools">
          {/* The loaded section heads with "Needs action" and holds the count
           * pill's slot while the overview loads, so the placeholder keeps
           * that exact heading. */}
          <div className="register-heading">
            <h2>Needs action</h2>
            <CountPillSkeleton />
          </div>
          {/* The controls are the real thing, disabled while the records
           * resolve. Phone draws no toolbar: its section chips replace the
           * switch. */}
          {!phone && (
            <div className="register-toolbar process-toolbar">
              <InputGroup className="register-search" role="search">
                <InputGroupAddon align="inline-start">
                  <Search aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search process overview"
                  placeholder="Search overview"
                  value=""
                  onChange={() => {}}
                  autoComplete="off"
                  spellCheck={false}
                  disabled
                />
              </InputGroup>
              <div className="register-view-control">
                <SlidingChoiceGroup
                  role="group"
                  aria-label="List or board"
                  className="register-view-choices segmented-choice"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={view === "list"}
                    data-choice-item=""
                    disabled
                  >
                    <SlidingChoiceIndicator active={view === "list"} />
                    List
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={view === "board"}
                    data-choice-item=""
                    disabled
                  >
                    <SlidingChoiceIndicator active={view === "board"} />
                    Board
                  </Button>
                </SlidingChoiceGroup>
              </div>
            </div>
          )}
        </div>
        {phone && (
          <div className="contents" inert>
            <RegisterSectionChips
              label="Overview sections"
              sections={[
                { id: "orders", label: "Active orders" },
                { id: "job_work", label: "With job workers" },
                { id: "challans", label: "Challans" },
              ]}
              value={REGISTER_ALL_SECTION}
              onChange={() => {}}
            />
          </div>
        )}
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="overview"
            view={view}
            boardColumns={4}
            label="Loading process records…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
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
        />
        {/* The retention note is constant policy copy, so it rides the
         * loading state as real text: the note wraps to the exact lines the
         * loaded one does on every viewport, and the card keeps its place
         * when data lands. */}
        <div className="register-note">
          <Info aria-hidden />
          <p>
            Deleted records are listed here for 30 days and can be restored
            during that time. Older records stay stored until deleted.
          </p>
        </div>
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
  "/analysis",
  "/color-recipes",
  "/recycle-bin",
  "/settings",
  "/masters",
] as const;

export type ShellRoute = (typeof SHELL_ROUTES)[number];

export const SHELL_SKELETONS: Record<ShellRoute, React.ReactNode> = {
  "/": <HomeSkeleton />,
  "/orders": <OrdersSkeleton />,
  "/job-work": <JobWorkSkeleton />,
  "/challans": <ChallansSkeleton />,
  "/analysis": <AnalysisSkeleton />,
  "/color-recipes": <ColorRecipesSkeleton />,
  "/recycle-bin": <RecycleBinSkeleton />,
  "/settings": <SettingsSkeleton />,
  "/masters": <MastersSkeleton />,
};

function OrdersSkeleton() {
  const phone = useFormFactor();
  const { view: savedView } = useRegisterView("list");
  // Phone has no List/Board switch: it loads the section chip row over the list.
  const view = phone ? "list" : savedView;
  return (
    <PageLayout role="status" aria-label="Loading orders…">
      <StaticPageHeader
        title="Orders"
        action={{ icon: Plus, label: "New order" }}
      />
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
          showViewControl
          view={view}
          title="Orders"
          srOnlyTitle
          searchLabel="Search orders"
          placeholder="Search orders"
        />
        {/* The loaded phone register's own status chips, disabled: the strip
         * sits above the card, where the loaded screen renders it, so the boot
         * frame reserves the row or the handoff drops the card by its height.
         * Wide keeps the List/Board switch instead and paints no strip. */}
        {phone && (
          <div className="section-chips register-section-chips">
            <span className="section-chip">All</span>
            <span className="section-chip">Open</span>
            <span className="section-chip">In progress</span>
            <span className="section-chip">Completed</span>
            <span className="section-chip">Cancelled</span>
          </div>
        )}
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="orders"
            view={view}
            label="Loading orders…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function JobWorkSkeleton() {
  const wide = useWideLayout();
  const actions = (
    <StaticPageActions
      more="More job work actions"
      action={{ icon: Plus, label: "New Job Work Challan" }}
    />
  );
  return (
    <PageLayout role="status" aria-label="Loading job work…">
      <StaticPageHeader
        title="Job work"
        more={wide ? undefined : "More job work actions"}
        action={
          wide ? undefined : { icon: Plus, label: "New Job Work Challan" }
        }
      />
      <MetricStrip
        className="register-summary"
        label="Send summary"
        metrics={[
          { label: "Total net", value: undefined, unit: "kg" },
          { label: "Pending", value: undefined, unit: "kg" },
          { label: "Saved sends", singular: "Saved send", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Sent to job workers"
          srOnlyTitle
          searchLabel="Search job work challans"
          placeholder="Search challan no, worker, lot or box"
          sortLabel="Sent: Date: newest first"
          actions={wide ? actions : undefined}
        />
        {/* The two section chips are the loaded page's own tabs, disabled: the
         * register below is the sent one, the tab the route opens on. */}
        <div className="section-chips register-section-chips" aria-hidden>
          <span className="section-chip">Sent</span>
          <span className="section-chip">Received</span>
        </div>
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="jobWorkSend"
            rows={3}
            label="Loading Job Work Challans…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ChallansSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading challans…">
      <StaticPageHeader
        title="Challans"
        more="More challan actions"
        action={{ icon: Plus, label: "New challan" }}
      />
      <MetricStrip
        className="register-summary"
        label="Challan summary"
        metrics={[
          { label: "Total net", value: undefined, unit: "kg" },
          {
            label: "Saved challans",
            singular: "Saved challan",
            value: undefined,
          },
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

function AnalysisAlertSkeleton() {
  return (
    <div className="analysis-alert analysis-alert-loading">
      <Skeleton shape="control" className="analysis-alert-icon" />
      <div className="analysis-alert-body">
        <div className="analysis-alert-head">
          <div className="analysis-alert-title">
            <Skeleton className="h-[1lh] w-24" />
            <Skeleton className="h-[1lh] w-16" />
          </div>
          <div className="analysis-alert-tail">
            <Skeleton className="h-[1lh] w-12" />
            <ChevronRight className="size-(--icon-size-sm)" aria-hidden />
          </div>
        </div>
        <div className="analysis-alert-message">
          <Skeleton className="h-[1lh] w-full" />
          <Skeleton className="h-[1lh] w-2/3" />
        </div>
      </div>
    </div>
  );
}

function AnalysisSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading analysis…">
      <StaticPageHeader title="Match & Analysis" />
      <MetricStrip
        className="register-summary"
        label="Analysis summary"
        reserveNotes
        metrics={[
          { label: "Pending at job workers", value: undefined, unit: "kg" },
          { label: "Unmatched alerts", value: undefined },
        ]}
      />
      <section
        className="analysis-alerts"
        aria-labelledby="analysis-alerts-title"
      >
        <div className="analysis-alerts-head">
          <h2 id="analysis-alerts-title">Unmatched and exception alerts</h2>
          <CountPillSkeleton />
        </div>
        <div className="analysis-alert-grid" aria-hidden>
          <AnalysisAlertSkeleton />
          <AnalysisAlertSkeleton />
          <AnalysisAlertSkeleton />
        </div>
      </section>
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Job worker balances"
          srOnlyTitle
          searchLabel="Search match and analysis"
          placeholder="Search worker, lot, order or shade"
          sortLabel="Pending: high to low"
        />
        {/* The loaded register's own tab chips, disabled: the worker balance
         * tab is the one the route opens on. They sit above the card, where
         * the loaded screen renders them. */}
        <div className="section-chips register-section-chips">
          <span className="section-chip">Job Worker Balance</span>
          <span className="section-chip">Order Flow Trace</span>
        </div>
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="challan"
            rows={4}
            label="Loading analysis rows…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ColorRecipesSkeleton() {
  const phone = useFormFactor();
  const viewControl = <ColorRecipeViewControl value="list" disabled />;
  return (
    <PageLayout role="status" aria-label="Loading color recipes…">
      <StaticPageHeader
        title="Color recipes"
        action={{ icon: Plus, label: "Add recipe" }}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showViewControl
          showFilters={false}
          title="Color recipes"
          srOnlyTitle
          searchLabel="Search color recipes"
          placeholder="Search denier, color or note"
          sortLabel="Denier: A to Z"
          viewControl={viewControl}
        />
        {phone && <div className="color-recipe-view-bar">{viewControl}</div>}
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
  const actions = (
    <StaticPageActions action={{ icon: Plus, label: `Add ${list.singular}` }} />
  );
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
      <StaticPageHeader
        title="Masters"
        action={
          wide ? undefined : { icon: Plus, label: `Add ${list.singular}` }
        }
      />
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
        />
        {!wide && masterNav}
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
