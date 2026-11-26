import { Skeleton } from "@/ui/components/motion";
import { Card, CardContent, CardHeader } from "@/ui/components/ui/card";
import "@/ui/styles/signed-out.css";

export function AuthSkeleton() {
  return (
    <main className="auth-page" role="status" aria-label="Loading sign-in">
      <header className="public-page-header" aria-hidden>
        <div className="flex min-w-0 items-center gap-2.5">
          <Skeleton className="size-11 rounded-(--radius-control)" />
          <Skeleton className="h-5 w-40 max-w-full" />
        </div>
        <Skeleton className="size-11 rounded-full" />
      </header>
      <div className="auth-body" aria-hidden>
        <div className="auth-frame" data-step="signin">
          <Card className="auth-card">
            <CardHeader>
              <Skeleton className="h-9 w-36 max-w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-40 max-w-full" />
            </CardHeader>
            <CardContent className="space-y-4">
              <Skeleton className="h-4 w-40 max-w-full" />
              <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
              <Skeleton className="h-(--control-h-lg) w-full rounded-full" />
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}

export function ScanApproveSkeleton() {
  return (
    <main role="status" aria-label="Loading approval" className="approval-page">
      <header className="public-page-header" aria-hidden>
        <div className="flex min-w-0 items-center gap-2.5">
          <Skeleton className="size-11 rounded-(--radius-control)" />
          <Skeleton className="h-5 w-40 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="size-(--control-h) rounded-full" />
          <Skeleton className="size-(--control-h) rounded-full" />
        </div>
      </header>
      <div className="auth-body" aria-hidden>
        <div className="approval-frame">
          <Card className="auth-card">
            <CardHeader>
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="mt-4 h-8 w-44 max-w-full" />
              <Skeleton className="h-4 w-full" />
            </CardHeader>
            <CardContent className="space-y-4">
              <Skeleton className="h-16 w-full rounded-(--radius-surface)" />
              <Skeleton className="h-(--control-h-lg) w-full rounded-full" />
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}

/** Uses the download page's own header, width and platform grid. */
export function DownloadSkeleton() {
  return (
    <main
      className="download-page"
      role="status"
      aria-label="Loading downloads"
    >
      <header className="public-page-header" aria-hidden>
        <div className="flex min-w-0 items-center gap-2.5">
          <Skeleton className="size-11 rounded-(--radius-control)" />
          <Skeleton className="h-5 w-40 max-w-full" />
        </div>
        <Skeleton className="size-11 rounded-full" />
      </header>
      <div className="download-content" aria-hidden>
        <div className="download-heading">
          <div className="min-w-0 space-y-3">
            <Skeleton className="h-10 w-56 max-w-full" />
            <Skeleton className="h-4 w-80 max-w-full" />
            <Skeleton className="h-4 w-28 max-w-full" />
          </div>
          <Skeleton className="h-(--control-h-lg) w-40 max-md:w-full rounded-full" />
        </div>
        <div className="download-grid">
          {[2, 2, 1].map((targets, platform) => (
            <div key={platform} className="download-platform">
              <div className="flex items-center gap-3">
                <Skeleton className="size-6" />
                <Skeleton className="h-5 w-28 max-w-full" />
              </div>
              <ul>
                {Array.from({ length: targets }, (_, target) => (
                  <li key={target} className="download-target">
                    <div className="min-w-0 flex-1 space-y-2">
                      <Skeleton className="h-4 w-32 max-w-full" />
                    </div>
                    <Skeleton className="h-(--control-h) w-28 max-w-full rounded-full" />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
