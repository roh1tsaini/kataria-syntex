import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { useWindowHandoff } from "@/ui/lib/window-handoff";
import { canOpenHref } from "@/ui/lib/route-access";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { NoAccessPage } from "@/ui/pages/no-access";
import { NotFoundPage } from "@/ui/pages/not-found";
import { lazyRoute } from "@/lib/lazy-route";
import { likelyDownloadTarget } from "@/lib/likely-download-target";
import { warmLater } from "@/lib/warm-code";
import {
  Suspense,
  useContext,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { Info, Plus, Search, Settings } from "lucide-react";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import type { DateRange } from "@kataria-syntex/app-core/date-range";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { SectionChips } from "@/ui/components/register-sections";
import { DownloadCards } from "@/ui/components/download-cards";
import { cn } from "@/ui/lib/cn";
import { PageLayout } from "@/ui/components/page-layout";
import { keptView } from "@/lib/restart-views";
import { WorkTabIdContext } from "@/ui/lib/tab-work-state";
import { useShellBackAction } from "@/ui/components/shell-back";
import { HomeGreeting } from "@/ui/components/home-greeting";
import { PageHeader } from "@/ui/components/page-header";
import {
  PagePrimaryAction,
  PhonePrimaryActionHostContext,
} from "@/ui/components/page-primary-action";
import { CloseButton } from "@/ui/components/icon-button";
import { Skeleton } from "@/ui/components/motion";
import {
  HistoryRowsSkeleton,
  HomeLaneChipsSkeleton,
  HomeLanesSkeleton,
  JobWorkChips,
  JobWorkPhoneSearchSkeleton,
  JOB_WORKERS_LIST,
  RejectRowsSkeleton,
  homeLaneKey,
  jobWorkListKey,
  jobWorkSkeletonKind,
  useBoardThreeColumns,
  type HomeLaneId,
  type JobWorkTab,
} from "@/ui/components/flow-skeletons";
import {
  CHALLAN_CHIP_IN_USE,
  CHALLAN_CHIPS_LIST,
  challanListKey,
} from "@/ui/components/challan-chips";
import { loadedLabels, loadingRows } from "@/ui/lib/loaded-shape";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";
import {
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
import {
  SettingsPaneSkeleton,
  SettingsSectionList,
  settingsSectionLabel,
  useSettingsSections,
  type SettingsSection,
} from "@/ui/components/settings-rows-skeleton";
import { Kbd } from "@/ui/components/ui/kbd";
import { Button } from "@/ui/components/ui/button";
import {} from "@/ui/components/ui/card";
import {} from "lucide-react";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useMoreFabOffset } from "@/ui/lib/more-fab-offset";
import "@/ui/components/shell.css";
import "@/ui/components/work-tabs.css";
import "@/ui/components/process-overview.css";
import "@/ui/styles/download.css";

/**
 * Route-level loading skeletons. One skeleton per screen, mirroring that
 * screen's real layout: the shell renders these inside its
 * existing page gutter while a route chunk loads, so chrome never flashes.
 * Each skeleton copies the loaded screen's first frame (its real wrappers,
 * headings and control shapes), so the handoff never shifts geometry.
 */

/**
 * The page header every route skeleton renders for real: the loaded page's
 * own `PageHeader` element (same element, same classes) with the route's
 * real title and a disabled copy of its real primary action, so the header
 * the boot paints is the header the page lands on.
 */
function BootSettingsButton({ label }: { label: string }) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const floats = phone && host !== null;
  useMoreFabOffset(floats, host, triggerRef);
  const button = (
    <Button
      ref={triggerRef}
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      data-place="bar"
      className={floats ? "dots-button more-menu-fab" : "dots-button"}
      aria-label={label}
      disabled
    >
      <Settings aria-hidden />
    </Button>
  );
  return floats && host ? createPortal(button, host) : button;
}

function StaticPageActions({
  settings,
  action,
}: {
  settings?: string;
  action?: string;
}) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const capsule = action && (
    <PagePrimaryAction
      type="button"
      disabled
      icon={<Plus aria-hidden />}
      label={action}
    />
  );
  const gear = settings && <BootSettingsButton label={settings} />;
  if (!gear) return capsule ?? null;
  if (phone && host && capsule)
    return (
      <>
        {gear}
        {capsule}
      </>
    );
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {gear}
      {capsule}
    </div>
  );
}

/**
 * A register page while it loads. Its buttons stand where the page's own do
 * from the first paint: in the controls on a PC, and in the heading on a phone,
 * which floats the main one.
 */
