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
import { WorkPage } from "@/ui/components/work-page";
import type { useUserActions } from "./use-user-actions";
import { UserDevices } from "./user-devices";
import { lastSeenText, USER_STATUS } from "./user-text";
import "@/ui/components/settings-group.css";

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
      title={slashTitle("User", user.name)}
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
    >
      <dl className="job-facts">
        <div>
          <dt>Role</dt>
          <dd>{USER_ROLE_LABELS[user.role]}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Badge variant={status.badge}>{status.label}</Badge>
          </dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd>{lastSeenText(user.lastSeenAt)}</dd>
        </div>
        {user.phone && (
          <div>
            <dt>Phone</dt>
            <dd>{formatPhone(user.phone)}</dd>
          </div>
        )}
        {user.email && (
          <div>
            <dt>Email</dt>
            <dd className="wrap-anywhere">{user.email}</dd>
          </div>
        )}
      </dl>

      <section className="job-section" aria-labelledby="user-access-heading">
        <h2 id="user-access-heading" className="section-title">
          Access
        </h2>
        {user.role === "admin" ? (
          <p className="job-detail-empty">Admins can do everything.</p>
        ) : (
          <dl className="settings-list">
            {ACCESS_AREAS.map((area) => (
              <div key={area} className="settings-list-row">
                <dt className="settings-list-title">
                  {ACCESS_AREA_LABELS[area]}
                </dt>
                <dd
                  className={
                    user.access[area] === "hidden"
                      ? "text-muted-foreground"
                      : undefined
                  }
                >
                  {ACCESS_LEVEL_LABELS[user.access[area]]}
                </dd>
              </div>
            ))}
            <div className="settings-list-row">
              <dt className="settings-list-title">Can delete and restore</dt>
              <dd
                className={
                  user.access.delete ? undefined : "text-muted-foreground"
                }
              >
                {user.access.delete ? "Yes" : "No"}
              </dd>
            </div>
          </dl>
        )}
      </section>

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

      <div className="job-detail-danger">
        {blocked ? (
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
        )}
      </div>
    </WorkPage>
  );
}
