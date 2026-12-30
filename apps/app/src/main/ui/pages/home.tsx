/**
 * Home: three calm lists showing what needs action next (Not sent, With job
 * workers, Ready to deliver), earliest due date first, with one next action
 * per row and a See all link.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Building2, House, Lock, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { listJobWorkLots } from "@kataria-syntex/app-core/job-work-flow";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { ACCESS_AREAS, canView } from "@kataria-syntex/shared/access";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { homeLaneQuery } from "@/lib/job-work-flow-queries";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { HomeLanesSkeleton } from "@/ui/components/flow-skeletons";
import { useMarkReturned } from "@/ui/components/job-lots/return-sheet";
import { sectionsFor } from "@/ui/components/nav-config";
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
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

/** Home without Orders: one button for each page the person may open. */
function PageShortcuts() {
  const user = useAuth((state) => state.user);
  const pages = sectionsFor(user)
    .flatMap((section) => section.items)
    .filter((item) => item.to !== "/");
  return (
    <RegisterCard>
      <Empty className="register-empty">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <House aria-hidden />
          </EmptyMedia>
          <EmptyTitle>Your pages</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap justify-center gap-(--space-2)">
            {pages.map((item) => (
              <Button
                key={item.to}
                nativeButton={false}
                render={<Link to={item.to} />}
                variant="outline"
              >
                <item.icon aria-hidden />
                {item.label}
              </Button>
            ))}
          </div>
        </EmptyContent>
      </Empty>
    </RegisterCard>
  );
}

export function HomePage() {
  const user = useAuth((state) => state.user);
  const accountKey = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const navigate = useNavigate();

  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
  const masters = useAccess("masters");
  const manager = useIsManager();
  const noAccess = useAuth(
    ({ user: me }) =>
      me !== null && !ACCESS_AREAS.some((area) => canView(me, area)),
  );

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

  // Every lane is a list of order rows with their counts, which belong to
  // Orders. Each lane's one action needs Edit where that work happens.
  const enabled = Boolean(
    orders.view && user?.id && companyId && companiesLoaded,
  );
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
        canAct: jobWork.edit,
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
        canAct: jobWork.edit,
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
        seeAllTo: jobWork.view ? "/job-work" : "/orders?needs=at_worker",
        emptyText: "Nothing with job workers.",
      },
      {
        canAct: challans.edit,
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
    [
      toSendQuery,
      atWorkerQuery,
      readyQuery,
      jobWork.view,
      jobWork.edit,
      challans.edit,
    ],
  );

  const noCompany = companiesLoaded && companies.length === 0;

  return (
    <>
      <div className="work-page-host">
        <PageLayout width="wide">
          <PageHeader
            title="Home"
            action={
              noCompany &&
              manager && (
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
          {noAccess ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Lock aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Welcome, {user?.name}</EmptyTitle>
                  <EmptyDescription>
                    An admin needs to give you access. Ask them, then your pages
                    appear here.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </RegisterCard>
          ) : noCompany ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>
                    {manager ? "Add a company first" : "No company yet"}
                  </EmptyTitle>
                  {!manager && (
                    <EmptyDescription>
                      An admin needs to add a company.
                    </EmptyDescription>
                  )}
                </EmptyHeader>
              </Empty>
            </RegisterCard>
          ) : !orders.view ? (
            <PageShortcuts />
          ) : !companyId ? (
            companiesLoaded ? (
              <ScreenNotice tone="info">Choose a company first.</ScreenNotice>
            ) : (
              <HomeLanesSkeleton
                canAct={{
                  to_send: jobWork.edit,
                  at_worker: jobWork.edit,
                  ready: challans.edit,
                }}
                start={{
                  addParty: masters.edit,
                  addDenier: masters.edit,
                  makeOrder: orders.edit,
                }}
              />
            )
          ) : (
            <ProcessOverview
              lanes={lanes}
              start={{
                addParty: masters.edit,
                addDenier: masters.edit,
                makeOrder: orders.edit,
              }}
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
