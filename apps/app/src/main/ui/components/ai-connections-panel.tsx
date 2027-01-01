import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastUpdate } from "@kataria-syntex/app-core/toast";
import type {
  AiCode,
  AiConnection,
} from "@kataria-syntex/shared/ai-connections";
import {
  aiOverviewQuery,
  removeAiConnection,
  renewAiCode,
  setAiConnectionOn,
  setAiEnabled,
} from "@/lib/ai-connections-queries";
import { registerAccountKey } from "@/lib/query";
import {
  AiCodeDialog,
  NewAiConnectionDialog,
} from "@/ui/components/ai-connection-dialogs";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { MoreMenu } from "@/ui/components/more-menu";
import {
  SettingsGroup,
  SettingsRow,
  SettingsTile,
} from "@/ui/components/settings-group";
import {
  AI_CONNECTIONS_LIST,
  AI_HINT,
  AiConnectionsSkeleton,
} from "@/ui/components/settings-rows-skeleton";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { Switch } from "@/ui/components/ui/switch";
import "@/ui/styles/ai-connections.css";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";

/** What a manager needs to know about one connection, on one line. */
function detail(item: AiConnection): string {
  if (item.state === "waiting") return "Waiting for its code to be used";
  if (item.state === "expired") return "Needs a new code";
  return [
    item.app,
    item.lastUsedAt
      ? `Last used ${fmtDateTime(item.lastUsedAt)}`
      : "Not used yet",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Settings, AI connections: managers let AI apps in and shut them out. */
export function AiConnectionsPanel() {
  const account = registerAccountKey(useAuth((state) => state.user));
  const query = useQuery(aiOverviewQuery(account));
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<AiCode | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const { confirm, dialog } = useConfirm();
  const switchId = useId();

  /** One change at a time, so two switches never cross on the way. */
  async function run(what: string, work: () => Promise<unknown>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toastError(what, friendlyError(error));
      void query.refetch();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const overview = query.data;
  if (!overview)
    return query.isError ? (
      <LoadErrorNotice
        message={friendlyError(query.error, "Could not load AI connections.")}
        busy={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <AiConnectionsSkeleton />
    );
  const { connections, on } = overview;
  rememberLoadedRows(AI_CONNECTIONS_LIST, connections.length);

  const renew = async (item: AiConnection) => {
    if (
      item.state === "connected" &&
      !(await confirm({
        title: `New code for ${item.name}?`,
        description: `${item.app ?? "The AI app"} is signed out now and needs the new code to come back.`,
        confirmLabel: "New code",
      }))
    )
      return;
    await run("Could not create a code", async () =>
      setIssued(await renewAiCode(item.id)),
    );
  };
  const remove = async (item: AiConnection) => {
    if (
      !(await confirm({
        title: `Remove ${item.name}?`,
        description:
          "Its AI app is shut out now. Everything it already did stays, with its name in Logs.",
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    await run("Could not remove the connection", async () => {
      await removeAiConnection(account, item.id);
      toastUpdate("AI connection removed");
    });
  };

  return (
    <div className="settings-stack">
      <SettingsGroup id="setting-ai-access">
        <SettingsRow
          label="Allow AI connections"
          labelId={switchId}
          hint={AI_HINT}
        >
          <Switch
            aria-labelledby={switchId}
            checked={on}
            disabled={busy}
            onCheckedChange={(next) =>
              void run("Could not change AI connections", () =>
                setAiEnabled(account, next),
              )
            }
          />
        </SettingsRow>
      </SettingsGroup>
      {(on || connections.length > 0) && (
        <section
          id="setting-ai-connections"
          className="settings-group"
          aria-labelledby={`${switchId}-list`}
        >
          <div className="settings-group-head ai-list-head">
            <h2 id={`${switchId}-list`} className="settings-group-title">
              Connections
            </h2>
            <Button
              size="sm"
              variant="outline"
              disabled={!on || busy}
              onClick={() => setAdding(true)}
            >
              <Plus aria-hidden />
              New connection
            </Button>
          </div>
          {connections.length === 0 ? (
            <p className="settings-group-hint">
              No connections yet. Make one for each person or AI app.
            </p>
          ) : (
            <ul className="settings-list">
              {connections.map((item) => (
                <li
                  key={item.id}
                  className="settings-list-row"
                  data-ai-connection={item.id}
                >
                  <SettingsTile>
                    <Bot />
                  </SettingsTile>
                  <div className="settings-list-main">
                    <p className="settings-list-title flex flex-wrap items-center gap-x-(--space-inline) gap-y-(--space-unit)">
                      <span className="min-w-0">{item.name}</span>
                      {(!item.on || !on) && (
                        <Badge variant="secondary" className="status-badge">
                          Off
                        </Badge>
                      )}
                    </p>
                    <p className="settings-list-meta">{detail(item)}</p>
                  </div>
                  <div className="settings-list-actions">
                    <Switch
                      aria-label={`Allow ${item.name}`}
                      checked={item.on}
                      disabled={busy || !on}
                      onCheckedChange={(next) =>
                        void run("Could not change the connection", () =>
                          setAiConnectionOn(account, item.id, next),
                        )
                      }
                    />
                    <MoreMenu
                      label={`Actions for ${item.name}`}
                      disabled={busy}
                      quiet
                      items={[
                        {
                          id: "code",
                          label: "New code",
                          disabled: !on || !item.on,
                          onSelect: () => void renew(item),
                        },
                        {
                          id: "remove",
                          label: "Remove",
                          destructive: true,
                          onSelect: () => void remove(item),
                        },
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {adding && (
        <NewAiConnectionDialog
          onClose={() => setAdding(false)}
          onCreated={(code) => {
            setAdding(false);
            setIssued(code);
          }}
        />
      )}
      {issued && (
        <AiCodeDialog issued={issued} onClose={() => setIssued(null)} />
      )}
      {dialog}
    </div>
  );
}
