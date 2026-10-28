import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  ChevronRight,
  ListChecks,
  MonitorSmartphone,
  PackageOpen,
  Plus,
  Settings,
  Trash2,
  Weight,
} from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core";
import { fmtDay, fmtKg, type RawEntry } from "@kataria-syntex/shared";
import { listRawEntries } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { RawMaterialFormDialog } from "@/ui/components/raw-material-form";
import { RegisterBar, RegisterCard } from "@/ui/components/register-card";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Skeleton } from "@/ui/components/motion";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { useOpenSettings } from "@/ui/hooks/use-settings-navigation";

export function HomePage() {
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const loaded = useMasters((state) => state.loaded);
  const addCompany = useMasters((state) => state.addCompany);
  const [result, setResult] = useState<{
    companyId: string | null;
    entries: RawEntry[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [companyOpen, setCompanyOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const openSettings = useOpenSettings();

  useEffect(() => {
    let current = true;
    setError(null);
    setResult(null);
    async function load() {
      try {
        await useMasters.getState().load();
        if (!current) return;
        if (!companyId) {
          if (!useMasters.getState().activeCompanyId)
            setResult({ companyId: null, entries: [] });
          return;
        }
        const response = await listRawEntries(companyId);
        if (current) setResult({ companyId, entries: response.entries });
      } catch (cause) {
        if (current)
          setError(friendlyError(cause, "Could not load your workspace."));
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [companyId, retry]);

  const entries = result?.companyId === companyId ? result?.entries : undefined;
  const company = companies.find((item) => item.id === companyId);
  const noCompany = loaded && companies.length === 0;
  const totalKg = entries?.reduce((sum, row) => sum + row.netKg, 0);
  const supplierCount = entries
    ? new Set(entries.map((entry) => entry.supplierId)).size
    : undefined;
  const createEntry = () => {
    if (noCompany) setCompanyOpen(true);
    else setFormOpen(true);
  };

  return (
    <PageLayout>
      <PageHeader
        title="Overview"
        description={
          company
            ? `Raw material received by ${company.name}.`
            : "Add your company to start recording incoming yarn."
        }
        action={
          loaded && (
            <Button
              shape="capsule"
              className="page-primary-action"
              onClick={createEntry}
              aria-label={noCompany ? "Add company" : "New entry"}
              title={noCompany ? "Add company" : "New entry"}
            >
              <Plus aria-hidden />
              <span>{noCompany ? "Add company" : "New entry"}</span>
            </Button>
          )
        }
      />

      {error ? (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              onClick={() => setRetry((value) => value + 1)}
            >
              Try again
            </Button>
          }
        >
          {error}
        </ScreenNotice>
      ) : (
        <>
          <MetricStrip
            label="Company raw material summary"
            metrics={[
              {
                label: "Total received",
                value: totalKg === undefined ? undefined : fmtKg(totalKg),
                unit: "kg",
                icon: Weight,
              },
              {
                label: "Receipts",
                value: entries?.length.toLocaleString("en-IN"),
                icon: ListChecks,
              },
              {
                label: "Suppliers",
                value: supplierCount?.toLocaleString("en-IN"),
                icon: Building2,
              },
            ]}
          />

          <div className="overview-grid">
            <RegisterCard>
              <RegisterBar
                title="Recent receipts"
                action={
                  <Button
                    render={<Link to="/raw-material" />}
                    nativeButton={false}
                    variant="ghost"
                    size="sm"
                  >
                    View all
                    <ArrowRight className="size-4" aria-hidden />
                  </Button>
                }
              />
              {entries === undefined ? (
                <div
                  className="space-y-5 p-5"
                  role="status"
                  aria-label="Loading recent receipts"
                >
                  {[0, 1, 2, 3].map((index) => (
                    <Skeleton key={index} className="h-12 w-full" />
                  ))}
                </div>
              ) : entries.length === 0 ? (
                <Empty className="border-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {noCompany ? (
                        <Building2 aria-hidden />
                      ) : (
                        <PackageOpen aria-hidden />
                      )}
                    </EmptyMedia>
                    <EmptyTitle>
                      {noCompany
                        ? "Start with your company"
                        : "No receipts yet"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {noCompany
                        ? "Keep each company's material records together."
                        : "Record the supplier, owner and weight when yarn arrives."}
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={createEntry}>
                      <Plus aria-hidden />
                      {noCompany ? "Add company" : "Add first entry"}
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <ul className="divide-y divide-border">
                  {entries.slice(0, 5).map((entry) => (
                    <li key={entry.id}>
                      <Link
                        to={`/raw-material?entry=${encodeURIComponent(entry.id)}`}
                        className="recent-row"
                        aria-label={`Open ${entry.supplierName}, ${fmtKg(entry.netKg)} kg`}
                      >
                        <span className="record-initial" aria-hidden>
                          {entry.supplierName.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">
                            {entry.supplierName}
                          </p>
                          <p className="recent-meta truncate">
                            {entry.lotNo
                              ? `Lot ${entry.lotNo}`
                              : "No lot number"}
                            {" · "}
                            {fmtDay(entry.date)}
                          </p>
                        </div>
                        <p className="recent-weight">
                          {fmtKg(entry.netKg)}
                          <small>kg</small>
                        </p>
                        <ChevronRight
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </RegisterCard>

            <section
              className="overview-tools"
              aria-labelledby="workspace-tools-title"
            >
              <h2 id="workspace-tools-title" className="overview-tools-title">
                Workspace
              </h2>
              <div className="overview-tools-list">
                {[
                  {
                    to: "/devices",
                    title: "Connected devices",
                    detail: "Review sign-ins and approve devices",
                    icon: MonitorSmartphone,
                  },
                  {
                    to: "/recycle-bin",
                    title: "Recycle bin",
                    detail: "Restore a deleted record",
                    icon: Trash2,
                  },
                ].map((item) => (
                  <Link key={item.to} to={item.to} className="workspace-link">
                    <item.icon className="size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="workspace-link-title">{item.title}</span>
                      <span className="workspace-link-detail">
                        {item.detail}
                      </span>
                    </span>
                    <ChevronRight
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                ))}
                <button
                  type="button"
                  onClick={openSettings}
                  className="workspace-link"
                >
                  <Settings className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="workspace-link-title">Settings</span>
                    <span className="workspace-link-detail">
                      Appearance, security and updates
                    </span>
                  </span>
                  <ChevronRight
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </button>
              </div>
            </section>
          </div>
        </>
      )}

      <RawMaterialFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={null}
        onSaved={() => setRetry((value) => value + 1)}
      />
      <ThinCreateDialog
        open={companyOpen}
        onOpenChange={setCompanyOpen}
        title="Add company"
        placeholder="Company name"
        onSubmit={async (name) => {
          await addCompany(name);
          setCompanyOpen(false);
        }}
      />
    </PageLayout>
  );
}
