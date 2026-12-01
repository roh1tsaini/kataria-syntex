import { useLocation, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Building2,
  Calendar,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Info,
  KeyRound,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Scale,
  ScanLine,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  SunMoon,
  X,
  type LucideIcon,
} from "lucide-react";

import { useAuth } from "@kataria-syntex/app-core";
import { currentYearMonth, MASTER_LISTS } from "@kataria-syntex/shared";
import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";
import {
  canWork,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";
import { useMasters } from "@/store/masters";
import { workTabPath } from "@/lib/work-route";
import { desktopWindow, supportsWorkTabs } from "@/lib/platform";
import { useDevicePermissions } from "@/lib/device-permissions";
import { dragStyle } from "@/ui/components/title-bar";
import { Skeleton } from "@/ui/components/motion";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { MetricStrip } from "@/ui/components/metric-strip";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  CountPillSkeleton,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardHeader,
  PendingRegisterToolbar,
} from "@/ui/components/register-chrome";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import {
  SECTIONS,
  SETTINGS_LINKS,
  canOpenNavItem,
} from "@/ui/components/nav-config";
import { SettingsRowsSkeleton } from "@/ui/components/settings-rows-skeleton";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Button } from "@/ui/components/ui/button";
import { useRegisterView } from "@/ui/hooks/use-register-view";
import { useSkeletonPresence } from "@/ui/hooks/use-loading-delay";
import { useFormFactor, useSidebarOpen } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
// The skeleton's classes live in the shell's own stylesheets, which load
// with the lazy app-shell and page chunks. Self-importing them keeps the
// boot skeleton styled from its first paint instead of flashing unstyled.
import "@/ui/components/shell.css";
import "@/ui/components/work-tabs.css";
import "@/ui/components/process-overview.css";
import "@/ui/styles/job-work.css";
export {
  AuthSkeleton,
  DownloadSkeleton,
  ScanApproveSkeleton,
} from "@/ui/components/public-skeletons";

/**
 * Route-level loading skeletons. One skeleton per screen, mirroring that
 * screen's real layout: the shell renders these inside its
 * existing page gutter while a route chunk loads, so chrome never flashes.
 * Each skeleton copies the loaded screen's first frame — its real wrappers,
 * headings and control shapes — so the handoff never shifts geometry.
 */

/** The sidebar's sections with Settings stripped, exactly as the shell's
 *  navigation builds them: Settings opens from the footer, not a section. */
const NAV_SECTIONS = SECTIONS.map((section) => ({
  ...section,
  items: section.items.filter((item) => item.to !== "/settings"),
}));

/** Every address that can hold a work tab, the same list `app-shell`'s tab
 *  route check reads: the sections' items plus the Settings footer links,
 *  with Settings itself excluded. */
const TAB_ROUTE_ITEMS = [
  ...SECTIONS.flatMap((section) => section.items),
  ...SETTINGS_LINKS,
];

/** The Settings section ids the URL may deep-link to, in the loaded page's
 *  own section order. Permissions exists only where the device exposes
 *  permission bridges. */
const SETTINGS_SECTION_IDS = [
  "appearance",
  "updates",
  "permissions",
  "security",
] as const;

type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

/**
 * The page header every route skeleton renders for real: the loaded page's
 * own `PageHeader` element — same element, same classes — with the route's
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
  const capsule = action && Icon && (
    <Button
      type="button"
      variant="default"
      shape="capsule"
      className="page-primary-action"
      disabled
    >
      <Icon aria-hidden />
      <span>{action.label}</span>
    </Button>
  );
  // The capsule lives inside a `hidden md:flex` wrapper rather than wearing
  // `max-md:hidden` itself: the phone `.page-primary-action` rule is unlayered
  // CSS, so it out-ranks any utility and the capsule would paint as a second
  // floating pill. Only an ancestor's `display: none` hides it on phone, where
  // the loaded page floats its action from the shell's FAB host and keeps
  // nothing in the header.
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
      {capsule && <div className="hidden md:flex">{capsule}</div>}
    </div>
  ) : capsule ? (
    <div className="hidden md:flex">{capsule}</div>
  ) : undefined;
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

/** The Job work registers' own tabs, as `job-work-tabs.tsx` renders them. */
const JOB_WORK_TABS = [
  { label: "Sent", path: "/job-work" },
  { label: "Received", path: "/job-work/received" },
  { label: "Color program", path: "/job-work/color-program" },
  { label: "Reconciliation", path: "/job-work/reconciliation" },
] as const;

/**
 * The Settings sections' copy, mirroring the loaded page's SECTION_META
 * (which stays in the settings chunk; the boot frame only needs the labels,
 * descriptions and icons).
 */
const SETTINGS_SECTION_META: Record<
  SettingsSectionId,
  { label: string; description: string; icon: LucideIcon }
