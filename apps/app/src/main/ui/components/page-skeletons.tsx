import { type CSSProperties } from "react";

import { Skeleton } from "@/ui/components/motion";
import { RegisterFooterSkeleton } from "@/ui/components/register-card";
import { Card } from "@/ui/components/ui/card";
import { cn } from "@/ui/lib/cn";

/**
 * Route-level loading skeletons. One skeleton per screen, mirroring that
 * screen's real layout (design.md Section 3.1): the shell renders these inside its
 * existing page gutter while a route chunk loads, so chrome never flashes.
 */

/** Official Card geometry without its internal spacing: the skeleton rows own
 *  their own padding, so the card contributes surface, ring, and radius only. */
const NO_CARD_SPACING = { "--card-spacing": "0px" } as CSSProperties;

/** PageHeader shape: title + description left, action right. */
function PageHeaderSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        <Skeleton className="h-8 max-w-full w-56" />
        <Skeleton className="mt-1.5 h-3 max-w-full w-72" />
      </div>
      {action && (
        <div className="flex flex-wrap items-center gap-2 md:pb-1">
          <Skeleton className="h-11 w-32 rounded-4xl md:h-8 touch-44" />
        </div>
      )}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <>
      <PageHeaderSkeleton action={false} />
      <div className="mt-6 flex flex-col gap-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    </>
  );
}

/** One device row, shared with the devices panel's own loading state. */
export function DeviceRowSkeleton({
  padded = false,
  action = true,
}: {
  padded?: boolean;
  action?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex gap-3 border-b py-2.5 last:border-b-0",
        padded
          ? "items-start border-border px-4"
          : "items-center border-border",
      )}
    >
      <Skeleton className="size-10 shrink-0 rounded-xl" />
      <div className={cn("min-w-0 flex-1", padded && "space-y-2")}>
        <Skeleton className="h-4 w-40" />
        <Skeleton
          className={
            padded ? "h-3 max-w-full w-52" : "mt-1.5 h-3 max-w-full w-56"
          }
        />
      </div>
      {action && (
        <Skeleton className="size-11 shrink-0 rounded-4xl md:h-8 md:w-24 touch-44" />
      )}
    </div>
  );
}

function DevicesSkeleton() {
  return (
    <>
      <PageHeaderSkeleton />
      <Card style={NO_CARD_SPACING} className="mt-6">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="size-5 rounded-full" />
          </div>
        </div>
        <div>
          {Array.from({ length: 3 }).map((_, i) => (
            <DeviceRowSkeleton key={i} padded action={i > 0} />
          ))}
        </div>
      </Card>
    </>
  );
}

/** One raw-entry row, shared with the raw material page's loading state. */
export function RawEntryRowSkeleton() {
  return (
    <div className="flex min-h-10 items-center gap-3 border-b border-border px-4 py-2.5 last:border-b-0">
      <Skeleton className="size-10 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 max-w-full w-52" />
      </div>
      <Skeleton className="h-4 w-16 shrink-0" />
      <Skeleton className="size-11 shrink-0 rounded-full" />
      <Skeleton className="size-11 shrink-0 rounded-full" />
    </div>
  );
}

/** One Recycle bin row, shared with the bin page's loading state. */
export function RecycleItemRowSkeleton() {
  return (
    <div className="flex min-h-10 items-center gap-3 border-b border-border px-4 py-2.5 last:border-b-0">
      <Skeleton className="size-10 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-3 max-w-full w-56" />
        <Skeleton className="h-3 w-40" />
      </div>
      <Skeleton className="h-11 w-24 shrink-0 rounded-4xl md:h-8 touch-44" />
    </div>
  );
}

function RawMaterialSkeleton() {
  return (
    <>
      <PageHeaderSkeleton />
      <Card style={NO_CARD_SPACING} className="mt-6">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="size-5 rounded-full" />
          </div>
          <Skeleton className="h-3 w-20" />
        </div>
        {Array.from({ length: 5 }).map((_, i) => (
          <RawEntryRowSkeleton key={i} />
        ))}
        <RegisterFooterSkeleton />
      </Card>
    </>
  );
}

function RecycleBinSkeleton() {
  return (
    <>
      <PageHeaderSkeleton action={false} />
      <Card style={NO_CARD_SPACING} className="mt-6">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="size-5 rounded-full" />
          </div>
          <Skeleton className="h-3 w-24" />
        </div>
        {Array.from({ length: 3 }).map((_, i) => (
          <RecycleItemRowSkeleton key={i} />
        ))}
        <RegisterFooterSkeleton countOnly />
      </Card>
    </>
  );
}

/* Standalone routes (outside the shell) ------------------------------------ */

export function AuthSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-4 md:p-5 xl:p-6">
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-11 rounded-xl" />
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
            <Skeleton className="h-11 w-full rounded-4xl md:hidden touch-44" />
            <Skeleton className="h-8 w-full rounded-4xl touch-44" />
            <Skeleton className="h-11 w-full rounded-4xl md:h-8 touch-44" />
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
          <Skeleton className="size-11 rounded-xl" />
          <Skeleton className="h-5 w-44" />
        </div>
        <Skeleton className="h-11 w-24 rounded-4xl md:h-8 touch-44" />
      </div>
      <div className="flex flex-1 items-center justify-center py-6">
        <Card style={NO_CARD_SPACING} className="w-full max-w-sm">
          <div className="space-y-4 p-4">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-16 w-full rounded-2xl" />
            <Skeleton className="h-11 w-full rounded-4xl md:h-8 touch-44" />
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
            <Skeleton className="size-11 rounded-xl" />
            <Skeleton className="h-5 w-44" />
          </div>
          <Skeleton className="size-8 rounded-4xl touch-44" />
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
                <Skeleton className="size-10 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-40" />
                </div>
                <Skeleton className="h-11 w-36 shrink-0 rounded-4xl md:h-8 touch-44" />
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
                    <Skeleton className="size-10 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <Skeleton className="h-4 w-28" />
                      <Skeleton className="h-3 w-36" />
                    </div>
                    <Skeleton className="h-11 w-24 shrink-0 rounded-4xl md:h-8 touch-44" />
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
  "/recycle-bin",
] as const;

export type ShellRoute = (typeof SHELL_ROUTES)[number];

const SHELL_SKELETONS: Record<ShellRoute, React.ReactNode> = {
  "/": <HomeSkeleton />,
  "/devices": <DevicesSkeleton />,
  "/raw-material": <RawMaterialSkeleton />,
  "/recycle-bin": <RecycleBinSkeleton />,
};

/** `/devices/` resolves to the same screen as `/devices`; `/` stays `/`. */
function normalizePathname(pathname: string): string {
  const stripped = pathname.replace(/\/+$/, "");
  return stripped === "" ? "/" : stripped;
}

function isShellRoute(pathname: string): pathname is ShellRoute {
  return SHELL_ROUTES.some((route) => route === pathname);
}

/** Maps a shell pathname to the skeleton shaped like that screen (design.md
 * Section 3.1). Outside the shell route set (standalone route, 404) there is
 * no page to shape, so nothing renders. */
export function routeSkeleton(pathname: string): React.ReactNode {
  const normalized = normalizePathname(pathname);
  if (!isShellRoute(normalized)) return undefined;
  return SHELL_SKELETONS[normalized];
}
