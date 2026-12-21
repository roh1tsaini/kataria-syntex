import { useSearchParams } from "react-router-dom";
import {
  ChevronRight,
  Contrast,
  Ellipsis,
  Info,
  KeyRound,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  SunMoon,
  type LucideIcon,
} from "lucide-react";

import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import {
  canWork,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";
import { useDevicePermissionsSupported } from "@/lib/device-permissions";
import { useMasters } from "@/store/masters";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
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
  RegisterRowsSkeleton,
  masterListRowLayout,
} from "@/ui/components/register-loading";
import { SettingsRowsSkeleton } from "@/ui/components/settings-rows-skeleton";
import {
  RegisterSectionChips,
  REGISTER_ALL_SECTION,
} from "@/ui/components/register-sections";
import { Button } from "@/ui/components/ui/button";
import { useRegisterView } from "@/ui/hooks/use-register-view";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
// The skeleton's classes live in the shell's own stylesheets, which load
// with the lazy app-shell and page chunks. Self-importing them keeps the
// boot skeleton styled from its first paint instead of flashing unstyled.
import "@/ui/components/shell.css";
import "@/ui/components/work-tabs.css";
import "@/ui/components/process-overview.css";
import "@/ui/styles/analysis-skeleton.css";
import "@/ui/styles/job-work.css";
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
  "security",
] as const;

type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

/**
 * The page header every route skeleton renders for real: the loaded page's
 * own `PageHeader` element (same element, same classes) with the route's
 * real title and a disabled copy of its real primary action, so the header
 * the boot paints is the header the page lands on.
 */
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
  const Icon = action?.icon;
  // The skeleton holds the action through the same component the page uses: on
  // a phone that means the floating capsule is in its final place, label and
  // size from the first paint, waiting in the shell's host for the rows. A bare
  // header capsule left the host empty until the page mounted, so the action
  // jumped in after the register had already painted.
  const capsule = action && Icon && (
    <PagePrimaryAction
      type="button"
      disabled
      icon={<Icon aria-hidden />}
      label={action.label}
    />
  );
  const headerAction = more ? (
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
  ) : (
    capsule
  );
  return <PageHeader title={title} action={headerAction} />;
}

/**
 * The signed-in user's permission for a route's primary action, so each route
 * skeleton draws the action count the loaded page will. While auth is still
 * resolving the optimistic answer matches the usual owner boot.
 */
function useActionAllowed(permission: WorkPermission): boolean {
  const user = useAuth((state) => state.user);
  return user ? canWork(user, permission) : true;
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
  security: {
    label: "Security",
    icon: KeyRound,
  },
};

/** The quiet category headings the phone index groups its section rows under,
 *  mirroring the loaded page's SECTION_CATEGORIES. */