> = {
  appearance: {
    label: "Appearance",
    description: "Color mode, themes, text size and contrast",
    icon: SunMoon,
  },
  updates: {
    label: "Updates",
    description: "Installed version and available updates",
    icon: RefreshCw,
  },
  permissions: {
    label: "Permissions",
    description: "Camera and app update access on this phone",
    icon: ShieldCheck,
  },
  security: {
    label: "Security",
    description: "Staff access, sign-in approval and account security",
    icon: KeyRound,
  },
};

/** Masters' per-list search copy, mirroring the loaded page's own map. */
const MASTER_SEARCH: Record<MasterKind, string> = {
  company: "Search companies",
  party: "Search parties",
  color: "Search colors",
  quality: "Search denier or quality",
  tare_item: "Search tare items",
};

/**
 * The reconciliation month field's text for its default value: the current
 * month, written the way `MonthField`'s `formatMonth` writes it. Duplicated
 * here rather than imported so the boot chunk keeps the month picker's
 * popover modules out.
 */
function formatCurrentMonth(): string {
  const match = /^(\d{4})-(\d{2})$/.exec(currentYearMonth());
  if (!match) return "";
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
}

type MasterKind = (typeof MASTER_LISTS)[number]["kind"];

/**
 * The Job work tab row, shared by every Job work register skeleton. The
 * loaded row's own `.section-chips` nav with its own four real tab chips —
 * the active one marked by the route — so the chips wrap (wide) or scroll
 * (phone) with their real copy from the first frame.
 */
function JobWorkTabsSkeleton({ active }: { active: string }) {
  return (
    <nav className="section-chips" aria-label="Job work registers" aria-hidden>
      {JOB_WORK_TABS.map(({ label }) => (
        <span
          key={label}
          className="section-chip"
          aria-current={label === active ? "page" : undefined}
        >
          {label}
        </span>
      ))}
    </nav>
  );
}

/**
 * Home's overview access for the signed-in user's work role: which board
 * columns the loaded screen draws, and whether its raw-material summary shows.
 * While auth is still resolving the full set stays optimistic, matching the
 * usual owner boot.
 */
function useOverviewAccess(): { boardColumns: number; rawAllowed: boolean } {
  const user = useAuth((state) => state.user);
  if (!user) return { boardColumns: 4, rawAllowed: true };
  const ordersAllowed =
    canWork(user, "orders.view") || canWork(user, "orders.manage");
  const rawAllowed =
    canWork(user, "stock.view") || canWork(user, "receipts.manage");
  const jobAllowed =
    canWork(user, "stock.view") ||
    canWork(user, "job_work.manage") ||
    canWork(user, "job_work.settle");
  return {
    boardColumns: [ordersAllowed, rawAllowed, jobAllowed, jobAllowed].filter(
      Boolean,
    ).length,
    rawAllowed,
  };
}

