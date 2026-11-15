import { type CSSProperties } from "react";

import { Skeleton } from "@/ui/components/motion";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import { RegisterToolbarSkeleton } from "@/ui/components/register-card";
import { Card } from "@/ui/components/ui/card";
import { cn } from "@/ui/lib/cn";

/**
 * Route-level loading skeletons. One skeleton per screen, mirroring that
 * screen's real layout: the shell renders these inside its
 * existing page gutter while a route chunk loads, so chrome never flashes.
 */

/** Shared Card geometry without its internal spacing: the skeleton rows own
 *  their own padding, so the card contributes surface, ring, and radius only. */
const NO_CARD_SPACING = { "--card-spacing": "0px" } as CSSProperties;

/** PageHeader shape: title + description left, action right. */
function PageHeaderSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="page-header" aria-hidden>
      <div className="min-w-0">
        <Skeleton className="h-8 max-w-full w-56" />
        <Skeleton className="mt-1.5 h-3 max-w-full w-72" />
      </div>
      {action && (
        <div className="page-header-action">
          <Skeleton className="size-11 rounded-full md:h-9 md:w-32 md:rounded-(--radius-control)" />
        </div>
      )}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <PageLayout width="wide" role="status">
      <span className="sr-only">Loading overview</span>
      <div className="page-stack" aria-hidden>
        <PageHeaderSkeleton />
        <MetricStrip
          metrics={[
            {
              label: "Total received",
              value: undefined,
            },
            {
              label: "Receipts",
              value: undefined,
            },
            {
              label: "Senders",
              value: undefined,
            },
          ]}
        />
        <Card style={NO_CARD_SPACING}>
          <div className="flex flex-wrap gap-(--space-inline) border-b p-(--surface-padding)">
            <Skeleton className="h-(--control-h) min-w-32 flex-1" />
            <Skeleton className="h-(--control-h) w-40 max-w-full rounded-full" />
          </div>
          <div className="flex gap-(--space-grid) overflow-hidden p-(--surface-padding)">
            {[0, 1, 2].map((column) => (
              <div
                key={column}
                className="min-w-60 flex-1 space-y-3 rounded-(--radius-surface) bg-muted p-(--surface-padding)"
              >
                <Skeleton className="h-4 w-28 max-w-full" />
                {[0, 1].map((row) => (
                  <div
                    key={row}
                    className="space-y-3 rounded-(--radius-inner) border bg-card p-(--surface-padding)"
                  >
                    <Skeleton className="h-4 w-32 max-w-full" />
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-24 max-w-full" />
                    <Skeleton className="h-(--control-h-sm) w-20" />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </PageLayout>
  );
}

/** One device row, shared with the devices panel's own loading state. */
export function DeviceRowSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="device-session-skeleton" aria-hidden>
      <div className="device-identity">
        <Skeleton className="size-10 shrink-0 rounded-(--radius-control)" />
        <div className="device-identity-copy space-y-2">
          <Skeleton className="h-4 w-36 max-w-full" />
          <Skeleton className="h-3 w-28 max-w-full" />
        </div>
      </div>
      <Skeleton className="device-skeleton-activity h-3 w-20" />
      {action ? <Skeleton className="h-(--control-h-sm) w-20" /> : <span />}
    </div>
  );
}

function DevicesSkeleton() {
  return (
    <PageLayout width="compact">
      <PageHeaderSkeleton />
      <Card style={NO_CARD_SPACING}>
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="size-5 rounded-full" />
          </div>
        </div>
        <div>
          {Array.from({ length: 3 }).map((_, i) => (
            <DeviceRowSkeleton key={i} action={i > 0} />
          ))}
        </div>
      </Card>
    </PageLayout>
  );
}

function SettingsSkeleton() {
  return (
    <PageLayout width="compact" role="status" aria-label="Loading Settings">
      <PageHeaderSkeleton action={false} />
      <Skeleton
        aria-hidden
        className="h-(--control-h) w-full rounded-(--radius-full)"
      />
      <div className="settings-nav-list" aria-hidden>
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="settings-nav-item">
            <Skeleton className="size-6 shrink-0 rounded-(--radius-control)" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-full max-w-56" />
            </div>
          </div>
        ))}
      </div>
    </PageLayout>
  );
}

