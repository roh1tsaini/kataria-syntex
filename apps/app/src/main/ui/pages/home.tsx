/**
 * Home: three calm lists showing what needs action next (Not sent, With job
 * workers, Ready to deliver), earliest due date first, with one next action
 * per row and a See all link.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Building2, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { listJobWorkLots } from "@kataria-syntex/app-core/job-work-flow";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { homeLaneQuery } from "@/lib/job-work-flow-queries";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { useMarkReturned } from "@/ui/components/job-lots/return-sheet";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  ProcessOverview,
  type HomeLaneData,
} from "@/ui/components/process-overview";
import { RegisterCard } from "@/ui/components/register-card";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

export function HomePage() {
  const user = useAuth((state) => state.user);
  const accountKey = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const loaded = useMasters((state) => state.loaded);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const navigate = useNavigate();

  const [masterError, setMasterError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [returningRowId, setReturningRowId] = useState<string | null>(null);
  const quickReturn = useMarkReturned(companyId ?? "");

  useEffect(() => {
    let live = true;
    setMasterError(null);
    void useMasters
      .getState()
      .load()
      .catch((failure: unknown) => {
        if (live) {
          setMasterError(
            friendlyError(failure, "Could not load your companies."),
          );
        }
      });
    return () => {
      live = false;
    };
  }, [user?.id, tick]);

  const enabled = Boolean(user?.id && companyId && companiesLoaded);
  const activeCompany = companyId ?? "";

  const toSendQuery = useInfiniteQuery({
    ...homeLaneQuery(accountKey, activeCompany, "to_send"),
    enabled,
  });
  const atWorkerQuery = useInfiniteQuery({
    ...homeLaneQuery(accountKey, activeCompany, "at_worker"),
    enabled,
  });
  const readyQuery = useInfiniteQuery({
    ...homeLaneQuery(accountKey, activeCompany, "ready"),
    enabled,
  });

  const handleMarkReturned = useCallback(
    async (row: OrderRowItem) => {
      if (!companyId || returningRowId) return;
      setReturningRowId(row.id);
      try {
        const res = await listJobWorkLots({
          company: companyId,
          orderLine: row.id,
          state: "out",
          unassigned: false,
        });
        const lotIds = res.lots
          .filter((lot) => lot.state !== "returned")
          .map((lot) => lot.id);
        if (!lotIds.length) {
          navigate("/job-work");
          return;
        }
        await quickReturn.markReturned(lotIds, {
          label:
            lotIds.length === 1 && res.lots[0]?.lotNo
              ? `Lot ${res.lots[0].lotNo}`
              : undefined,
        });
      } catch (error) {
        toast.error("Could not mark returned", {
          description: friendlyError(error),
        });
      } finally {
        setReturningRowId(null);
      }
    },
    [companyId, returningRowId, navigate, quickReturn],
  );

  const lanes = useMemo<readonly HomeLaneData[]>(
    () => [
      {
        id: "to_send",
        title: "Not sent",
        count: toSendQuery.data?.pages[0]?.summary.toSendCount ?? 0,
        rows: toSendQuery.data?.pages[0]?.rows ?? [],
        loading: toSendQuery.isPending && !toSendQuery.data,
        error: toSendQuery.isError
          ? friendlyError(toSendQuery.error, "Could not load rows to send.")
          : null,
        onRetry: () => void toSendQuery.refetch(),
        seeAllTo: "/orders?needs=to_send",
        emptyText: "Nothing waiting to send.",
      },
      {
        id: "at_worker",
        title: "With job workers",
        count: atWorkerQuery.data?.pages[0]?.summary.atWorkerCount ?? 0,
        rows: atWorkerQuery.data?.pages[0]?.rows ?? [],
        loading: atWorkerQuery.isPending && !atWorkerQuery.data,
        error: atWorkerQuery.isError
          ? friendlyError(
              atWorkerQuery.error,
              "Could not load rows with job workers.",
            )
          : null,
        onRetry: () => void atWorkerQuery.refetch(),
        seeAllTo: "/job-work",
        emptyText: "Nothing with job workers.",
      },
      {
        id: "ready",
        title: "Ready to deliver",
        count: readyQuery.data?.pages[0]?.summary.readyCount ?? 0,
        rows: readyQuery.data?.pages[0]?.rows ?? [],
        loading: readyQuery.isPending && !readyQuery.data,
        error: readyQuery.isError
          ? friendlyError(
              readyQuery.error,
              "Could not load rows ready to deliver.",
            )
          : null,
        onRetry: () => void readyQuery.refetch(),
        seeAllTo: "/orders?needs=ready",
        emptyText: "Nothing ready to deliver.",
      },
    ],
    [toSendQuery, atWorkerQuery, readyQuery],
  );

  const noCompany = loaded && companies.length === 0;

  return (
    <>
      <div className="work-page-host">
        <PageLayout width="wide">
          <PageHeader
            title="Home"
            action={
              noCompany && (
                <PagePrimaryAction
                  onClick={() =>
                    navigate("/masters?list=company&task=form&select=1")
                  }
                  icon={<Plus aria-hidden />}
                  label="Add company"
                />
              )
            }
          />
          {masterError && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTick((value) => value + 1)}
                >
                  Try again
                </Button>
              }
            >
              {masterError}
            </ScreenNotice>
          )}
          {noCompany ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                </EmptyHeader>
              </Empty>
            </RegisterCard>
          ) : !companyId ? (
            loaded && (
              <ScreenNotice tone="info">
                Choose a company to see what needs action.
              </ScreenNotice>
            )
          ) : (
            <ProcessOverview
              lanes={lanes}
              onMarkReturned={(row) => void handleMarkReturned(row)}
              returningRowId={returningRowId}
            />
          )}
        </PageLayout>
      </div>
      {quickReturn.sheet}
    </>
  );
}