function HomeSkeleton() {
  const { view } = useRegisterView("board");
  const { boardColumns, rawAllowed } = useOverviewAccess();
  const canCreate = useActionAllowed("receipts.manage");
  return (
    <PageLayout width="wide" role="status" aria-label="Loading overview">
      <StaticPageHeader
        title="Overview"
        action={canCreate ? { icon: Plus, label: "New receipt" } : undefined}
      />
      {rawAllowed && <CompanySummarySkeleton />}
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
           * thing, disabled while the records resolve. */}
          {boardColumns > 0 && (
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
                  aria-label="View"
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
              <span>Only records that still need action appear here.</span>
              <button
                type="button"
                className="process-why-trigger"
                data-variant="link"
                disabled
              >
                Why?
              </button>
            </div>
          </div>
        )}
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="overview"
            view={view}
            boardColumns={boardColumns}
            label="Loading process records"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function CompanySummarySkeleton() {
  return (
    <MetricStrip
      className="register-summary"
      label="Company raw material summary"
      caption="Raw material receipts"
      metrics={[
        { label: "Total received", value: undefined, unit: "kg" },
        { label: "Receipts", singular: "Receipt", value: undefined },
        { label: "Senders", singular: "Sender", value: undefined },
      ]}
    />
  );
}

/**
 * One phone device row. Wide layouts load the real devices table skeleton
 * (`RegisterRowsSkeleton kind="devices"`), so this mirrors the phone list's
 * identity block: the platform tile, name, platform and last-active lines.
 * The loaded phone row carries no revoke button, so the grid's action cell
 * stays empty.
 */
export function DeviceRowSkeleton() {
  return (
    <div className="device-session-skeleton" aria-hidden>
      <div className="device-identity">
        <Skeleton shape="circle" className="size-8 shrink-0" />
        <div className="device-identity-copy space-y-2">
          <Skeleton className="h-6 w-36 max-w-full" />
          <Skeleton className="h-4 w-28 max-w-full" />
          <Skeleton className="h-4 w-32 max-w-full" />
        </div>
      </div>
      <span />
    </div>
  );
}

function DevicesSkeleton() {
  const phone = useFormFactor();
  const user = useAuth((state) => state.user);
  // Only the owner can sign a device in, so only the owner's skeleton shows
  // the header action; the resolving boot keeps the optimistic owner shape.
  const isOwner = user ? user.role === "super_admin" : true;
  return (
    <PageLayout role="status" aria-label="Loading devices">
      <StaticPageHeader
        title="Devices"
        action={
          isOwner ? { icon: ScanLine, label: "Sign in device" } : undefined
        }
      />
      <section className="register-section" aria-hidden>
        {/* The loaded panel's own RegisterBar: real heading copy, and the
         * count pill's slot while the session list hydrates. */}
        <RegisterBar
          title={
            <>
              <h2 tabIndex={-1} data-devices-heading>
                Signed-in sessions
              </h2>
              <CountPillSkeleton />
            </>
          }
        />
        <RegisterCard className="devices-register">
          {phone ? (
            <div>
              {Array.from({ length: 3 }).map((_, i) => (
                <DeviceRowSkeleton key={i} />
              ))}
            </div>
          ) : (
            <RegisterRowsSkeleton
              kind="devices"
              rows={3}
              label="Loading devices"
            />
          )}
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

/**
 * One Settings section's list while its pane loads, mirroring the loaded
 * pane's own placeholder: Security and Permissions still load a chunk with
 * two-line rows, while the panes that paint at once keep the modest list
 * that holds the page's height.
 */
function SettingsSectionRowsSkeleton({
  section,
}: {
  section: SettingsSectionId;
}) {
  return (
    <div aria-hidden>
      {section === "security" ? (
        <SettingsRowsSkeleton rows={5} twoLine label="Loading security" />
      ) : section === "permissions" ? (
        <SettingsRowsSkeleton rows={4} twoLine label="Loading permissions" />
      ) : (
        <SettingsRowsSkeleton rows={3} label="Loading settings" />
      )}
    </div>
  );
}

/**
 * Wide Settings opens the centered SettingsWindow dialog, not a page: the
 * scrim, the window's header (title plus Close circle), the section rail
 * and the selected section's pane, all wearing the loaded dialog's own
 * classes so the dialog that replaces this placeholder lands in the same
 * box at the same place.
 */
function SettingsWindowSkeleton({
  sections,
  selected,
  showRecycleBin,
}: {
  sections: SettingsSectionId[];
  selected: SettingsSectionId;
  showRecycleBin: boolean;
}) {
  return (
    <>
      <div
        className="fixed inset-0 isolate z-50 bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        className="ui-dialog settings-dialog fixed z-50 rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <h2
            data-slot="dialog-title"
            className="font-heading text-(length:--text-title) leading-snug font-semibold tracking-(--tracking-heading)"
          >
            Settings
          </h2>
          <CloseButton label="Close settings" disabled />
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
              <hr className="settings-nav-divider" />
              {/* The rows that leave Settings for their own pages. */}
              {SETTINGS_LINKS.filter(
                (item) => showRecycleBin || item.to !== "/recycle-bin",
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.to} className="settings-nav-item">
                    <Icon aria-hidden />
                    <span>{item.label}</span>
                    <ChevronRight
                      className="settings-nav-leave size-(--icon-size-sm) text-muted-foreground"
                      aria-hidden
                    />
                  </div>
                );
              })}
            </div>
          </nav>
          <section
            className="settings-dialog-pane"
            aria-labelledby="settings-section-title"
          >
            <div className="settings-dialog-pane-heading">
              <h1 id="settings-section-title">
                {SETTINGS_SECTION_META[selected].label}
              </h1>
            </div>
            <SettingsSectionRowsSkeleton section={selected} />
          </section>
        </div>
      </div>
    </>
  );
}