function RegisterPageSkeleton({
  title,
  label,
  width,
  className,
  settings,
  action,
  toolbar,
  children,
}: {
  title: string;
  /** What is loading, for a screen reader. */
  label: string;
  width?: "wide";
  className?: string;
  /** The label of the gear the loaded page has. */
  settings?: string;
  /** The main button's label. */
  action?: string;
  toolbar: Omit<ComponentProps<typeof PendingRegisterToolbar>, "actions">;
  children: ReactNode;
}) {
  const wide = useWideLayout();
  const actions = (action || settings) && (
    <StaticPageActions settings={settings} action={action} />
  );
  return (
    <PageLayout width={width} role="status" aria-label={label}>
      <PageHeader title={title} action={wide ? undefined : actions} />
      <section className={cn("register-section", className)} aria-hidden>
        <PendingRegisterToolbar
          {...toolbar}
          actions={wide && actions ? actions : undefined}
        />
        {children}
      </section>
    </PageLayout>
  );
}

/** What this tab was left on, so the frame never draws the default first. */
function useKeptView<T>(name: string, fallback: T): T {
  return keptView<T>(useContext(WorkTabIdContext), name, fallback);
}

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
  // Without Orders, Home holds no board to wait for.
  const phone = useFormFactor();
  const threeColumns = useBoardThreeColumns();
  const [params] = useSearchParams();
  const orders = useAccess("orders").view;
  const send = useAccess("job_work").edit;
  const deliver = useAccess("challans").edit;
  const mastersEdit = useAccess("masters").edit;
  const ordersEdit = useAccess("orders").edit;
  const selectable = send || deliver;
  const laneParam = params.get("lane");
  const urlLane: HomeLaneId | null =
    laneParam === "to_send" ||
    laneParam === "at_worker" ||
    laneParam === "ready"
      ? laneParam
      : null;
  const activeLane = useKeptView<HomeLaneId>("/:lane", urlLane ?? "to_send");
  return (
    <div className="work-page-host">
      <PageLayout
        width="wide"
        className={orders ? "home-board-layout" : undefined}
        role="status"
        aria-label="Loading Home…"
      >
        <PageHeader title="Home" />
        <HomeGreeting />
        {orders ? (
          <>
            <PendingRegisterToolbar
              title="Home"
              searchLabel="Search orders"
              placeholder="Search party, order, denier, color"
              sortLabel="Date: oldest first"
              sortChars={"Date: oldest first".length}
              hideCount={threeColumns}
              lead={
                !threeColumns ? (
                  <HomeLaneChipsSkeleton active={activeLane} />
                ) : undefined
              }
              countEnd={
                phone &&
                selectable &&
                loadingRows(homeLaneKey(activeLane), 3, 5) > 0 ? (
                  <Button type="button" size="sm" variant="outline" disabled>
                    Select
                  </Button>
                ) : undefined
              }
            />
            <HomeLanesSkeleton
              canAct={{ to_send: send, at_worker: send, ready: deliver }}
              selectable={selectable}
              activeLane={activeLane}
              threeColumns={threeColumns}
              start={{
                addParty: mastersEdit,
                addDenier: mastersEdit,
                makeOrder: ordersEdit,
              }}
            />
          </>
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
  sections: SettingsSection[];
  selected: SettingsSection;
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
            {settingsSectionLabel(selected)}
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
            <SettingsSectionList
              sections={sections}
              row={(id, content) => (
                <div
                  key={id}
                  className="settings-nav-item"
                  aria-current={id === selected ? "page" : undefined}
                >
                  {content}
                </div>
              )}
            />
          </nav>
          <section
            className="settings-dialog-pane"
            aria-labelledby="settings-section-title"
          >
            <SettingsPaneSkeleton pane={selected} />
          </section>
        </div>
      </div>
    </>
  );
}

/**
 * A phone Settings section page (`?section=`): its heading above its rows.
 */
function SettingsSectionPageSkeleton({
  section,
}: {
  section: SettingsSection;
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
        <PageHeader title={settingsSectionLabel(section)} path="Settings" />
      </div>
      <div className="settings-pane">
        <SettingsPaneSkeleton pane={section} />
      </div>
    </PageLayout>
  );
}

function SettingsSkeleton() {
  const phone = useFormFactor();
  const [params] = useSearchParams();
  const sections = useSettingsSections();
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
        <SettingsSectionList
          phone
          sections={sections}
          row={(id, content) => (
            <div key={id} className="settings-row settings-action-row">
              {content}
            </div>
          )}
        />
      </nav>
    </PageLayout>
  );
}

