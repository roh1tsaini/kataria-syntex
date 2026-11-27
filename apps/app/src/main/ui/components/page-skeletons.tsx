import { useLocation } from "react-router-dom";

import { supportsWorkTabs } from "@/lib/platform";
import { dragStyle } from "@/ui/components/title-bar";
import { Skeleton } from "@/ui/components/motion";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import {
  RegisterBar,
  RegisterCard,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-chrome";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { useRegisterView } from "@/ui/hooks/use-register-view";
import { useSkeletonPresence } from "@/ui/hooks/use-loading-delay";
import { useFormFactor, useSidebarOpen } from "@/ui/hooks/use-form-factor";
export {
  AuthSkeleton,
  DownloadSkeleton,
  ScanApproveSkeleton,
} from "@/ui/components/public-skeletons";

/**
 * Route-level loading skeletons. One skeleton per screen, mirroring that
 * screen's real layout: the shell renders these inside its
 * existing page gutter while a route chunk loads, so chrome never flashes.
 */

/** PageHeader shape: title (and optional description) on the left, action on the right. */
function PageHeaderSkeleton({
  actions = 1,
  description = false,
}: {
  actions?: 0 | 1 | 2;
  description?: boolean;
}) {
  return (
    <div className="page-header" aria-hidden>
      <div className="page-header-main">
        <Skeleton className="h-9 w-40 max-w-full md:w-56" />
        {actions > 0 && (
          <div className="page-header-action hidden md:flex">
            {actions === 2 && (
              <Skeleton className="size-(--control-h) rounded-full" />
            )}
            <Skeleton className="size-(--control-h) rounded-full md:w-32" />
          </div>
        )}
      </div>
      {description && (
        <Skeleton className="page-description h-4 w-72 max-w-full" />
      )}
    </div>
  );
}

function HomeSkeleton() {
  const { view } = useRegisterView("board");
  return (
    <PageLayout width="wide" role="status" aria-label="Loading overview">
      <PageHeaderSkeleton />
      <CompanySummarySkeleton />
      <section className="register-section process-overview">
        <div className="register-toolbar">
          <Skeleton className="register-search h-(--control-h) rounded-full" />
          <div className="register-view-control">
            <Skeleton className="h-(--control-h) w-28 rounded-full" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-64 max-w-full" />
          <Skeleton className="h-3 w-80 max-w-full" />
        </div>
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="overview"
            view={view}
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
        { label: "Total received", value: undefined },
        { label: "Receipts", singular: "Receipt", value: undefined },
        { label: "Senders", singular: "Sender", value: undefined },
      ]}
    />
  );
}

/** One device row, shared with the devices panel's own loading state. */
export function DeviceRowSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="device-session-skeleton" aria-hidden>
      <div className="device-identity">
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="device-identity-copy space-y-2">
          <Skeleton className="h-4 w-36 max-w-full" />
          <Skeleton className="h-3 w-28 max-w-full" />
        </div>
      </div>
      <Skeleton className="device-skeleton-activity h-3 w-20" />
      {action ? (
        <Skeleton className="h-(--control-h-sm) min-h-(--touch-min) w-20 rounded-full" />
      ) : (
        <span />
      )}
    </div>
  );
}

