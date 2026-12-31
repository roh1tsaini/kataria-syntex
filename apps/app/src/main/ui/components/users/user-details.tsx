import { slashTitle } from "@/ui/components/heading-text";
import { useCallback } from "react";
import {
  Ban,
  Ellipsis,
  KeyRound,
  LockOpen,
  LogOut,
  PencilLine,
} from "lucide-react";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  USER_ROLE_LABELS,
} from "@kataria-syntex/shared/access";
import { formatPhone } from "@kataria-syntex/shared/phone";
import type { ManagedUser } from "@kataria-syntex/shared/users";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import { TextBar } from "@/ui/components/motion";
import { LoadingBadge } from "@/ui/components/register-loading";
import { DeviceRowsSkeleton } from "@/ui/components/settings-rows-skeleton";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  RecordFacts,
  RecordSection,
  RecordTable,
  type RecordColumn,
} from "@/ui/components/record-view";
import { WorkPage } from "@/ui/components/work-page";
import type { useUserActions } from "./use-user-actions";
import { UserDevices } from "./user-devices";
import { lastSeenText, USER_STATUS } from "./user-text";
import "@/ui/components/settings-group.css";

type AccessRow = { area: string; level: string; none: boolean };

const ACCESS_COLUMNS: readonly RecordColumn<AccessRow>[] = [
  { key: "area", label: "Area", phone: "lead", cell: (row) => row.area },
  {
    key: "level",
    label: "Level",
    phone: "tail",
    numeric: true,
    cell: (row) => (
      <span className={row.none ? "text-muted-foreground" : undefined}>
        {row.level}
      </span>
    ),
  },
];

const accessRows = (user: ManagedUser): AccessRow[] => [
  ...ACCESS_AREAS.map((area) => ({
    area: ACCESS_AREA_LABELS[area],
    level: ACCESS_LEVEL_LABELS[user.access[area]],
    none: user.access[area] === "hidden",
  })),
  {
    area: "Delete and restore",
    level: user.access.delete ? "Yes" : "No",
    none: !user.access.delete,
  },
];

export function UserDetailsPage({
  user,
  actions,
  focusDevices,
  onBack,
  onEdit,
}: {
  user: ManagedUser;
  actions: ReturnType<typeof useUserActions>;
  /** The row's Devices action opens the page at the devices list. */
  focusDevices: boolean;
  onBack: () => void;
  onEdit: () => void;
}) {
  const blocked = user.status === "disabled";
  const status = USER_STATUS[user.status];

  // The heading takes the caret as it mounts, before the window looks for a
  // place to start, so opening on the devices never shows the top first.
  const startAtDevices = useCallback(
    (heading: HTMLHeadingElement | null) => {
      if (!heading || !focusDevices) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", behavior: "instant" });
    },
    [focusDevices],
  );

  const more: MoreMenuItem[] = blocked
    ? []
    : [
        {
          id: "code",
          label: "Create code",
          icon: KeyRound,
          onSelect: () => void actions.createCode(user),
        },
        {
          id: "sign-out",
          label: "Sign out everywhere",
          icon: LogOut,
          onSelect: () => actions.signOutEverywhere(user),
        },
      ];

  return (
    <WorkPage
      id="user-details"
      width="compact"
      view
      title={user.name}
      onBack={onBack}
      actions={
        <>
          <MoreMenu items={more} label="More user actions" />
          <Button onClick={onEdit}>
            <PencilLine aria-hidden />
            Edit
          </Button>
        </>
      }
      actionsClassName="job-detail-footer"
      danger={
        blocked ? (
          <Button variant="outline" onClick={() => void actions.unblock(user)}>
            <LockOpen aria-hidden />
            Unblock
          </Button>
        ) : (
          <Button
            variant="destructive-outline"
            onClick={() => actions.block(user)}
          >
            <Ban aria-hidden />
            Block
          </Button>
        )
      }
    >
      <RecordFacts
        facts={[
          { label: "Role", value: USER_ROLE_LABELS[user.role] },
          {
            label: "Status",
            value: <Badge variant={status.badge}>{status.label}</Badge>,
          },
          { label: "Last seen", value: lastSeenText(user.lastSeenAt) },
          ...(user.phone
            ? [{ label: "Phone", value: formatPhone(user.phone) }]
            : []),
          ...(user.email
            ? [{ label: "Email", value: user.email, long: true }]
            : []),
        ]}
      />

      <RecordSection title="Access">
        {user.role === "admin" ? (
          <p className="record-empty">Admins can do everything.</p>
        ) : (
          <RecordTable
            label="Access"
            columns={ACCESS_COLUMNS}
            rows={accessRows(user)}
            rowKey={(row) => row.area}
          />
        )}
      </RecordSection>

      <section className="job-section" aria-labelledby="user-devices-heading">
        <h2
          id="user-devices-heading"
          ref={startAtDevices}
          tabIndex={-1}
          className="section-title"
        >
          Devices
        </h2>
        <UserDevices user={user} />
      </section>
    </WorkPage>
  );
}