/** One raw-entry row, shared with the raw material page's loading state. */
export function RawEntryRowSkeleton() {
  return (
    <div className="flex min-h-16 items-center gap-4 border-b border-border px-4 py-4 last:border-b-0">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 max-w-full w-52" />
      </div>
      <Skeleton className="hidden h-4 w-20 md:block" />
      <Skeleton className="hidden h-4 w-20 lg:block" />
      <Skeleton className="h-4 w-16 shrink-0" />
      <Skeleton className="hidden size-8 shrink-0 md:block" />
    </div>
  );
}

/** One Recycle bin row, shared with the bin page's loading state. */
export function RecycleItemRowSkeleton() {
  return (
    <div className="flex min-h-10 items-center gap-3 border-b border-border px-4 py-2.5 last:border-b-0">
      <Skeleton className="size-10 shrink-0 rounded-(--radius-control)" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-3 max-w-full w-56" />
        <Skeleton className="h-3 w-40" />
      </div>
      <Skeleton className="h-11 w-24 shrink-0 rounded-(--radius-control) md:h-8 touch-44" />
    </div>
  );
}

function RawMaterialSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading raw material">
      <PageHeaderSkeleton />
      <div aria-hidden>
        <MetricStrip
          metrics={[
            {
              label: "Net received",
              value: undefined,
              detail: "Across these entries",
            },
            {
              label: "Receipts",
              value: undefined,
              detail: "This company's register",
            },
            {
              label: "Suppliers",
              value: undefined,
              detail: "Across these entries",
            },
          ]}
        />
      </div>
      <Card style={NO_CARD_SPACING}>
        <RegisterToolbarSkeleton />
        {Array.from({ length: 5 }).map((_, i) => (
          <RawEntryRowSkeleton key={i} />
        ))}
      </Card>
    </PageLayout>
  );
}

function RecycleBinSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading recycle bin">
      <PageHeaderSkeleton action={false} />
      <Skeleton className="h-14 w-full" />
      <Card style={NO_CARD_SPACING}>
        <RegisterToolbarSkeleton />
        {Array.from({ length: 3 }).map((_, i) => (
          <RecycleItemRowSkeleton key={i} />
        ))}
      </Card>
    </PageLayout>
  );
}

/* Standalone routes (outside the shell) ------------------------------------ */

export function AuthSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-4 md:p-5 xl:p-6">
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-11 rounded-(--radius-control)" />
        <Skeleton className="h-5 w-44" />
      </div>
      <Card
        style={NO_CARD_SPACING}
        className="w-full max-w-md md:max-w-[40rem]"
      >
        <div className="p-4 md:p-5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-2 h-3 w-64" />
          <div className="mt-6 space-y-4">
            <Skeleton className="h-11 w-full rounded-(--radius-control) md:hidden touch-44" />
            <Skeleton className="h-8 w-full rounded-(--radius-control) touch-44" />
            <Skeleton className="h-11 w-full rounded-(--radius-control) md:h-8 touch-44" />
          </div>
        </div>
      </Card>
    </div>
  );
}

export function ScanApproveSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col p-4 md:p-5 xl:p-6">
      <div className="mx-auto flex w-full max-w-sm flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-11 rounded-(--radius-control)" />
          <Skeleton className="h-5 w-44" />
        </div>
        <Skeleton className="h-11 w-24 rounded-(--radius-control) md:h-8 touch-44" />
      </div>
      <div className="flex flex-1 items-center justify-center py-6">
        <Card style={NO_CARD_SPACING} className="w-full max-w-sm">
          <div className="space-y-4 p-4">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-16 w-full rounded-(--radius-surface)" />
            <Skeleton className="h-11 w-full rounded-(--radius-control) md:h-8 touch-44" />
          </div>
        </Card>
      </div>
    </div>
  );
}

