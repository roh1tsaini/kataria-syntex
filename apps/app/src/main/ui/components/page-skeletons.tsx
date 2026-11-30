import { useLocation, useSearchParams } from "react-router-dom";
import { Building2, Info } from "lucide-react";

import { useAuth } from "@kataria-syntex/app-core";
import { MASTER_LISTS } from "@kataria-syntex/shared";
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
import { MetricStrip } from "@/ui/components/metric-strip";
import {
  CountPillSkeleton,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardHeader,
  RegisterToolbarSkeleton,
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

/** PageHeader shape: title on the left, action on the right. */
function PageHeaderSkeleton({ actions = 1 }: { actions?: 0 | 1 | 2 }) {
  return (
    <div className="page-header" aria-hidden>
      <div className="page-header-main">
        {/* The heading bar wears the real title's own typography, so its
         * height is the loaded `.page-title` line box on phone and wide.
         * The size and leading repeat the class's own values, so even a
         * late style chunk cannot change the bar's height. */}
        <Skeleton className="page-title h-[1lh] w-40 max-w-full text-(length:--text-page) leading-[1.15] md:w-56" />
        {actions > 0 && (
          <div className="page-header-action hidden md:flex">
            {actions === 2 && (
              <Skeleton shape="circle" className="size-(--control-h)" />
            )}
            <Skeleton shape="pill" className="size-(--control-h) md:w-32" />
          </div>
        )}
      </div>
    </div>
  );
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
 * The Job work tab row, shared by every Job work register skeleton. Mirrors
 * `JobWorkTabs`: the same `.section-chips` nav with four `.section-chip`
 * placeholders, so the chips wrap (wide) or scroll (phone) like the real ones.
 */
function JobWorkTabsSkeleton() {
  return (
    <nav className="section-chips" aria-hidden>
      {(["w-9", "w-14", "w-24", "w-24"] as const).map((width) => (
        <div key={width} className="section-chip">
          <Skeleton className={cn("h-[1lh] max-w-full", width)} />
        </div>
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
      <PageHeaderSkeleton actions={canCreate ? 1 : 0} />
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
          {/* A work role that reads none of the four sources gets no search,
           * note or records on the loaded screen, so none here either. */}
          {boardColumns > 0 && (
            <div className="register-toolbar process-toolbar">
              <Skeleton
                shape="pill"
                className="register-search h-(--control-h)"
              />
              <div className="register-view-control">
                <div className="segmented-choice">
                  <Skeleton
                    shape="pill"
                    className="min-h-(--control-h-sm) w-12 shrink-0"
                  />
                  <Skeleton
                    shape="pill"
                    className="min-h-(--control-h-sm) w-12 shrink-0"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
        {boardColumns > 0 && (
          <div className="register-note">
            <Skeleton className="size-(--icon-size) shrink-0" />
            <div className="process-note-line">
              <Skeleton className="h-[1lh] w-64 max-w-full" />
              <Skeleton className="h-[1lh] w-10 max-w-full" />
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
      <PageHeaderSkeleton actions={isOwner ? 1 : 0} />
      <section className="register-section" aria-hidden>
        {/* The heading bar mirrors the loaded panel's RegisterBar, count
         * pill included: devices hydrate with the sign-in session, so the
         * loaded bar counts its sessions from its first frame. */}
        <div className="register-bar">
          <div className="register-heading font-heading text-(length:--text-section) font-semibold tracking-(--tracking-heading) text-foreground">
            <Skeleton className="h-[1lh] w-36 leading-(--leading-heading)" />
            <CountPillSkeleton />
          </div>
        </div>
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

/** One Settings index row: icon, label, description, current value, chevron. */
function SettingsNavItemSkeleton({ value = false }: { value?: boolean }) {
  return (
    <div className="settings-nav-item">
      <Skeleton className="size-(--icon-size) shrink-0" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-[1lh] w-28 max-w-full" />
        <Skeleton className="mt-(--space-unit) h-[1lh] w-full max-w-64 text-(length:--text-meta) leading-[1.5]" />
      </div>
      {value && (
        <Skeleton className="settings-nav-value h-[1lh] w-16 max-w-full" />
      )}
      <Skeleton className="size-(--icon-size-sm) shrink-0" />
    </div>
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
          <Skeleton className="h-[1lh] w-24 max-w-full font-heading text-(length:--text-title) leading-snug font-semibold tracking-(--tracking-heading)" />
          <Skeleton shape="circle" className="size-(--control-h-sm) shrink-0" />
        </header>
        <div className="settings-dialog-body">
          <nav className="settings-dialog-navigation">
            <div className="settings-nav-list">
              {sections.map((id) => (
                <div
                  key={id}
                  className="settings-nav-item"
                  aria-current={id === selected ? "page" : undefined}
                >
                  <Skeleton className="size-(--icon-size) shrink-0" />
                  <Skeleton className="h-[1lh] w-20 max-w-full" />
                </div>
              ))}
              <hr className="settings-nav-divider" />
              {/* The rows that leave Settings for their own pages. */}
              <div className="settings-nav-item">
                <Skeleton className="size-(--icon-size) shrink-0" />
                <Skeleton className="h-[1lh] w-28 max-w-full" />
                <Skeleton className="settings-nav-leave size-(--icon-size-sm) shrink-0" />
              </div>
              {showRecycleBin && (
                <div className="settings-nav-item">
                  <Skeleton className="size-(--icon-size) shrink-0" />
                  <Skeleton className="h-[1lh] w-24 max-w-full" />
                  <Skeleton className="settings-nav-leave size-(--icon-size-sm) shrink-0" />
                </div>
              )}
            </div>
          </nav>
          <section className="settings-dialog-pane">
            <div className="settings-dialog-pane-heading">
              <Skeleton className="h-[1lh] w-32 max-w-full font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-heading)" />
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
        <nav className="work-page-topline settings-back-wide">
          <Skeleton
            shape="circle"
            className="work-page-back size-(--control-h) shrink-0"
          />
        </nav>
        <PageHeaderSkeleton actions={0} />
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
        <PageHeaderSkeleton actions={0} />
      </div>
      <nav className="settings-page-navigation" aria-hidden>
        <div className="settings-nav-list">
          {Array.from({ length: sections.length }, (_, index) => (
            // Appearance and Updates state their current value; the two
            // access sections do not.
            <SettingsNavItemSkeleton key={index} value={index < 2} />
          ))}
        </div>
        <div className="settings-nav-list">
          <SettingsNavItemSkeleton />
          {showRecycleBin && <SettingsNavItemSkeleton />}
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
      <PageHeaderSkeleton actions={canManage ? 2 : 1} />
      <MetricStrip
        className="register-summary"
        metrics={[
          { label: "Total received", value: undefined, unit: "kg" },
          { label: "Receipts", singular: "Receipt", value: undefined },
          { label: "Senders", singular: "Sender", value: undefined },
        ]}
      />
      <section className="register-section" aria-hidden>
        <RegisterToolbarSkeleton showViewControl />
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
      <PageHeaderSkeleton actions={0} />
      <section className="register-section" aria-hidden>
        <RegisterToolbarSkeleton />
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
  // The sidebar draws one row per section entry the role can really open,
  // with Settings stripped exactly as the shell's navigation strips it.
  // While auth is still resolving the optimistic owner counts hold, so the
  // boot frame matches the usual owner boot.
  const navRowCounts = NAV_SECTIONS.map(
    (section) =>
      section.items.filter((item) => (user ? canOpenNavItem(user, item) : true))
        .length,
  );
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
                <div className="flex min-w-0 flex-1 items-center gap-3 px-2">
                  <Skeleton shape="control" className="size-7 shrink-0" />
                  <Skeleton className="h-3.5 w-28 max-w-full" />
                </div>
                <Skeleton
                  shape="circle"
                  className="size-(--control-h) shrink-0"
                />
              </div>
              <div className="shell-search-trigger-wrap">
                <Skeleton shape="control" className="h-(--control-h) w-full" />
              </div>
              <div className="shell-navigation">
                {NAV_SECTIONS.map((section, index) => (
                  <div key={section.title} className="shell-nav-section">
                    <Skeleton className="shell-section-label h-[1lh] w-20" />
                    <div className="shell-nav-list">
                      {Array.from({ length: navRowCounts[index] ?? 0 }).map(
                        (_, row) => (
                          <Skeleton
                            key={row}
                            shape="control"
                            className="h-(--row-h-menu) w-full"
                          />
                        ),
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
        <div className="app-shell-col">
          {phone ? (
            <header className="mobile-shell-header" aria-hidden>
              <div className="mobile-header-controls">
                <Skeleton shape="circle" className="size-(--control-h)" />
                <span />
                <Skeleton shape="circle" className="size-(--control-h)" />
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
                <Skeleton
                  shape="circle"
                  className="size-(--control-h) shrink-0"
                />
              )}
              {tabbed && (
                <Skeleton
                  shape="pill"
                  className="h-(--control-h) w-44 shrink-0"
                />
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
      <PageHeaderSkeleton actions={canManage ? 1 : 0} />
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
        <RegisterToolbarSkeleton showViewControl />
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
      <PageHeaderSkeleton actions={canManage ? 1 : 0} />
      <JobWorkTabsSkeleton />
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
        <RegisterToolbarSkeleton showViewControl />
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
      <PageHeaderSkeleton actions={canManage ? 1 : 0} />
      <JobWorkTabsSkeleton />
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
        <RegisterToolbarSkeleton showFilters={false} showViewControl />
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
      <PageHeaderSkeleton actions={canSave ? 1 : 0} />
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
        <RegisterToolbarSkeleton showFilters title="Packing entries" />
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
      <PageHeaderSkeleton actions={canSave ? 2 : 1} />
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
        <RegisterToolbarSkeleton showFilters title="Challans" />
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
      <PageHeaderSkeleton actions={canSave ? 1 : 0} />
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
        <RegisterToolbarSkeleton />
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
      <PageHeaderSkeleton actions={canManage ? 1 : 0} />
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
        <RegisterToolbarSkeleton showFilters={false} />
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
      <PageHeaderSkeleton actions={canManage && !noCompany ? 1 : 0} />
      <JobWorkTabsSkeleton />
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
                <Skeleton
                  shape="pill"
                  className="h-(--control-h) w-32 max-w-full"
                />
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
            <RegisterToolbarSkeleton
              showFilters
              description="Planned weight against deliveries per shade, delivery party and broker."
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
            {Array.from({ length: 6 }, (_, fact) => (
              <div key={fact}>
                <dt>
                  <Skeleton className="h-[1lh] w-14 max-w-full" />
                </dt>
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
      <PageHeaderSkeleton actions={canSettle ? 1 : 0} />
      <JobWorkTabsSkeleton />
      <section className="register-section" aria-hidden>
        <div className="job-reconciliation-controls">
          <div className="job-reconciliation-month">
            <Skeleton shape="circle" className="size-(--control-h) shrink-0" />
            <div className="job-reconciliation-month-field flex w-full min-w-0 flex-col gap-(--space-stack)">
              <Skeleton className="h-[1lh] w-14 leading-snug" />
              <Skeleton
                shape="control"
                className="h-(--control-h) min-h-(--touch-min) w-full"
              />
            </div>
            <Skeleton shape="circle" className="size-(--control-h) shrink-0" />
          </div>
          <div className="flex w-full min-w-0 flex-col gap-(--space-stack)">
            <Skeleton className="h-[1lh] w-16 leading-snug" />
            <div className="section-chips job-reconciliation-workers">
              {[0, 1, 2].map((chip) => (
                <div key={chip} className="section-chip">
                  <Skeleton className="h-[1lh] w-16 max-w-full" />
                  <Skeleton className="h-3 w-10 max-w-full" />
                </div>
              ))}
            </div>
          </div>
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
        <RegisterBar
          title={
            <Skeleton className="h-[1lh] w-44 leading-(--leading-heading)" />
          }
        />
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
      <PageHeaderSkeleton actions={canManage ? 1 : 0} />
      <nav aria-hidden>
        <div className="section-chips master-list-nav">
          {(["w-20", "w-14", "w-20", "w-32", "w-20"] as const).map((width) => (
            <div key={width} className="section-chip">
              <Skeleton className={cn("h-[1lh] max-w-full", width)} />
            </div>
          ))}
        </div>
      </nav>
      <section className="register-section" aria-hidden>
        <RegisterToolbarSkeleton
          showFilters={false}
          description={list.description}
        />
        <RegisterCard className="master-register">
          <RegisterRowsSkeleton kind="masters" label="Loading Masters" />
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
