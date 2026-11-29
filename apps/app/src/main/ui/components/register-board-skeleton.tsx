import { Skeleton } from "@/ui/components/motion";
import type { RegisterKind } from "@/ui/components/register-loading";
import "./register-board.css";

export function RegisterBoardSkeleton({
  kind,
  phone,
}: {
  kind: RegisterKind;
  phone: boolean;
}) {
  const columns =
    kind === "orders" || kind === "overview" ? [0, 1, 2, 3] : [0, 1, 2];
  return phone ? (
    <div aria-hidden>
      <div className="section-chips register-board-tabs">
        {columns.map((tab) => (
          <Skeleton
            key={tab}
            className="h-(--touch-min) w-24 shrink-0 rounded-full"
          />
        ))}
      </div>
      <div className="register-loading-board">
        <div className="register-board-column register-loading-column">
          {/* Home keeps its column heading for See all; every other phone
              board starts at the cards, as its loaded column does. */}
          {kind === "overview" && (
            <div className="register-board-heading">
              <div className="register-board-heading-main">
                <Skeleton className="h-[1lh] w-32 max-w-full" />
                <Skeleton className="h-4 w-6 shrink-0" />
              </div>
            </div>
          )}
          {[0, 1].map((row) => (
            <div key={row} className="register-board-item">
              <div className="register-board-card">
                <div className="register-board-record">
                  <Skeleton className="h-[1lh] w-36 max-w-full" />
                  <Skeleton className="h-3 w-24 max-w-full" />
                  <Skeleton className="mt-1 h-[1lh] w-28 max-w-full" />
                  <div className="register-board-foot">
                    <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
                    <Skeleton className="ms-auto h-(--touch-min) w-20 rounded-full" />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  ) : (
    <div className="register-loading-board" aria-hidden>
      {columns.map((column) => (
        <div
          key={column}
          className="register-board-column register-loading-column"
        >
          <div className="register-board-heading">
            <div className="register-board-heading-main">
              <Skeleton className="h-[1lh] w-32 max-w-full" />
              <Skeleton className="h-4 w-6 shrink-0" />
            </div>
          </div>
          {[0, 1].map((row) => (
            <div key={row} className="register-board-item">
              <div className="register-board-card">
                <div className="register-board-record">
                  <Skeleton className="h-[1lh] w-36 max-w-full" />
                  <Skeleton className="h-3 w-24 max-w-full" />
                  <Skeleton className="mt-1 h-[1lh] w-28 max-w-full" />
                  <div className="register-board-foot">
                    <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
                    <Skeleton className="ms-auto h-(--board-action-h) w-16 rounded-full" />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
