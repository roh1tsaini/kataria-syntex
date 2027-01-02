/**
 * Users: who can sign in and what each person may see. Managers only; the list
 * holds exactly the people this manager may change.
 */
import {
  UserDetailsSkeleton,
  UserFormSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, UserRoundX, Users } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { canManageUser, USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import type { ManagedUser } from "@kataria-syntex/shared/users";
import { registerAccountKey } from "@/lib/query";
import { usersQuery } from "@/lib/users-queries";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterToolbar,
  SortableHeading,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterColumns,
  RegisterRowsSkeleton,
  registerTableStyle,
} from "@/ui/components/register-loading";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { UserDetailsPage } from "@/ui/components/users/user-details";
import { UserFormPage } from "@/ui/components/users/user-form";
import { useUserActions } from "@/ui/components/users/use-user-actions";
import {
  lastSeenText,
  USER_STATUS,
  userContact,
} from "@/ui/components/users/user-text";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { WorkPage } from "@/ui/components/work-page";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { foldSearch } from "@kataria-syntex/shared/format";
import { phoneSearchTerm, readPhone } from "@kataria-syntex/shared/phone";
import { USER_NOUN } from "@/ui/lib/register-nouns";
import {
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";
import "@/ui/styles/job-work.css";
import "@/ui/styles/users.css";

type Layer = { kind: "new" } | { kind: "view" | "edit"; id: string };

const userLayers = createWorkLayers<Layer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(view|edit):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    return { kind: match[1] === "view" ? "view" : "edit", id: match[2] };
  },
  (layer) => (layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`),
);

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Name: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Name: Z to A", sort: { key: "name", direction: "desc" } },
];

type RowProps = {
  users: readonly ManagedUser[];
  actionsFor: (user: ManagedUser) => RegisterAction[];
  onOpen: (user: ManagedUser) => void;
};

function StatusBadge({ user }: { user: ManagedUser }) {
  const status = USER_STATUS[user.status];
  return <Badge variant={status.badge}>{status.label}</Badge>;
}

function UserCards({ users, actionsFor, onOpen }: RowProps) {
  return (
    <ul className="receipt-cards">
      {users.map((user, index) => (
        <li
          key={user.id}
          className="receipt-card"
          data-index={index}
          data-last={index === users.length - 1 ? "" : undefined}
        >
          <RegisterCardHeader>
            <button
              type="button"
              className="receipt-title text-left"
              onClick={() => onOpen(user)}
            >
              {user.name}
            </button>
          </RegisterCardHeader>
          <RegisterCardFacts
            facts={[
              USER_ROLE_LABELS[user.role],
              userContact(user),
              lastSeenText(user.lastSeenAt),
            ]}
          />
          <RegisterCardActions status={<StatusBadge user={user} />}>
            <RegisterActions record={user.name} actions={actionsFor(user)} />
          </RegisterCardActions>
        </li>
      ))}
    </ul>
  );
}

function UserTable({
  users,
  actionsFor,
  onOpen,
  sort,
  onSortChange,
}: RowProps & {
  sort: RegisterSort<"name">;
  onSortChange: (next: RegisterSort<"name">) => void;
}) {
  return (
    <RegisterTable label="Users">
      <table className="data-table" style={registerTableStyle("users")}>
        <caption className="sr-only">Users</caption>
        <RegisterColumns kind="users" />
        <thead>
          <tr>
            <SortableHeading
              column="name"
              sort={sort}
              onSortChange={onSortChange}
            >
              Name
            </SortableHeading>
            <th scope="col">Role</th>
            <th scope="col">Phone or email</th>
            <th scope="col">Status</th>
            <th scope="col">Last seen</th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr key={user.id} data-opens-record="">
              <td>
                <button
                  type="button"
                  className="record-link text-left"
                  onClick={() => onOpen(user)}
                >
                  {user.name}
                </button>
              </td>
              <td>{USER_ROLE_LABELS[user.role]}</td>
              <td className="wrap-anywhere">{userContact(user)}</td>
              <td>
                <StatusBadge user={user} />
              </td>
              <td className="text-muted-foreground">
                {lastSeenText(user.lastSeenAt)}
              </td>
              <td className="register-col-actions" data-actions="">
                <div className="register-row-actions">
                  <RegisterActions
                    record={user.name}
                    actions={actionsFor(user)}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </RegisterTable>
  );
}

export function UsersPage() {
  const me = useAuth((state) => state.user);
  const account = registerAccountKey(me);
  const query = useQuery({
    ...usersQuery(account),
    enabled: account !== null,
  });
  // Only people this manager may change: never another admin for an admin,
  // never the developer and never themselves.
  const people = useMemo(
    () =>
      me ? query.data?.filter((user) => canManageUser(me, user)) : undefined,
    [me, query.data],
  );
  const [search, setSearch] = useRestartState("/users:search", "");
  const [sort, setSort] = useRestartState<RegisterSort<"name">>(
    "/users:sort",
    SORTS[0].sort,
  );
  const users = useMemo(() => {
    const words = foldSearch(search.trim()).split(/\s+/).filter(Boolean);
    const digits = phoneSearchTerm(search);
    const list = (people ?? []).filter((user) => {
      if (digits && user.phone && readPhone(user.phone).digits.includes(digits))
        return true;
      const text = foldSearch(`${user.name} ${userContact(user)}`);
      return words.every((word) => text.includes(word));
    });
    const direction = sort.direction === "asc" ? 1 : -1;
    return list.sort((a, b) => direction * a.name.localeCompare(b.name));
  }, [people, search, sort]);
  const phone = useFormFactor();
  const wide = useWideLayout();

  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => userLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(userLayers, setParams);
  // Set by the row's Devices action, so the page it opens starts there.
  const [devicesFor, setDevicesFor] = useState<string | null>(null);

  const open = useCallback(
    (user: ManagedUser) => {
      setDevicesFor(null);
      appendLayer({ kind: "view", id: user.id });
    },
    [appendLayer],
  );
  const openDevices = useCallback(
    (user: ManagedUser) => {
      setDevicesFor(user.id);
      appendLayer({ kind: "view", id: user.id });
    },
    [appendLayer],
  );
  const openEdit = useCallback(
    (user: ManagedUser) => appendLayer({ kind: "edit", id: user.id }),
    [appendLayer],
  );
  const actions = useUserActions({ onEdit: openEdit, onDevices: openDevices });
  const add = () => appendLayer({ kind: "new" });
  const addAction = (
    <PagePrimaryAction
      onClick={add}
      icon={<Plus aria-hidden />}
      label="Add user"
    />
  );
  const total = people?.length;

  return (
    <>
      <WorkLayerStack
        layers={layers.map((layer, index) => {
          const back = () => closeLayers(index);
          const user =
            layer.kind === "new"
              ? null
              : (people?.find((item) => item.id === layer.id) ?? null);
          return {
            key: layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`,
            content: (
              <>
                {layer.kind === "new" ? (
                  <UserFormPage user={null} onBack={back} onSaved={back} />
                ) : !user ? (
                  !query.data && !query.isError ? (
                    layer.kind === "edit" ? (
                      <UserFormSkeleton editing onBack={back} />
                    ) : (
                      <UserDetailsSkeleton onBack={back} />
                    )
                  ) : (
                    <WorkPage
                      id="user-missing"
                      width="compact"
                      title="User"
                      onBack={back}
                    >
                      {query.isError ? (
                        <LoadErrorNotice
                          message={friendlyError(
                            query.error,
                            "Could not load this user.",
                          )}
                          busy={query.isFetching}
                          onRetry={() => void query.refetch()}
                        />
                      ) : (
                        <Empty>
                          <EmptyHeader>
                            <EmptyMedia variant="icon">
                              <UserRoundX aria-hidden />
                            </EmptyMedia>
                            <EmptyTitle>User not found</EmptyTitle>
                          </EmptyHeader>
                          <EmptyContent>
                            <Button variant="outline" onClick={back}>
                              Back to users
                            </Button>
                          </EmptyContent>
                        </Empty>
                      )}
                    </WorkPage>
                  )
                ) : layer.kind === "view" ? (
                  <UserDetailsPage
                    user={user}
                    actions={actions}
                    focusDevices={devicesFor === user.id}
                    onBack={back}
                    onEdit={() => openEdit(user)}
                  />
                ) : (
                  <UserFormPage user={user} onBack={back} onSaved={back} />
                )}
              </>
            ),
          };
        })}
      >
        <PageLayout>
          <PageHeader title="Users" action={wide ? undefined : addAction} />
          <section className="register-section">
            <RegisterToolbar
              title="Users"
              criteriaKey={`${search}|${sort.direction}`}
              loading={!query.data && !query.isError}
              error={query.isError && !query.data}
              count={query.data ? users.length : undefined}
              total={query.data ? total : undefined}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search users"
              placeholder="Search name, phone or email"
              sort={sort}
              sortOptions={SORTS}
              onSortChange={setSort}
              filters={[]}
              onClearFilters={() => undefined}
              onClearAll={() => setSearch("")}
              actions={wide ? addAction : undefined}
              noun={USER_NOUN}
            />
            {query.isError && query.data && (
              <LoadErrorNotice
                message={friendlyError(query.error)}
                busy={query.isFetching}
                onRetry={() => void query.refetch()}
              />
            )}
            <RegisterCard>
              {query.isError && !query.data ? (
                <div className="m-3 md:m-4">
                  <LoadErrorNotice
                    message={friendlyError(
                      query.error,
                      "Could not load the users.",
                    )}
                    busy={query.isFetching}
                    onRetry={() => void query.refetch()}
                  />
                </div>
              ) : !query.data ? (
                <RegisterRowsSkeleton
                  kind="users"
                  list="Users"
                  label="Loading users…"
                />
              ) : total === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Users aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>No users yet</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : users.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : phone ? (
                <UserCards
                  users={users}
                  actionsFor={actions.actionsFor}
                  onOpen={open}
                />
              ) : (
                <UserTable
                  users={users}
                  actionsFor={actions.actionsFor}
                  onOpen={open}
                  sort={sort}
                  onSortChange={setSort}
                />
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </WorkLayerStack>
      {actions.dialogs}
    </>
  );
}
