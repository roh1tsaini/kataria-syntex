import { useRef } from "react";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { Skeleton } from "@/ui/components/motion";
import type { RegisterKind } from "@/ui/components/register-loading";
import { useRegisterLayout } from "@/ui/hooks/use-register-layout";
import "./register-board.css";

/**
 * Loaded board column counts per kind. Registers whose board is filtered at
 * run time (permissions, missing balances) pass `columns` instead, so the
 * skeleton paints exactly what will replace it.
 */
const BOARD_COLUMN_COUNT: Partial<Record<RegisterKind, number>> = {
  orders: 4,
  overview: 4,
  sends: 2,
};

const DEFAULT_BOARD_COLUMNS = 3;

export function RegisterBoardSkeleton({
  kind,
  phone,
  columns,
}: {
  kind: RegisterKind;
  phone: boolean;
  /**
   * Exact visible column count when the caller knows it, such as a
   * permission-filtered overview board. Overrides the per-kind default.
   */
  columns?: number;
}) {
  const count = columns ?? BOARD_COLUMN_COUNT[kind] ?? DEFAULT_BOARD_COLUMNS;
  const boardColumns = Array.from({ length: count }, (_, index) => index);
  // The register around a loading board drops its frame exactly as it does
  // around the loaded board, so the same attribute states it here.
  const rootRef = useRef<HTMLDivElement>(null);
  // The loading tab row wears the same fade as the loaded one, so it states
  // its own fitted state on the phone layout.
  const tabsRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(tabsRef);
  useRegisterLayout(rootRef, "board");
  return phone ? (
    <div aria-hidden ref={rootRef}>
      <div
        ref={tabsRef}
        className="section-chips register-board-tabs scroll-edge-fade-x"
      >
        {boardColumns.map((tab) => (
          <Skeleton
            key={tab}
            shape="pill"
            className="h-(--touch-min) w-24 shrink-0"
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
                    <Skeleton className="h-5 w-16" />
                    <Skeleton
                      shape="pill"
                      className="ms-auto h-(--touch-min) w-20"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  ) : (
    <div ref={rootRef} className="register-loading-board" aria-hidden>
      {boardColumns.map((column) => (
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
                    <Skeleton className="h-5 w-16" />
                    <Skeleton
                      shape="pill"
                      className="ms-auto h-(--board-action-h) w-16"
                    />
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