/** The public download page (download.tsx): lockup line, title + status,
 *  the recommended card, then the compact list card. Mirrors the page's own
 *  gutter so the chunk load never shifts the column. */
export function DownloadSkeleton() {
  return (
    <main className="min-h-dvh bg-background px-4 py-10 md:px-5 xl:px-6">
      <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-11 rounded-(--radius-control)" />
            <Skeleton className="h-5 w-44" />
          </div>
          <Skeleton className="size-8 rounded-(--radius-control) touch-44" />
        </div>

        <div className="space-y-2">
          <Skeleton className="h-8 max-w-full w-56" />
          <Skeleton className="mt-1 h-3 w-36" />
        </div>

        <div className="flex flex-col gap-4">
          <section className="space-y-3">
            <Skeleton className="h-4 w-44" />
            <Card style={NO_CARD_SPACING}>
              <div className="flex flex-col gap-4 p-4 md:flex-row md:items-center">
                <Skeleton className="size-10 shrink-0 rounded-(--radius-control)" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-40" />
                </div>
                <Skeleton className="h-11 w-36 shrink-0 rounded-(--radius-control) md:h-8 touch-44" />
              </div>
            </Card>
          </section>

          <section className="space-y-3">
            <Skeleton className="h-4 w-32" />
            <Card style={NO_CARD_SPACING}>
              <ul className="divide-y divide-border">
                {Array.from({ length: 4 }).map((_, i) => (
                  <li
                    key={i}
                    className="flex min-h-12 items-center gap-3 px-4 py-2"
                  >
                    <Skeleton className="size-10 shrink-0 rounded-(--radius-control)" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <Skeleton className="h-4 w-28" />
                      <Skeleton className="h-3 w-36" />
                    </div>
                    <Skeleton className="h-11 w-24 shrink-0 rounded-(--radius-control) md:h-8 touch-44" />
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        </div>
      </div>
    </main>
  );
}

/* Route mapping ------------------------------------------------------------ */

/**
 * The shell's screens — the one route set App.tsx's router and the skeleton
 * map below are typed against. A new route fails typecheck until
 * `SHELL_SKELETONS` has its skeleton, so no shell screen can ship without one.
 */
export const SHELL_ROUTES = [
  "/",
  "/devices",
  "/raw-material",
  "/send-to-job-worker",
  "/receive-from-job-worker",
  "/recycle-bin",
  "/settings",
  "/masters",
] as const;

export type ShellRoute = (typeof SHELL_ROUTES)[number];

const SHELL_SKELETONS: Record<ShellRoute, React.ReactNode> = {
  "/": <HomeSkeleton />,
  "/devices": <DevicesSkeleton />,
  "/raw-material": <RawMaterialSkeleton />,
  "/send-to-job-worker": <JobWorkSkeleton />,
  "/receive-from-job-worker": <JobWorkSkeleton />,
  "/recycle-bin": <RecycleBinSkeleton />,
  "/settings": <SettingsSkeleton />,
  "/masters": <MastersSkeleton />,
};

export function JobWorkSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading job work">
      <PageHeaderSkeleton />
      <div aria-hidden>
        <RegisterToolbarSkeleton />
        {[0, 1, 2].map((i) => (
          <RawEntryRowSkeleton key={i} />
        ))}
      </div>
    </PageLayout>
  );
}

export function MastersSkeleton() {
  return (
    <PageLayout role="status" aria-label="Loading Masters">
      <PageHeaderSkeleton />
      <div className="flex flex-wrap gap-2" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton
            key={i}
            className="h-(--control-h) w-28 rounded-(--radius-full)"
          />
        ))}
      </div>
      <div
        className="ui-register overflow-hidden rounded-(--radius-surface) border border-border bg-card"
        aria-hidden
      >
        <RegisterToolbarSkeleton />
        {[0, 1, 2, 3].map((i) => (
          <RawEntryRowSkeleton key={i} />
        ))}
      </div>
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