function DevicesSkeleton() {
  return (
    <PageLayout width="compact" role="status" aria-label="Loading devices">
      <PageHeaderSkeleton description />
      <section className="register-section">
        <RegisterBar title={<Skeleton className="h-4 w-36" />} />
        <RegisterCard>
          <div aria-hidden>
            {Array.from({ length: 3 }).map((_, i) => (
              <DeviceRowSkeleton key={i} action={i > 0} />
            ))}
          </div>
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function SettingsSkeleton() {
  return (
    <PageLayout width="compact" role="status" aria-label="Loading Settings">
      <PageHeaderSkeleton actions={0} />
      <div className="settings-page-navigation" aria-hidden>
        <div className="settings-nav-list">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="settings-nav-item">
              <Skeleton className="size-6 shrink-0 rounded-(--radius-inner)" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3 w-full max-w-56" />
              </div>
              <Skeleton className="size-4 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </PageLayout>
  );
}

function RawMaterialSkeleton() {
  const { view } = useRegisterView();
  return (
    <PageLayout role="status" aria-label="Loading raw material">
      <PageHeaderSkeleton />
      <CompanySummarySkeleton />
      <section className="register-section">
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
      <PageHeaderSkeleton actions={0} description />
      <Skeleton className="h-14 w-full rounded-(--radius-surface)" />
      <section className="register-section">
        <RegisterToolbarSkeleton />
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
  const tabbed = !phone && supportsWorkTabs();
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
          <div className="shell-sidebar-panel">
            <div className="shell-brand-row" style={dragStyle}>
              <div className="flex min-w-0 flex-1 items-center gap-3 px-2">
                <Skeleton className="size-7 shrink-0 rounded-(--radius-inner)" />
                <Skeleton className="h-3.5 w-28 max-w-full" />
              </div>
              <Skeleton className="size-(--control-h) shrink-0 rounded-full" />
            </div>
            <div className="shell-search-trigger-wrap">
              <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
            </div>
            <div className="shell-navigation">
              {[0, 1].map((section) => (
                <div key={section} className="shell-nav-section">
                  <Skeleton className="mx-3 mb-2 h-3 w-20" />
                  <div className="shell-nav-list">
                    {Array.from(
                      { length: section === 0 ? 5 : 3 },
                      (_, index) => (
                        <Skeleton
                          key={index}
                          className="h-(--row-h-menu) w-full rounded-(--radius-control)"
                        />
                      ),
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>
        <div className="app-shell-col">
          {phone ? (
            <header className="mobile-shell-header" aria-hidden>
              <Skeleton className="size-(--control-h) rounded-full" />
              <span />
              <Skeleton className="size-(--control-h) rounded-full" />
            </header>
          ) : (
            <header
              className={
                tabbed ? "shell-topbar shell-topbar-tabbed" : "shell-topbar"
              }
              aria-hidden
              // The shell hides the global drag strip; its bars stay draggable.
              style={dragStyle}
            >
              {!sidebarOpen && (
                <Skeleton className="size-(--control-h) shrink-0 rounded-full" />
              )}
              {tabbed && (
                <Skeleton className="h-(--control-h) w-44 rounded-full" />
              )}
            </header>
          )}
          <div className="shell-scroll">
            <main className="shell-main">
              <div className="shell-page-stage" aria-hidden>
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
 */
const SHELL_ROUTES = [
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

const SHELL_SKELETONS: Record<ShellRoute, React.ReactNode> = {
  "/": <HomeSkeleton />,
  "/devices": <DevicesSkeleton />,
  "/orders": <OrdersSkeleton />,
  "/raw-material": <RawMaterialSkeleton />,
  "/job-work": <JobWorkSkeleton />,
  "/job-work/received": <WorkerArrivalsSkeleton />,
  "/job-work/color-program": <ColourProgramSkeleton />,
  "/job-work/reconciliation": <ColourProgramSkeleton />,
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
  return (
    <PageLayout role="status" aria-label="Loading orders">
      <PageHeaderSkeleton actions={1} />
      <MetricStrip
        className="register-summary"
        label="Order summary"
        metrics={[
          { label: "Open", value: undefined },
          { label: "In progress", value: undefined },
          { label: "Completed", value: undefined },
        ]}
      />
      <section className="register-section">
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
  return (
    <PageLayout role="status" aria-label="Loading job work">
      <PageHeaderSkeleton actions={1} />
      <Skeleton className="h-(--control-h) w-40 rounded-full" />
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
      <section className="register-section">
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

/** Receive from job worker: standard register without a summary. */
function WorkerArrivalsSkeleton() {
  const { view } = useRegisterView();
  return (
    <PageLayout role="status" aria-label="Loading received yarn">
      <PageHeaderSkeleton actions={1} />
      <Skeleton className="h-(--control-h) w-40 rounded-full" />
      <section className="register-section">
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
  return (
    <PageLayout role="status" aria-label="Loading packing">
      <PageHeaderSkeleton actions={1} />
      <MetricStrip
        className="register-summary"
        label="Packing summary"
        metrics={[
          { label: "Total net", value: undefined, unit: "kg" },
          { label: "Saved batches", singular: "Saved batch", value: undefined },
          { label: "Total boxes", value: undefined },
        ]}
      />
      <section className="register-section">
        <RegisterBar title={<Skeleton className="h-4 w-32" />} />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="masters"
            rows={3}
            label="Loading packing drafts"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ChallansSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading challans">
      <PageHeaderSkeleton actions={1} />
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
      <section className="register-section">
        <RegisterBar title={<Skeleton className="h-4 w-32" />} />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="masters"
            rows={3}
            label="Loading challan drafts"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ColorRecipesSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading color recipes">
      <PageHeaderSkeleton actions={1} />
      <MetricStrip
        className="register-summary"
        label="Color recipe summary"
        metrics={[
          { label: "Saved colors", singular: "Saved color", value: undefined },
          { label: "Recipes", singular: "Recipe", value: undefined },
        ]}
      />
      <section className="register-section">
        <RegisterBar title={<Skeleton className="h-4 w-44" />} />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="masters"
            rows={3}
            label="Loading Color book shades"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function PvcTubesSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading PVC tubes">
      <PageHeaderSkeleton actions={1} />
      <MetricStrip
        className="register-summary"
        label="PVC tube summary"
        metrics={[
          { label: "Inward", value: undefined, unit: "kg" },
          { label: "Outward", value: undefined, unit: "kg" },
          { label: "Balance", value: undefined, unit: "kg" },
        ]}
      />
      <section className="register-section">
        <RegisterToolbarSkeleton showFilters={false} />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="masters"
            rows={3}
            label="Loading PVC tube items"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function ColourProgramSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading color program">
      <PageHeaderSkeleton actions={1} />
      <Skeleton className="h-(--control-h) w-64 rounded-full" />
      <MetricStrip
        className="register-summary"
        label="Color program summary"
        metrics={[
          { label: "Planned", value: undefined, unit: "kg" },
          { label: "Delivered", value: undefined, unit: "kg" },
          { label: "Pending", value: undefined, unit: "kg" },
        ]}
      />
      <section className="register-section">
        <RegisterToolbarSkeleton showFilters />
        <RegisterCard>
          <RegisterRowsSkeleton
            kind="masters"
            rows={3}
            label="Loading color program"
          />
        </RegisterCard>
      </section>
    </PageLayout>
  );
}

function MastersSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading Masters">
      <PageHeaderSkeleton actions={1} />
      <div className="flex flex-col gap-2" aria-hidden>
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-(--control-h) w-28 rounded-full" />
          ))}
        </div>
        <div className="master-section-heading">
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      </div>
      <section className="register-section">
        <RegisterToolbarSkeleton showFilters={false} />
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
