import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BookOpen, History, Pencil, Plus, RefreshCw } from "lucide-react";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  friendlyError,
  useAuth,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import {
  MASTER_LISTS,
  masterKindSchema,
  masterSearchText,
  type MasterKind,
  type MasterRecord,
} from "@kataria-syntex/shared";
import { listMasterRecords } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { IconButton } from "@/ui/components/icon-button";
import { MasterFormDialog } from "@/ui/components/master-form";
import { MasterHistoryDialog } from "@/ui/components/master-history";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { RawEntryRowSkeleton } from "@/ui/components/page-skeletons";
import {
  RegisterCard,
  RegisterTable,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterPagination,
  RegisterToolbar,
  SortableHeading,
  useRegisterPagination,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import "@/ui/styles/masters.css";

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Name: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Name: Z to A", sort: { key: "name", direction: "desc" } },
];
const collator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

function details(
  record: MasterRecord,
  parties: ReturnType<typeof useMasters.getState>["parties"],
): string {
  switch (record.kind) {
    case "company":
      return (
        [record.mobile, record.gstin, record.address]
          .filter(Boolean)
          .join(" · ") || "Company details not filled in"
      );
    case "party":
      return (
        [
          record.tags.join(", "),
          record.mobile,
          record.locations.length
            ? `${record.locations.length} delivery location${record.locations.length === 1 ? "" : "s"}`
            : "",
          record.jobWorker?.capacityCones
            ? `${record.jobWorker.capacityCones} cones per dye batch`
            : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Party details not filled in"
      );
    case "color":
      return (
        [
          record.code,
          parties.find((party) => party.id === record.partyId)?.name,
          record.isDark ? "Dark color" : "",
          record.recipes.length
            ? `${record.recipes.length} recipe${record.recipes.length === 1 ? "" : "s"}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Color details not filled in"
      );
    case "tare_item":
      return [
        record.type,
        record.grams === null
          ? "Weight not filled in"
          : `${Number((record.grams / 1000).toPrecision(12))} kg per piece`,
        record.active ? "Active" : "Inactive",
      ].join(" · ");
    case "quality":
      return "Available in material entry pickers";
  }
}

export function MastersPage() {
  const [params] = useSearchParams();
  const parsed = masterKindSchema.safeParse(params.get("list"));
  const kind = parsed.success ? parsed.data : "company";
  return <MastersList key={kind} kind={kind} />;
}

function MastersList({ kind }: { kind: MasterKind }) {
  const accountId = useAuth((s) => s.user?.id);
  const list =
    MASTER_LISTS.find((item) => item.kind === kind) ?? MASTER_LISTS[0];
  const parties = useMasters((s) => s.parties);
  const acceptRecord = useMasters((s) => s.acceptRecord);
  const [records, setRecords] = useState<MasterRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<"name">>({
    key: "name",
    direction: "asc",
  });
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MasterRecord | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [historyRecord, setHistoryRecord] = useState<MasterRecord | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  useEffect(() => {
    let alive = true;
    setRefreshing(true);
    void Promise.all([
      listMasterRecords(kind),
      useMasters.getState().load(true),
    ])
      .then(([result]) => {
        if (alive) {
          setRecords(result.records);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(friendlyError(cause));
      })
      .finally(() => {
        if (alive) setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [kind, reload]);

  const filtered = useMemo(() => {
    const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return (records ?? [])
      .filter((record) => {
        const text = [...masterSearchText(record), details(record, parties)]
          .join(" ")
          .toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort(
        (a, b) =>
          (sort.direction === "asc" ? 1 : -1) *
            collator.compare(a.name, b.name) || a.id.localeCompare(b.id),
      );
  }, [records, search, sort, parties]);
  const pagination = useRegisterPagination(
    filtered,
    JSON.stringify([kind, search, sort]),
  );
  const startForm = (record: MasterRecord | null) => {
    setEditing(record);
    setFormKey((value) => value + 1);
    setFormOpen(true);
  };
  const saved = (record: MasterRecord) => {
    if (useAuth.getState().user?.id !== accountId) return;
    setRecords((current) => [
      ...(current ?? []).filter((row) => row.id !== record.id),
      record,
    ]);
    acceptRecord(record);
  };
  const history = (record: MasterRecord) => {
    setHistoryRecord(record);
    setHistoryOpen(true);
  };
  const addLabel = `Add ${list.singular}`;
  return (
    <PageLayout>
      <PageHeader
        title="Masters"
        description="Manage the details used in your stock entries."
        action={
          <Button
            shape="capsule"
            className="page-primary-action"
            disabled={refreshing || records === null}
            onClick={() => startForm(null)}
            aria-label={addLabel}
          >
            <Plus className="size-4" aria-hidden />
            <span>{addLabel}</span>
          </Button>
        }
      />
      <nav aria-label="Master lists">
        <SlidingChoiceGroup className="master-list-nav">
          {MASTER_LISTS.map((item) => (
            <Link
              key={item.kind}
              to={`/masters?list=${item.kind}`}
              aria-current={item.kind === kind ? "page" : undefined}
              data-choice-item=""
            >
              <SlidingChoiceIndicator
                active={item.kind === kind}
                className="border-primary bg-primary shadow-none"
              />
              <span>{item.label}</span>
            </Link>
          ))}
        </SlidingChoiceGroup>
      </nav>
      <div className="master-section-heading">
        <p className="text-sm text-muted-foreground">{list.description}</p>
        <IconButton
          variant="ghost"
          disabled={refreshing}
          aria-label="Refresh masters"
          title="Refresh"
          onClick={() => setReload((value) => value + 1)}
        >
          <RefreshCw className="size-4" aria-hidden />
        </IconButton>
      </div>
      {error && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => setReload((value) => value + 1)}
              disabled={refreshing}
            >
              Try again
            </Button>
          }
        >
          {error}
        </ScreenNotice>
      )}
      {!(error && records === null) && (
        <RegisterCard className="master-register">
          {records === null ? (
            <RegisterToolbarSkeleton />
          ) : (
            <RegisterToolbar
              title={list.label}
              count={filtered.length}
              total={records.length}
              search={search}
              onSearchChange={setSearch}
              searchLabel={`Search ${list.label.toLowerCase()}`}
              placeholder="Search names and details…"
              sort={sort}
              sortOptions={SORTS}
              onSortChange={setSort}
              filters={[]}
              onClearFilters={() => undefined}
              onClearAll={() => setSearch("")}
            />
          )}
          {records === null ? (
            <div
              role="status"
              aria-label={`Loading ${list.label.toLowerCase()}`}
            >
              {[0, 1, 2, 3].map((index) => (
                <RawEntryRowSkeleton key={index} />
              ))}
            </div>
          ) : records.length === 0 ? (
            <Empty className="m-3 border-0 md:m-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BookOpen aria-hidden />
                </EmptyMedia>
                <EmptyTitle>{list.emptyTitle}</EmptyTitle>
                <EmptyDescription>
                  Add a name now and fill in the other details when you have
                  them.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => startForm(null)}>
                  <Plus className="size-4" aria-hidden />
                  {addLabel}
                </Button>
              </EmptyContent>
            </Empty>
          ) : filtered.length === 0 ? (
            <RegisterNoMatches onClear={() => setSearch("")} />
          ) : (
            <>
              <RegisterTable label={`${list.label} records`}>
                <table className="data-table master-table">
                  <caption className="sr-only">{list.label}</caption>
                  <thead>
                    <tr>
                      <SortableHeading
                        column="name"
                        sort={sort}
                        onSortChange={setSort}
                      >
                        Name
                      </SortableHeading>
                      {kind !== "quality" && <th scope="col">Details</th>}
                      <th scope="col" className="text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagination.rows.map((record) => (
                      <tr key={record.id}>
                        <td>
                          <button
                            type="button"
                            className="record-link text-left"
                            onClick={() => startForm(record)}
                          >
                            {record.name}
                          </button>
                        </td>
                        {kind !== "quality" && (
                          <td className="text-sm text-muted-foreground">
                            {details(record, parties)}
                          </td>
                        )}
                        <td>
                          <div className="flex justify-end gap-1">
                            <IconButton
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Edit ${record.name}`}
                              title="Edit details"
                              onClick={() => startForm(record)}
                            >
                              <Pencil className="size-4" aria-hidden />
                            </IconButton>
                            <IconButton
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`History for ${record.name}`}
                              title="History"
                              onClick={() => history(record)}
                            >
                              <History className="size-4" aria-hidden />
                            </IconButton>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </RegisterTable>
              <ul className="receipt-cards">
                {pagination.rows.map((record) => (
                  <li key={record.id} className="receipt-card">
                    <button
                      type="button"
                      className="receipt-title text-left"
                      onClick={() => startForm(record)}
                    >
                      {record.name}
                    </button>
                    <p className="mt-2 text-sm break-words text-muted-foreground">
                      {details(record, parties)}
                    </p>
                    <div className="receipt-footer justify-end">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Edit ${record.name}`}
                        onClick={() => startForm(record)}
                      >
                        <Pencil className="size-4" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`History for ${record.name}`}
                        onClick={() => history(record)}
                      >
                        <History className="size-4" aria-hidden />
                        History
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <RegisterPagination pagination={pagination} />
            </>
          )}
        </RegisterCard>
      )}
      <MasterFormDialog
        key={formKey}
        kind={kind}
        editing={editing}
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={saved}
      />
      {historyRecord && (
        <MasterHistoryDialog
          key={historyRecord.id}
          record={historyRecord}
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          onRestored={saved}
        />
      )}
    </PageLayout>
  );
}