function RecycleBinSkeleton() {
  return (
    <RegisterPageSkeleton
      title="Recycle bin"
      label="Loading recycle bin…"
      toolbar={{
        title: "Deleted records",
        searchLabel: "Search deleted records",
        placeholder: "Search deleted records",
        range: {
          label: "Deleted date",
          value: useKeptView<DateRange>("/recycle-bin:range", "all"),
        },
        sortChars: "Listed until: furthest first".length,
        figures: (
          <div className="register-note">
            <Info aria-hidden />
            <p>Restore a deleted record within 30 days.</p>
          </div>
        ),
      }}
    >
      <RegisterCard>
        <RegisterRowsSkeleton
          kind="recycle"
          list="Deleted records"
          label="Loading deleted records…"
        />
      </RegisterCard>
    </RegisterPageSkeleton>
  );
}

function HistorySkeleton() {
  return (
    <RegisterPageSkeleton
      title="Logs"
      label="Loading logs…"
      toolbar={{
        showSort: false,
        title: "Logs",
        searchLabel: "Search logs",
        placeholder: "Search what changed or who",
        range: {
          label: "Date",
          value: useKeptView<DateRange>("/logs:range", "all"),
        },
      }}
    >
      <RegisterCard>
        <HistoryRowsSkeleton />
      </RegisterCard>
    </RegisterPageSkeleton>
  );
}

function UsersSkeleton() {
  return (
    <RegisterPageSkeleton
      title="Users"
      label="Loading users…"
      action="Add user"
      toolbar={{
        showFilters: false,
        title: "Users",
        searchLabel: "Search users",
        placeholder: "Search name, phone or email",
        sortLabel: "Name: A to Z",
      }}
    >
      <RegisterCard>
        <RegisterRowsSkeleton
          kind="users"
          list="Users"
          label="Loading users…"
        />
      </RegisterCard>
    </RegisterPageSkeleton>
  );
}

/**
 * The shell's screens: the one route set App.tsx's router and the skeleton map
 * below are typed against, so a new route fails typecheck without a skeleton.
 */
export const SHELL_ROUTES = [
  "/",
  "/orders",
  "/job-work",
  "/challans",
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
  "/color-recipes": <ColorRecipesSkeleton />,
  "/recycle-bin": <RecycleBinSkeleton />,
  "/logs": <HistorySkeleton />,
  "/users": <UsersSkeleton />,
  "/downloads": <DownloadsSkeleton />,
  "/settings": <SettingsSkeleton />,
  "/masters": <MastersSkeleton />,
};