const SETTINGS_CATEGORIES: {
  label: string;
  sections: SettingsSectionId[];
}[] = [
  { label: "General", sections: ["appearance", "contrast"] },
  { label: "App & Device", sections: ["controls", "updates", "permissions"] },
  { label: "Access & Safety", sections: ["devices", "security"] },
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

/**
 * Home's overview access for the signed-in user's work role: which board
 * columns the loaded screen draws. While auth is still resolving the full set
 * stays optimistic, matching the usual owner boot.
 */
function useOverviewAccess() {
  const user = useAuth((state) => state.user);
  if (!user) {
    return {
      ordersAllowed: true,
      jobWorkAllowed: true,
      packingAllowed: true,
      challansAllowed: true,
    };
  }
  return {
    ordersAllowed:
      canWork(user, "orders.view") || canWork(user, "orders.manage"),
    jobWorkAllowed:
      canWork(user, "job_work.manage") || canWork(user, "stock.view"),
    packingAllowed:
      canWork(user, "stock.view") || canWork(user, "packing.manage"),
    challansAllowed:
      canWork(user, "stock.view") || canWork(user, "challans.manage"),
  };
}

function HomeSkeleton() {
  const phone = useFormFactor();
  const { view: savedView } = useRegisterView("board");
  // Phone has no List/Board switch: it loads the section chip row over the list.
  const view = phone ? "list" : savedView;
  const access = useOverviewAccess();
  const boardColumns = Object.values(access).filter(Boolean).length;
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const companyName = companies.find(
    (company) => company.id === companyId,
  )?.name;
  return (
    <PageLayout width="wide" role="status" aria-label="Loading overview…">
      <StaticPageHeader title="Overview" />
      {boardColumns > 0 && (
        <MetricStrip
          className="register-summary home-summary"
          label="Company process summary"
          caption={companyName ?? COMPANY_DETAILS.name}
          reserveNotes
          metrics={[
            ...(access.ordersAllowed
              ? [
                  {
                    label: "Active orders",
                    singular: "Active order",
                    value: undefined,
                  },
                ]
              : []),
            ...(access.jobWorkAllowed
              ? [
                  {
                    label: "With job workers",
                    singular: "Job work send",
                    value: undefined,
                  },
                ]
              : []),
            ...(access.packingAllowed
              ? [
                  {
                    label: "Available packed stock",
                    singular: "Available packed box",
                    value: undefined,
                  },
                ]
              : []),
            ...(access.challansAllowed
              ? [
                  {
                    label: "Challans",
                    singular: "Challan",
                    value: undefined,
                  },
                ]
              : []),
          ]}
        />
      )}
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
          {/* A work role that reads none of the four sources gets no search
           * or note on the loaded screen; here the controls are the real
           * thing, disabled while the records resolve. Phone draws neither:
           * its section chips replace the switch. */}
          {boardColumns > 0 && !phone && (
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
        {boardColumns > 0 && (
          <div className="register-note" role="note">
            <Info aria-hidden />
            <div className="process-note-line">
              <span>Only records that still need action appear </span>
              <span className="process-why-unit">
                {[
                  "here.\u00A0",
                  <button
                    key="why"
                    type="button"
                    className="process-why-trigger"
                    data-variant="link"
                    disabled
                  >
                    Why?
                  </button>,
                ]}
              </span>
            </div>
          </div>
        )}
        {boardColumns > 0 && phone && (
          <div className="contents" inert>
            <RegisterSectionChips
              label="Overview sections"
              sections={[
                ...(access.ordersAllowed
                  ? [{ id: "orders", label: "Active orders" }]
                  : []),
                ...(access.jobWorkAllowed
                  ? [{ id: "job_work", label: "With job workers" }]
                  : []),
                ...(access.packingAllowed
                  ? [{ id: "packing", label: "Available packed stock" }]
                  : []),
                ...(access.challansAllowed
                  ? [{ id: "challans", label: "Challans" }]
                  : []),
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
            boardColumns={boardColumns}
            label="Loading process records…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

/**
 * One Settings section's list while its pane loads, mirroring the loaded
 * pane's own placeholder: Security, Permissions and Devices still load a
 * chunk with two-line rows, while the panes that paint at once keep the
 * modest list that holds the page's height.
 */
function SettingsSectionRowsSkeleton({
  section,
}: {
  section: SettingsSectionId;
}) {
  return (
    <div aria-hidden>
      {section === "security" ? (
        <SettingsRowsSkeleton rows={5} twoLine label="Loading security…" />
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
              {sections.map((id) => {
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
            Deleted records stay here for 30 days. A packing entry or challan
            used by another saved record stays until that record is removed.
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
  "/packing",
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
  "/packing": <PackingSkeleton />,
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
  const canManage = useActionAllowed("orders.manage");
  return (
    <PageLayout role="status" aria-label="Loading orders…">
      <StaticPageHeader
        title="Orders"
        action={canManage ? { icon: Plus, label: "New order" } : undefined}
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

function PackingSkeleton() {
  const canSave = useActionAllowed("packing.manage");
  return (
    <PageLayout role="status" aria-label="Loading packing…">
      <StaticPageHeader
        title="Packing"
        action={canSave ? { icon: Plus, label: "New packing" } : undefined}
      />
      <MetricStrip
        className="register-summary"
        label="Packing summary"
        reserveNotes
        metrics={[
          { label: "Total net", value: undefined, unit: "kg" },
          { label: "Saved batches", singular: "Saved batch", value: undefined },
          { label: "Total boxes", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Packing entries"
          searchLabel="Search packing entries"
          placeholder="Search lot, shade or box"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="packing"
            rows={3}
            label="Loading packing rows…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function JobWorkSkeleton() {
  const canSave = useActionAllowed("job_work.manage");
  return (
    <PageLayout role="status" aria-label="Loading job work…">
      <StaticPageHeader
        title="Job work"
        action={
          canSave ? { icon: Plus, label: "Send to job worker" } : undefined
        }
      />
      {/* The two section chips are the loaded page's own tabs, disabled: the
       * register below is the sent one, the tab the route opens on. */}
      <div className="section-chips" aria-hidden>
        <span className="section-chip">Sent</span>
        <span className="section-chip">Received</span>
      </div>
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
          searchLabel="Search job work sends"
          placeholder="Search send no, worker, lot or box"
          sortLabel="Sent: Date: newest first"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="challan"
            rows={3}
            label="Loading job work sends…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ChallansSkeleton() {
  const canSave = useActionAllowed("challans.manage");
  return (
    <PageLayout role="status" aria-label="Loading challans…">
      {/* The More menu stays for every role; the New challan capsule is the
       * saver's alone. */}
      <StaticPageHeader
        title="Challans"
        more="More challan actions"
        action={canSave ? { icon: Plus, label: "New challan" } : undefined}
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
          <Skeleton className="h-[1lh] w-24" />
          <Skeleton className="h-[1lh] w-16" />
        </div>
        <div className="analysis-alert-message">
          <Skeleton className="h-[1lh] w-full" />
          <Skeleton className="h-[1lh] w-2/3" />
        </div>
      </div>
      <div className="analysis-alert-tail">
        <Skeleton className="h-[1lh] w-12" />
        <ChevronRight className="size-(--icon-size-sm)" aria-hidden />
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
          { label: "Overdue sends", value: undefined },
          { label: "Packed stock", value: undefined, unit: "kg" },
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
        </div>
      </section>
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Job worker balances"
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
          <span className="section-chip">Packing & Godown Match</span>
        </div>
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="packing"
            rows={4}
            label="Loading analysis rows…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ColorRecipesSkeleton() {
  const canSave = useActionAllowed("masters.manage");
  return (
    <PageLayout role="status" aria-label="Loading color recipes…">
      <StaticPageHeader
        title="Color recipes"
        action={canSave ? { icon: Plus, label: "Add recipe" } : undefined}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          title="Color recipes"
          searchLabel="Search color recipes"
          placeholder="Search denier, color or note"
          sortLabel="Name: A to Z"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="colorRecipes"
            rows={3}
            cardMenu="title"
            label="Loading color recipes…"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function MastersSkeleton() {
  const canManage = useActionAllowed("masters.manage");
  const [params] = useSearchParams();
  // The list the address points at owns the toolbar's scope line; an absent
  // or unknown list opens Companies, exactly as the loaded page resolves it,
  // so a deep link's description wraps to the loaded list's own lines.
  const list =
    MASTER_LISTS.find((item) => item.kind === params.get("list")) ??
    MASTER_LISTS[0];
  // The route skeleton wears the row shape the addressed list paints, so the
  // handoff to the loaded page never changes the columns or the card layout.
  const rowLayout = masterListRowLayout(list.kind);
  return (
    <PageLayout role="status" aria-label="Loading Masters…">
      <StaticPageHeader
        title="Masters"
        action={
          canManage ? { icon: Plus, label: `Add ${list.singular}` } : undefined
        }
      />
      <nav aria-hidden aria-label="Master lists">
        <div className="section-chips master-list-nav">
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
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          description={list.description}
          title={list.label}
          searchLabel={MASTER_SEARCH[list.kind]}
          placeholder={MASTER_SEARCH[list.kind]}
          sortLabel="Name: A to Z"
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