/**
 * A phone Settings section page (`?section=`): the heading with its Back
 * topline — hidden on phone exactly as the loaded page hides it — above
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
      aria-label="Loading Settings section"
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
  const permissions = useDevicePermissions();
  const user = useAuth((state) => state.user);
  const [params] = useSearchParams();
  // Settings opens the same sections the shell reports: the Android permission
  // section exists only where the device exposes permission bridges.
  const sections = SETTINGS_SECTION_IDS.filter(
    (id) => id !== "permissions" || permissions.supported,
  );
  // The index also lists the pages that leave Settings; the recycle bin stays
  // listed only for roles that may restore history.
  const showRecycleBin = user ? canWork(user, "history.restore") : true;
  // A deep link names one section; an unknown id resolves exactly as the
  // loaded page does — wide keeps Appearance selected, phone shows the index.
  const active = sections.find((id) => id === params.get("section")) ?? null;
  if (!phone) {
    return (
      <div role="status" aria-label="Loading Settings">
        <SettingsWindowSkeleton
          sections={sections}
          selected={active ?? "appearance"}
          showRecycleBin={showRecycleBin}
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
      aria-label="Loading Settings"
    >
      <div className="settings-page-heading" aria-hidden>
        <PageHeader title="Settings" />
      </div>
      <nav className="settings-page-navigation" aria-label="Settings sections">
        <div className="settings-nav-list">
          {sections.map((id) => {
            const {
              icon: Icon,
              label,
              description,
            } = SETTINGS_SECTION_META[id];
            return (
              <div key={id} className="settings-nav-item">
                <Icon aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block">{label}</span>
                  <span
                    data-setting-description
                    className="block text-muted-foreground"
                  >
                    {description}
                  </span>
                </span>
                <ChevronRight
                  className="size-(--icon-size-sm) shrink-0 text-muted-foreground"
                  aria-hidden
                />
              </div>
            );
          })}
        </div>
        <div className="settings-nav-list">
          {SETTINGS_LINKS.filter(
            (item) => showRecycleBin || item.to !== "/recycle-bin",
          ).map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.to} className="settings-nav-item">
                <Icon aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block">{item.label}</span>
                  <span
                    data-setting-description
                    className="block text-muted-foreground"
                  >
                    {item.description}
                  </span>
                </span>
                <ChevronRight
                  className="size-(--icon-size-sm) shrink-0 text-muted-foreground"
                  aria-hidden
                />
              </div>
            );
          })}
        </div>
      </nav>
    </PageLayout>
  );
}

function RawMaterialSkeleton() {
  const { view } = useRegisterView();
  const canManage = useActionAllowed("receipts.manage");
  return (
    <PageLayout role="status" aria-label="Loading raw material">
      {/* The More menu stays for every role; the New receipt capsule is the
       * manager's alone. */}
      <StaticPageHeader
        title="Raw material"
        more="More raw material actions"
        action={canManage ? { icon: Plus, label: "New receipt" } : undefined}
      />
      <MetricStrip
        className="register-summary"
        metrics={[
          { label: "Total received", value: undefined, unit: "kg" },
          { label: "Receipts", singular: "Receipt", value: undefined },
          { label: "Senders", singular: "Sender", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showViewControl
          view={view}
          title="Receipts"
          searchLabel="Search raw material entries"
          placeholder="Search receipts"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="raw"
            view={view}
            rows={5}
            label="Loading entries"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function RecycleBinSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading recycle bin">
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
            Deleted records stay here for 30 days. Receipts used in a stock
            check or job-work send stay until that stock check or send is
            removed.
          </p>
        </div>
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="recycle"
            rows={3}
            label="Loading deleted records"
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
export function ShellBootSkeleton() {
  const phone = useFormFactor();
  const sidebarOpen = useSidebarOpen();
  const { pathname } = useLocation();
  const user = useAuth((state) => state.user);
  // The sidebar renders the real navigation rows the role can open, with
  // Settings stripped exactly as the shell's navigation strips it. While
  // auth is still resolving the optimistic owner view holds, so the boot
  // frame matches the usual owner boot.
  const navSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) =>
      user ? canOpenNavItem(user, item) : true,
    ),
  }));
  // Mirrors the shell's own top bar: Settings' wide overlay is tabbed, and
  // every other tabbed route needs one the role can open, so restricted
  // roles never boot under a phantom tab strip. The resolving boot stays
  // optimistic, like the owner.
  const tabRoute = TAB_ROUTE_ITEMS.find(
    (item) => item.to === workTabPath(pathname) && item.to !== "/settings",
  );
  const tabbed =
    !phone &&
    supportsWorkTabs() &&
    (pathname === "/settings" ||
      Boolean(tabRoute && (user ? canOpenNavItem(user, tabRoute) : true)));
  // The wide top bar appears exactly when the shell renders one: work-tab
  // layouts, the desktop window's drag strip, or a closed sidebar needing
  // its open control. Wide Android keeps its sidebar and has no work tabs,
  // so its column starts at the page surface like the shell's does.
  const topbar = tabbed || desktopWindow() !== null || !sidebarOpen;
  // The tab the strip shows while the page boots: the route's own item, or
  // the Settings entry itself while the settings window boots.
  const bootTab =
    tabRoute ??
    (pathname === "/settings"
      ? { to: "/settings", label: "Settings", icon: SettingsIcon }
      : undefined);
  useSkeletonPresence(true);

  return (
    <div
      role="status"
      aria-label="Loading app"
      data-sidebar={sidebarOpen ? "open" : "closed"}
      className="app-shell-root"
    >
      <div className="shell-body">
        <aside className="shell-sidebar" aria-hidden>
          {/* Phone never mounts the wide sidebar's panel, exactly as the
           * shell does: the drawer owns phone navigation, so the boot
           * phone DOM holds no desktop bars. */}
          {!phone && (
            <div className="shell-sidebar-panel">
              <div className="shell-brand-row" style={dragStyle}>
                <div className="shell-company-control">
                  <Button
                    type="button"
                    variant="ghost"
                    shape="control"
                    title={`Company: ${COMPANY_DETAILS.name}`}
                    aria-label={`Company: ${COMPANY_DETAILS.name}`}
                    className="company-switcher company-switcher-sidebar"
                    disabled
                  >
                    <span className="company-switcher-mark" aria-hidden>
                      <Building2 />
                    </span>
                    <span className="company-switcher-text">
                      <span className="company-switcher-label">
                        {COMPANY_DETAILS.name}
                      </span>
                    </span>
                    <ChevronDown
                      className="company-switcher-chevron"
                      aria-hidden
                    />
                  </Button>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  shape="circle"
                  className="shell-sidebar-toggle"
                  aria-label="Close sidebar"
                  title="Close sidebar (Ctrl or Cmd + B)"
                  disabled
                >
                  <PanelLeftClose aria-hidden />
                </Button>
              </div>
              <div className="shell-search-trigger-wrap">
                <button
                  type="button"
                  className="shell-search-trigger"
                  aria-label="Search"
                  title="Search (Ctrl or Cmd + K)"
                  disabled
                >
                  <Search aria-hidden />
                  <span>Search</span>
                  <kbd>Ctrl K</kbd>
                </button>
              </div>
              <nav aria-label="Main navigation" className="shell-navigation">
                {navSections.map((section) => (
                  <div key={section.title} className="shell-nav-section">
                    <p className="shell-section-label">{section.title}</p>
                    <div className="shell-nav-list">
                      {section.items.map((item) => {
                        const active = item.end
                          ? pathname === item.to
                          : pathname === item.to ||
                            pathname.startsWith(`${item.to}/`);
                        return (
                          <span
                            key={item.to}
                            className={cn(
                              "shell-nav-link",
                              active && "shell-nav-link-active",
                            )}
                            aria-current={active ? "page" : undefined}
                          >
                            <item.icon aria-hidden />
                            <span>{item.label}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
              <div className="shell-sidebar-footer">
                <span className="shell-nav-link">
                  <Calculator aria-hidden />
                  <span>Calculator</span>
                </span>
                <span className="shell-nav-link">
                  <SettingsIcon aria-hidden />
                  <span>Settings</span>
                </span>
              </div>
            </div>
          )}
        </aside>
        <div className="app-shell-col">
          {phone ? (
            <header className="mobile-shell-header" aria-hidden>
              <div className="mobile-header-controls">
                <Button
                  variant="outline"
                  size="icon"
                  shape="circle"
                  className="mobile-shell-circle"
                  aria-label="Open navigation"
                  disabled
                >
                  <Menu aria-hidden />
                </Button>
                <span />
                <Button
                  variant="outline"
                  size="icon"
                  shape="circle"
                  className="mobile-shell-circle"
                  aria-label="Search"
                  disabled
                >
                  <Search aria-hidden />
                </Button>
              </div>
            </header>
          ) : topbar ? (
            <header
              className={
                tabbed ? "shell-topbar shell-topbar-tabbed" : "shell-topbar"
              }
              aria-hidden
              // The shell hides the global drag strip; its bars stay draggable.
              style={dragStyle}
            >
              {!sidebarOpen && (
                <Button
                  variant="ghost"
                  size="icon"
                  shape="circle"
                  className="shell-sidebar-toggle"
                  aria-label="Open sidebar"
                  title="Open sidebar (Ctrl or Cmd + B)"
                  disabled
                >
                  <PanelLeftOpen aria-hidden />
                </Button>
              )}
              {tabbed && bootTab && (
                <div className="work-tabs">
                  <div className="work-tab-list">
                    <div className="work-tab-slot">
                      <div className="work-tab" data-active="true">
                        <div className="work-tab-select">
                          <bootTab.icon aria-hidden="true" />
                          <span>{bootTab.label}</span>
                        </div>
                        <span className="work-tab-close" aria-hidden="true">
                          <X aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="work-tab-add"
                    aria-label="New work tab"
                    title="New work tab"
                    disabled
                  >
                    <Plus aria-hidden="true" />
                  </button>
                </div>
              )}
            </header>
          ) : null}
          <div className="shell-scroll">
            {/* The loaded tabbed shell zeroes `.shell-main`'s own padding
             * and moves it onto the tab page (16px top, gutter inline), so
             * the boot frame wears the same pair and the wide page holds
             * its boxes through the handoff. */}
            <main className={cn("shell-main", tabbed && "shell-main-tabbed")}>
              <div
                className={cn("shell-page-stage", tabbed && "shell-tab-page")}
                aria-hidden
              >
                {routeSkeleton(pathname) ?? <HomeSkeleton />}
              </div>
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The shell's screens — the one route set App.tsx's router and the skeleton
 * map below are typed against. A new route fails typecheck until
 * `SHELL_SKELETONS` has its skeleton, so no shell screen can ship without one.
 * Both the route set and the skeleton map stay exported for the route/skeleton
 * contract test: every shell route needs one unique, matching skeleton.
 */
export const SHELL_ROUTES = [
  "/",
  "/devices",
  "/orders",
  "/raw-material",
  "/job-work",
  "/job-work/received",
  "/job-work/color-program",
  "/job-work/reconciliation",
  "/packing",
  "/challans",
  "/color-recipes",
  "/pvc-tubes",
  "/recycle-bin",
  "/settings",
  "/masters",
] as const;

export type ShellRoute = (typeof SHELL_ROUTES)[number];

export const SHELL_SKELETONS: Record<ShellRoute, React.ReactNode> = {
  "/": <HomeSkeleton />,
  "/devices": <DevicesSkeleton />,
  "/orders": <OrdersSkeleton />,
  "/raw-material": <RawMaterialSkeleton />,
  "/job-work": <JobWorkSkeleton />,
  "/job-work/received": <WorkerArrivalsSkeleton />,
  "/job-work/color-program": <ColourProgramSkeleton />,
  "/job-work/reconciliation": <ReconciliationSkeleton />,
  "/packing": <PackingSkeleton />,
  "/challans": <ChallansSkeleton />,
  "/color-recipes": <ColorRecipesSkeleton />,
  "/pvc-tubes": <PvcTubesSkeleton />,
  "/recycle-bin": <RecycleBinSkeleton />,
  "/settings": <SettingsSkeleton />,
  "/masters": <MastersSkeleton />,
};

function OrdersSkeleton() {
  const { view } = useRegisterView("list");
  const canManage = useActionAllowed("orders.manage");
  return (
    <PageLayout role="status" aria-label="Loading orders">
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
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="orders"
            view={view}
            label="Loading orders"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function JobWorkSkeleton() {
  const { view } = useRegisterView();
  const canManage = useActionAllowed("job_work.manage");
  return (
    <PageLayout role="status" aria-label="Loading job work">
      <StaticPageHeader
        title="Job work"
        action={
          canManage ? { icon: ArrowUpFromLine, label: "Send yarn" } : undefined
        }
      />
      <JobWorkTabsSkeleton active="Sent" />
      <MetricStrip
        className="register-summary"
        label="Job-work summary"
        metrics={[
          {
            label: "Recorded pending",
            value: undefined,
            unit: "kg",
            detail: "From returns and settlements",
            explain: true,
          },
          { label: "Open sends", singular: "Open send", value: undefined },
          {
            label: "Workers with yarn",
            singular: "Worker with yarn",
            value: undefined,
          },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showViewControl
          view={view}
          title="Sent yarn"
          searchLabel="Search job work"
          placeholder="Search sent yarn"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="sends"
            view={view}
            rows={3}
            label="Loading sent yarn"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

/** Receive from job worker: tab row, received summary, standard register. */
function WorkerArrivalsSkeleton() {
  const { view } = useRegisterView();
  const canManage = useActionAllowed("job_work.manage");
  return (
    <PageLayout role="status" aria-label="Loading received yarn">
      <StaticPageHeader
        title="Job work"
        action={
          canManage
            ? { icon: ArrowDownToLine, label: "Receive yarn" }
            : undefined
        }
      />
      <JobWorkTabsSkeleton active="Received" />
      <MetricStrip
        className="register-summary"
        label="Received summary"
        metrics={[
          { label: "Received", value: undefined, unit: "kg" },
          { label: "Entries", singular: "Entry", value: undefined },
          { label: "Still to match", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          showViewControl
          view={view}
          title="Received entries"
          searchLabel="Search received yarn"
          placeholder="Search received yarn"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="arrivals"
            view={view}
            rows={3}
            label="Loading received yarn"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function PackingSkeleton() {
  const canSave = useActionAllowed("packing.manage");
  return (
    <PageLayout role="status" aria-label="Loading packing">
      <StaticPageHeader
        title="Packing"
        action={canSave ? { icon: Plus, label: "New packing" } : undefined}
      />
      <MetricStrip
        className="register-summary"
        label="Packing summary"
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
            label="Loading packing rows"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ChallansSkeleton() {
  const canSave = useActionAllowed("challans.manage");
  return (
    <PageLayout role="status" aria-label="Loading challans">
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
            label="Loading challan rows"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ColorRecipesSkeleton() {
  const canSave = useActionAllowed("masters.manage");
  return (
    <PageLayout role="status" aria-label="Loading color recipes">
      <StaticPageHeader
        title="Color recipes"
        action={canSave ? { icon: Plus, label: "New recipe" } : undefined}
      />
      <MetricStrip
        className="register-summary"
        label="Color recipe summary"
        metrics={[
          { label: "Saved colors", singular: "Saved color", value: undefined },
          { label: "Recipes", singular: "Recipe", value: undefined },
          { label: "Needs recipe", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          title="Color book shades"
          searchLabel="Search color recipes"
          placeholder="Search shades"
          sortLabel="Name: A to Z"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="colorRecipes"
            rows={3}
            label="Loading Color book shades"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function PvcTubesSkeleton() {
  const canManage = useActionAllowed("pvc.manage");
  return (
    <PageLayout role="status" aria-label="Loading PVC tubes">
      <StaticPageHeader
        title="PVC tubes"
        action={canManage ? { icon: Plus, label: "New tube item" } : undefined}
      />
      <MetricStrip
        className="register-summary"
        label="PVC tube summary"
        metrics={[
          { label: "Inward", value: undefined, unit: "kg" },
          { label: "Outward", value: undefined, unit: "kg" },
          { label: "Balance", value: undefined, unit: "kg" },
        ]}
      />
      <section className="register-section" aria-hidden>
        <PendingRegisterToolbar
          showFilters={false}
          title="Tube items"
          searchLabel="Search PVC tubes"
          placeholder="Search tubes"
          sortLabel="Supplier: A to Z"
        />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="pvc"
            rows={3}
            label="Loading PVC tube items"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ColourProgramSkeleton() {
  const canManage = useActionAllowed("job_work.manage");
  const canAddMasters = useActionAllowed("masters.manage");
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  // Mirror the loaded page's company gate: once companies are known and
  // none is active, the page drops its header action and shows the
  // no-company empty state instead of the register. While companies are
  // still loading the action stays optimistic, like the owner boot.
  const noCompany = companiesLoaded && !companyId;
  return (
    <PageLayout role="status" aria-label="Loading color program">
      <StaticPageHeader
        title="Job work"
        action={
          canManage && !noCompany
            ? { icon: Plus, label: "Plan shade" }
            : undefined
        }
      />
      <JobWorkTabsSkeleton active="Color program" />
      {noCompany ? (
        <RegisterCard>
          <Empty className="m-3 border-0 md:m-4" aria-hidden>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Building2 aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Add a company first</EmptyTitle>
              <EmptyDescription>
                Color program entries belong to a company.
              </EmptyDescription>
            </EmptyHeader>
            {canAddMasters && (
              <EmptyContent>
                <Button type="button" disabled>
                  Add company
                </Button>
              </EmptyContent>
            )}
          </Empty>
        </RegisterCard>
      ) : (
        <>
          <MetricStrip
            className="register-summary"
            label="Color program summary"
            metrics={[
              { label: "Planned", value: undefined, unit: "kg" },
              { label: "Delivered", value: undefined, unit: "kg" },
              { label: "Pending", value: undefined, unit: "kg" },
            ]}
          />
          <section className="register-section" aria-hidden>
            <PendingRegisterToolbar
              description="Planned weight against deliveries per shade, delivery party and broker."
              title="Entries"
              searchLabel="Search color program"
              placeholder="Search entries"
            />
            <RegisterCard>
              <RegisterRowsSkeleton
                kind="colorProgram"
                rows={3}
                label="Loading color program"
              />
            </RegisterCard>
          </section>
        </>
      )}
    </PageLayout>
  );
}

/**
 * The phone balance card's fact labels, in the loaded card's own order
 * (`QUALITY_FACT_LABELS` in job-reconciliation.tsx). Duplicated here rather
 * than imported so the boot chunk keeps the reconciliation page's chunk out;
 * the labels are static copy, so only the fetched figures wait.
 */
const RECONCILIATION_FACT_LABELS = [
  "Opening",
  "Out",
  "Returned",
  "Gain yarn",
  "Shortage / surplus",
  "Worker closing",
] as const;

/** The reconciliation statement's quality cards, as the phone renders them. */
function ReconciliationCardsSkeleton({ canSettle }: { canSettle: boolean }) {
  return (
    <ul className="receipt-cards" aria-hidden>
      {[0, 1].map((card) => (
        <li key={card} className="receipt-card">
          <RegisterCardHeader
            quantity={
              <div className="receipt-weight">
                <Skeleton className="receipt-weight-number h-[1lh] w-16 max-w-full" />
                <Skeleton className="receipt-weight-stock h-[1lh] w-12 max-w-full" />
              </div>
            }
          >
            <Skeleton className="receipt-title h-[1lh] w-28 max-w-full" />
          </RegisterCardHeader>
          <dl className="job-facts job-reconciliation-card-facts">
            {RECONCILIATION_FACT_LABELS.map((label) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <Skeleton className="h-[1lh] w-20 max-w-full" />
                </dd>
              </div>
            ))}
          </dl>
          {/* Only a role that may settle sees the card's action row, exactly
           * as the loaded quality card gates it. */}
          {canSettle && (
            <RegisterCardActions>
              <Skeleton
                shape="pill"
                className="h-(--control-h-sm) min-h-(--touch-min) w-16"
              />
            </RegisterCardActions>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The quality balance table, as wide layouts render it. */
function ReconciliationTableSkeleton({ canSettle }: { canSettle: boolean }) {
  const columns = [
    "Quality",
    "Opening kg",
    "Out kg",
    "Returned kg",
    "Gain yarn kg",
    "Shortage / surplus kg",
    "Closing kg",
    "Worker closing kg",
    ...(canSettle ? ["Actions"] : []),
  ];
  return (
    <div className="register-table-scroll" aria-hidden>
      <table className="data-table job-table job-reconciliation-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className={cn(
                  column !== "Quality" && column !== "Actions" && "numeric",
                  column === "Actions" && "register-col-actions text-right",
                )}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 3 }, (_, row) => (
            <tr key={row}>
              {columns.map((column, index) => (
                <td
                  key={column}
                  className={cn(
                    column !== "Quality" && column !== "Actions" && "numeric",
                    column === "Actions" && "register-col-actions",
                  )}
                  data-actions={column === "Actions" ? "" : undefined}
                >
                  {column === "Actions" ? (
                    <div className="register-row-actions">
                      <Skeleton
                        shape="pill"
                        className="h-(--control-h-sm) min-h-(--touch-min) w-16"
                      />
                    </div>
                  ) : (
                    <div>
                      <div className="flex h-[1lh] items-center">
                        <Skeleton
                          className={cn(
                            "h-3.5 max-w-full",
                            index === 0 ? "w-36" : "w-20",
                            index > 0 && "ml-auto",
                          )}
                        />
                      </div>
                      {index === 0 && (
                        <div className="mt-(--space-0-5) flex h-[calc(var(--text-meta)*1.25)] items-center">
                          <Skeleton className="h-2.5 w-24 max-w-full" />
                        </div>
                      )}
                    </div>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * `/job-work/reconciliation`: its own shape, not the color program's — the
 * month-and-worker controls, the six-fact monthly summary and the quality
 * statement that replaces them.
 */
function ReconciliationSkeleton() {
  const phone = useFormFactor();
  const canSettle = useActionAllowed("job_work.settle");
  return (
    <PageLayout role="status" aria-label="Loading reconciliation">
      <StaticPageHeader
        title="Job work"
        action={
          canSettle ? { icon: Scale, label: "Record settlement" } : undefined
        }
      />
      <JobWorkTabsSkeleton active="Reconciliation" />
      <section className="register-section" aria-hidden>
        <div className="job-reconciliation-controls">
          <div className="job-reconciliation-month">
            <Button
              type="button"
              variant="outline"
              size="icon"
              shape="circle"
              aria-label="Previous month"
              title="Previous month"
              disabled
            >
              <ChevronLeft aria-hidden />
            </Button>
            <Field className="job-reconciliation-month-field">
              <FieldLabel>Month</FieldLabel>
              <InputGroup className="touch-44">
                <InputGroupInput
                  value={formatCurrentMonth()}
                  readOnly
                  disabled
                  tabIndex={-1}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Month"
                />
                <InputGroupAddon align="inline-end" className="pr-1">
                  <InputGroupButton
                    size="icon-sm"
                    disabled
                    aria-label={`Choose month, ${formatCurrentMonth()}`}
                  >
                    <Calendar aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
            <Button
              type="button"
              variant="outline"
              size="icon"
              shape="circle"
              aria-label="Next month"
              title="Next month"
              disabled
            >
              <ChevronRight aria-hidden />
            </Button>
          </div>
          <Field>
            <FieldLabel>Worker</FieldLabel>
            <div className="section-chips job-reconciliation-workers">
              {[0, 1, 2].map((chip) => (
                <span key={chip} className="section-chip">
                  <Skeleton className="h-[1lh] w-16 max-w-full" />
                  <Skeleton className="h-3 w-10 max-w-full" />
                </span>
              ))}
            </div>
          </Field>
        </div>
      </section>
      <MetricStrip
        className="register-summary job-reconciliation-summary"
        label="Monthly summary"
        metrics={[
          { label: "Closing", value: undefined, unit: "kg" },
          { label: "Out", value: undefined, unit: "kg" },
          { label: "Returned", value: undefined, unit: "kg" },
          { label: "Opening", value: undefined, unit: "kg" },
          { label: "Gain yarn", value: undefined, unit: "kg" },
          { label: "Shortage settled", value: undefined, unit: "kg" },
        ]}
      />
      <section className="register-section" aria-hidden>
        <RegisterBar title={<h2>Quality balance</h2>} />
        {/* The statement's weights note is constant copy, so it rides the
         * loading state as real text: the note wraps to the exact lines the
         * loaded one does on every viewport, so the quality card keeps its
         * place across the handoff. */}
        <div className="register-note">
          <Info aria-hidden />
          <p>
            Weights only, no prices. Closing tracks opening stock plus yarn sent
            and gain, minus returns and settlements.
          </p>
        </div>
        <RegisterCard>
          {phone ? (
            <ReconciliationCardsSkeleton canSettle={canSettle} />
          ) : (
            <ReconciliationTableSkeleton canSettle={canSettle} />
          )}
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
  return (
    <PageLayout role="status" aria-label="Loading Masters">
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
            kind="masters"
            label={`Loading ${list.label.toLowerCase()}`}
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

/** `/devices/` resolves to the same screen as `/devices`; `/` stays `/`. */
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