const ORDER_CHIPS = [
  { id: "open", label: "Open" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
];

function OrdersSkeleton() {
  const edit = useAccess("orders").edit;
  const status = useKeptView<string>("/orders:status", "open");
  return (
    <RegisterPageSkeleton
      title="Orders"
      label="Loading orders…"
      settings={edit ? "Order settings" : undefined}
      action={edit ? "New order" : undefined}
      toolbar={{
        title: "Orders",
        searchLabel: "Search orders",
        placeholder: "Search orders",
        range: {
          label: "Order date",
          value: useKeptView<DateRange>("/orders:range", "all"),
        },
        sortChars: "Order number: Z to A".length,
        lead: (
          <SectionChips
            label="Order sections"
            value={
              ORDER_CHIPS.some(({ id }) => id === status) ? status : "open"
            }
            chips={ORDER_CHIPS}
          />
        ),
      }}
    >
      <RegisterCard>
        <RegisterRowsSkeleton
          kind={edit ? "orders" : "ordersReadOnly"}
          list="Orders"
          label="Loading orders…"
        />
      </RegisterCard>
    </RegisterPageSkeleton>
  );
}

function JobWorkSkeleton() {
  const phone = useFormFactor();
  const canEdit = useAccess("job_work").edit;
  const [params] = useSearchParams();
  const hasWorker = Boolean(params.get("worker")?.trim());
  const saved = useKeptView<string>("/job-work:filter", "workers");
  const tab: JobWorkTab =
    !hasWorker && (saved === "returned" || saved === "rejected")
      ? saved
      : "workers";
  const range = useKeptView<DateRange>("/job-work:range", "all");
  const showFilters = hasWorker || tab === "returned";
  // Lots of one worker, or the lots that came back.
  const lots = hasWorker ? "out" : tab === "returned" ? "returned" : null;
  return (
    <RegisterPageSkeleton
      title="Job work"
      label="Loading job work…"
      width="wide"
      className="jw-page"
      action={canEdit ? "New challan" : undefined}
      toolbar={{
        title: "Job work",
        showFilters,
        range: showFilters ? { label: "Sent date", value: range } : undefined,
        showSort: false,
        searchLabel: "Search lots",
        placeholder: "Search lot, denier, color or worker",
        lead: <JobWorkChips value={tab} />,
        figures: phone ? <JobWorkPhoneSearchSkeleton /> : undefined,
      }}
    >
      {tab === "rejected" ? (
        <RejectRowsSkeleton canEdit={canEdit} />
      ) : (
        <RegisterCard>
          <RegisterRowsSkeleton
            kind={lots ? jobWorkSkeletonKind(lots, canEdit) : "workers"}
            list={lots ? jobWorkListKey(lots) : JOB_WORKERS_LIST}
            label={lots ? "Loading job work lots…" : "Loading job workers…"}
          />
        </RegisterCard>
      )}
    </RegisterPageSkeleton>
  );
}

function ChallansSkeleton() {
  const dispatch = useAccess("challans").edit;
  const jobWork = useAccess("job_work").edit;
  const canEdit = dispatch || jobWork;
  const saved = useKeptView<string>(
    "/challans:list",
    loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id ?? "",
  );
  const chips = [
    ...(canEdit ? [{ id: "drafts", label: "Drafts" }] : []),
    ...loadedLabels(CHALLAN_CHIPS_LIST),
  ];
  const active = chips.some(({ id }) => id === saved)
    ? saved
    : (chips.find(({ id }) => id !== "drafts")?.id ?? "");
  const drafts = active === "drafts";
  const sortLabel = drafts ? "Last saved: newest first" : "Date: newest first";
  return (
    <RegisterPageSkeleton
      title="Challans"
      label="Loading challans…"
      settings={dispatch ? "Challan settings" : undefined}
      action={canEdit ? "New challan" : undefined}
      toolbar={{
        title: "Challans",
        showFilters: false,
        range: {
          label: "Challan date",
          value: useKeptView<DateRange>("/challans:range", "all"),
        },
        searchLabel: drafts ? "Search drafts" : "Search challan entries",
        placeholder: drafts
          ? "Search party, type, lot or color"
          : "Search challan no, party or lot",
        sortLabel,
        sortChars: (drafts ? sortLabel : "Net kg: high to low").length,
        lead: chips.length ? (
          <SectionChips label="Challan lists" value={active} chips={chips} />
        ) : undefined,
      }}
    >
      <RegisterCard>
        <RegisterRowsSkeleton
          kind={drafts ? "challanDraft" : "challan"}
          list={challanListKey(active)}
          label="Loading challan rows…"
        />
      </RegisterCard>
    </RegisterPageSkeleton>
  );
}

function ColorRecipesSkeleton() {
  const phone = useFormFactor();
  const { edit, remove } = useAccess("color_recipes");
  const view =
    useKeptView<string>("/color-recipes:view", "list") === "grid"
      ? "grid"
      : "list";
  const viewControl = <ColorRecipeViewControl value={view} disabled />;
  return (
    <RegisterPageSkeleton
      title="Color recipes"
      label="Loading color recipes…"
      action={edit ? "Add recipe" : undefined}
      toolbar={{
        showFilters: false,
        title: "Color recipes",
        searchLabel: "Search color recipes",
        placeholder: "Search denier, color or note",
        sortLabel: "Denier: A to Z",
        viewControl,
        figures: phone ? (
          <div className="color-recipe-view-bar">{viewControl}</div>
        ) : undefined,
      }}
    >
      <RegisterCard>
        <ColorRecipeGridSkeleton view={view} showActions={edit || remove} />
      </RegisterCard>
    </RegisterPageSkeleton>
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
  const manager = useIsManager();
  const mastersAccess = useAccess("masters");
  const canEdit = list.kind === "company" ? manager : mastersAccess.edit;
  const canDelete = list.kind === "company" ? manager : mastersAccess.remove;
  const rowLayout = masterListRowLayout(list.kind, canEdit || canDelete);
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
    <RegisterPageSkeleton
      title="Masters"
      label="Loading Masters…"
      action={canEdit ? `Add ${list.singular}` : undefined}
      toolbar={{
        showFilters: false,
        title: list.label,
        searchLabel: MASTER_SEARCH[list.kind],
        placeholder: MASTER_SEARCH[list.kind],
        sortLabel: "Name: A to Z",
        lead: masterNav,
      }}
    >
      <RegisterCard className="master-register">
        <RegisterRowsSkeleton
          kind={rowLayout.skeletonKind}
          list={list.label}
          label={`Loading ${list.label.toLowerCase()}…`}
        />
      </RegisterCard>
    </RegisterPageSkeleton>
  );
}

function DownloadsSkeleton() {
  return (
    <PageLayout width="download" role="status" aria-label="Loading downloads…">
      <div className="download-head" data-has-version="true">
        <PageHeader title="Download app" />
        <div className="download-version">
          <Skeleton className="h-4 w-24" />
        </div>
      </div>
      <DownloadCards primaryKey={likelyDownloadTarget().target} />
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
