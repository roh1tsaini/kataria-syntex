import { Skeleton } from "@/ui/components/motion";
import { Card, CardContent, CardHeader } from "@/ui/components/ui/card";
import "@/ui/styles/signed-out.css";

/** The public pages' brand row: the app mark, its name, the appearance control. */
function PublicHeaderSkeleton() {
  return (
    <header className="public-page-header" aria-hidden>
      <div className="flex min-w-0 items-center gap-(--surface-padding)">
        <Skeleton shape="control" className="size-11 shrink-0" />
        <Skeleton className="h-5 w-40 max-w-full" />
      </div>
      <Skeleton shape="circle" className="size-(--control-h) shrink-0" />
    </header>
  );
}

export function AuthSkeleton() {
  return (
    <main className="auth-page" role="status" aria-label="Loading sign-in">
      <PublicHeaderSkeleton />
      <div className="auth-body" aria-hidden>
        <div className="auth-frame">
          <Card className="auth-card">
            <CardHeader>
              <Skeleton className="auth-title h-[1lh] w-36 leading-snug" />
              <Skeleton className="h-[1lh] w-64 max-w-full" />
            </CardHeader>
            <CardContent>
              {/* The card body mirrors the page's own first frame while the
               * sign-in settings load: the waiting line, then the footer with
               * the step switch. */}
              <div className="flex flex-col gap-4">
                <div className="flex flex-col items-center justify-center gap-3 py-6 text-center">
                  <Skeleton shape="circle" className="size-5" />
                  <Skeleton className="h-[1lh] w-48 max-w-full" />
                </div>
                <div className="flex flex-col gap-2 border-t border-border pt-4">
                  <Skeleton
                    shape="pill"
                    className="h-(--control-h) w-36 max-w-full"
                  />
                </div>
              </div>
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
        <div className="flex min-w-0 items-center gap-2">
          {/* The real header leads with the Go home circle before the brand. */}
          <Skeleton shape="circle" className="size-(--control-h) shrink-0" />
          <div className="flex min-w-0 items-center gap-(--surface-padding)">
            <Skeleton shape="control" className="size-11 shrink-0" />
            <Skeleton className="h-5 w-40 max-w-full" />
          </div>
        </div>
        <Skeleton shape="circle" className="size-(--control-h) shrink-0" />
      </header>
      <div className="auth-body" aria-hidden>
        <div className="approval-frame">
          <Card className="auth-card">
            <CardHeader>
              <Skeleton shape="circle" className="size-8" />
              <Skeleton className="auth-title mt-4 h-[1lh] w-44 leading-snug" />
              <Skeleton className="h-[1lh] w-full max-w-72" />
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {/* The waiting approval names the request's own facts, which the
               * loaded page also holds with placeholder values while the QR
               * info loads. */}
              <dl className="approval-details">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Claims to be</dt>
                  <dd className="font-medium text-foreground">
                    <Skeleton className="h-3 w-28 max-w-full" />
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Signs in as</dt>
                  <dd className="font-medium text-foreground">
                    <Skeleton className="h-3 w-20 max-w-full" />
                  </dd>
                </div>
              </dl>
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
      <PublicHeaderSkeleton />
      <div className="download-content" aria-hidden>
        <div className="download-heading">
          <div className="min-w-0 space-y-3">
            {/* The heading holds the title and the version line, one line
             * each, like the loaded page's own heading. */}
            <Skeleton className="h-10 w-56 max-w-full" />
            <Skeleton className="h-4 w-36 max-w-full" />
          </div>
          <Skeleton
            shape="pill"
            className="h-(--control-h-lg) w-40 max-md:w-full"
          />
        </div>
        {/* One section per platform in the page's declared order — macOS
         * one build, Windows and Linux two each, Android one APK — with
         * each row's action pill sized like the waiting download button. */}
        <div className="download-grid">
          {[1, 2, 2, 1].map((targets, platform) => (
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
                    <Skeleton
                      shape="pill"
                      className="h-(--control-h-sm) min-h-(--touch-min) w-24 shrink-0"
                    />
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
