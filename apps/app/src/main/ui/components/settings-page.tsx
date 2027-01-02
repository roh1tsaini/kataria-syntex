import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { useShellBackAction } from "@/ui/components/shell-back";
import {
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { LogOut, PencilLine, RotateCw, Search, X } from "lucide-react";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { desktopBridge, updateAction } from "@/lib/platform";
import type { DesktopStartupSettings } from "../../../../electron/startup";
import {
  DEVICE_PERMISSIONS,
  useDevicePermissions,
} from "@/lib/device-permissions";
import { isFixedChallan } from "@kataria-syntex/shared/challan-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import {
  UPDATE_ACTION_COPY,
  UPDATE_FAILURE_COPY,
  useUpdates,
} from "@/store/updates";
import { LoadingButton } from "@/ui/components/loading-button";
import { useInstallUpdate } from "@/ui/hooks/use-install-update";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { ProgressBar } from "@/ui/components/progress-bar";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { WorkPageActions } from "@/ui/components/work-page-actions";
import type {
  SettingsBar,
  SettingsFrame,
} from "@/ui/components/settings-business";
import {
  FIRMS_LIST,
  FirmSelectFrame,
  KeyboardShortcutsGroup,
  readRememberedStartup,
  RESTART_LABEL,
  SettingsPaneSkeleton,
  SettingsSectionList,
  accountFacts,
  isFirmSection,
  rememberSettingsSection,
  settingsChallanOf,
  settingsSectionLabel,
  settingsSectionOf,
  startingSettingsSection,
  startupHint,
  useSettingsSections,
  type SettingsSection,
  writeRememberedStartup,
} from "@/ui/components/settings-rows-skeleton";
import {
  AppearanceSettings,
  HapticSettings,
} from "@/ui/components/appearance-settings";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsRow,
} from "@/ui/components/settings-group";
import { reducedMotionList } from "@/ui/lib/motion";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Kbd } from "@/ui/components/ui/kbd";
import { OPENED_FROM, openedFrom } from "@/ui/lib/opened-from";
import { noDragStyle } from "@/ui/components/title-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  SettingsReturnContext,
  takeSettingsOpener,
} from "@/ui/hooks/use-settings-navigation";
import { hasPendingSave, PENDING_SAVE_BLOCK_COPY } from "@/ui/lib/save-guard";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import {
  anyTabHasUnsavedWork,
  WorkTabIdContext,
} from "@/ui/lib/tab-work-state";
import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import {
  PrintStationSettings,
  STATION_LABEL,
} from "@/ui/components/print-station-settings";
import { Switch } from "@/ui/components/ui/switch";
import "./shell.css";

const PermissionsPane = lazyRoute(() =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionsPane,
  })),
);
const PermissionPromptSheet = lazyRoute(() =>
  import("@/ui/components/android-permissions").then((m) => ({
    default: m.PermissionPromptSheet,
  })),
);
warmLater(PermissionPromptSheet.preload);
// Warming the sheet's chunk on hover or focus of the install action keeps an
// Android permission ask from opening to a blank stall.
const prefetchPermissionPromptSheet = () => {
  void PermissionPromptSheet.preload().catch(() => {});
};

const DevicesPanel = lazyRoute(() =>
  import("@/ui/components/devices-panel").then((m) => ({
    default: m.DevicesPanel,
  })),
);
const ProfileDialog = lazyRoute(() =>
  import("@/ui/components/users/profile-dialog").then((m) => ({
    default: m.ProfileDialog,
  })),
);
warmLater(ProfileDialog.preload);
const QrApproveDialog = lazyRoute(() =>
  import("@/ui/components/qr-approve-dialog").then((m) => ({
    default: m.QrApproveDialog,
  })),
);
warmLater(QrApproveDialog.preload);
const AiConnectionsPanel = lazyRoute(() =>
  import("@/ui/components/ai-connections-panel").then((m) => ({
    default: m.AiConnectionsPanel,
  })),
);
warmLater(AiConnectionsPanel.preload);
const loadBusiness = () => import("@/ui/components/settings-business");
const OrdersPane = lazyRoute(() =>
  loadBusiness().then((m) => ({ default: m.OrdersPane })),
);
const ChallansPane = lazyRoute(() =>
  loadBusiness().then((m) => ({ default: m.ChallansPane })),
);
warmLater(ChallansPane.preload);
warmLater(OrdersPane.preload);
const SettingsFirmSelect = lazyRoute(() =>
  import("@/ui/components/settings-firm-select").then((m) => ({
    default: m.SettingsFirmSelect,
  })),
);
warmLater(SettingsFirmSelect.preload);
const prefetchQrApproveDialog = () => {
  void QrApproveDialog.preload().catch(() => {});
};
/** Opens a dialog from its own chunk: at once when it is loaded, else once it
 *  arrives, with the button busy meanwhile. */
function useLazyOpen(preload: () => Promise<unknown>, failure: string) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const request = async () => {
    if (pending) return;
    setPending(true);
    try {
      await preload();
      if (mounted.current) setOpen(true);
    } catch {
      if (mounted.current) toastError(failure, "Try again.");
    } finally {
      if (mounted.current) setPending(false);
    }
  };
  return { open, setOpen, pending, request };
}

function DesktopStartupSettings() {
  const bridge = desktopBridge();
  const labelId = useId();
  const [settings, setSettings] = useState<DesktopStartupSettings | null>(() =>
    bridge ? readRememberedStartup() : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge
      .getStartupSettings()
      .then((next) => {
        writeRememberedStartup(next);
        if (active) setSettings(next);
      })
      .catch(() => {
        if (active) setError("Could not read the startup setting");
      });
    return () => {
      active = false;
    };
  }, [bridge]);

  if (!bridge) return null;
  const supported = settings?.supported ?? false;
  const toggle = async () => {
    if (!settings || !supported || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await bridge.setStartupOpenAtLogin(!settings.openAtLogin);
      writeRememberedStartup(next);
      setSettings(next);
    } catch {
      setError("Could not change the startup setting");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsRow
      id="setting-startup"
      label="Start with system"
      labelId={labelId}
      tone={error ? "error" : undefined}
      hint={startupHint(settings, error)}
    >
      <Switch
        aria-labelledby={labelId}
        checked={settings?.openAtLogin ?? false}
        disabled={!supported || busy}
        onCheckedChange={() => void toggle()}
      />
    </SettingsRow>
  );
}

function ControlsPane() {
  const phone = useFormFactor();
  return (
    <div className="settings-stack">
      <SettingsGroup title={phone ? undefined : "This device"}>
        <DesktopStartupSettings />
        <HapticSettings />
      </SettingsGroup>
      <KeyboardShortcutsGroup />
    </div>
  );
}

function UpdatesPane() {
  return (
    <SettingsGroup>
      <SettingsRow id="setting-version" label="Installed version">
        <span className="settings-row-value tabular-nums">
          v{__APP_VERSION__}
        </span>
      </SettingsRow>
      <UpdateRow />
    </SettingsGroup>
  );
}

/** Manual check, Try again after failure, and each shell's update action. */
function UpdateRow() {
  const checkNow = useUpdates((s) => s.checkNow);
  const retryUpdate = useUpdates((s) => s.retryUpdate);
  const installUpdate = useUpdates((s) => s.installUpdate);
  const latestVersion = useUpdates((s) => s.latestVersion);
  const checking = useUpdates((s) => s.checking);
  const status = useUpdates((s) => s.status);
  const progress = useUpdates((s) => s.progress);
  const failure = useUpdates((s) => s.failure);
  const androidKind = useUpdates((s) => s.androidKind);
  const [result, setResult] = useState<string | null>(null);
  const [retryInFlight, setRetryInFlight] = useState(false);

  const action = androidKind === "web" ? "restart" : updateAction();
  const permissions = useDevicePermissions();
  const installAccess = permissions.supported
    ? (permissions.statuses?.install_packages ?? null)
    : null;
  const needsInstallAccess =
    androidKind === "apk" &&
    (installAccess === "prompt" || installAccess === "denied");
  // Once Android allows installs, the earlier blocked message is stale.
  const staleInstallBlock =
    failure === "install_blocked" && installAccess === "granted";
  const ask = useLazyOpen(
    PermissionPromptSheet.preload,
    "Could not start the update",
  );
  const installable = latestVersion !== null && status === "ready";
  const downloading = status === "downloading";
  const installing = status === "installing";
  const busy = downloading || installing;
  const retrying = failure !== null || retryInFlight;
  const showAction = !retryInFlight && (installable || busy);

  useEffect(() => {
    if (retryInFlight && !checking && !busy) setRetryInFlight(false);
  }, [busy, checking, retryInFlight]);

  const check = async () => {
    setResult(null);
    const outcome = await checkNow();
    setResult(
      outcome === "up-to-date" ? "You're on the latest version." : null,
    );
  };

  const retry = async () => {
    setRetryInFlight(true);
    try {
      await retryUpdate();
    } finally {
      const current = useUpdates.getState();
      if (
        !current.checking &&
        current.status !== "downloading" &&
        current.status !== "installing"
      ) {
        setRetryInFlight(false);
      }
    }
  };

  const { install: installSafely, dialog: unsavedDialog } = useInstallUpdate(
    action === "reload" ? "Reload" : "Restart",
  );
  const install = () => {
    if (needsInstallAccess && !busy) void ask.request();
    else void installSafely();
  };

  return (
    <>
      <SettingsRow
        id="setting-updates"
        label="Update status"
        tone={failure && !staleInstallBlock ? "error" : undefined}
        hint={
          failure && !staleInstallBlock
            ? UPDATE_FAILURE_COPY[failure]
            : (result ??
              (androidKind === "web" && installable
                ? "Updates when you leave or reopen the app."
                : undefined))
        }
      >
        <div className="settings-list-actions">
          {downloading && progress ? (
            <ProgressBar
              percent={progress.percent}
              totalBytes={progress.totalBytes}
              className="min-w-36"
            />
          ) : installable ? (
            <span className="settings-row-hint tabular-nums">
              v{latestVersion} {androidKind === "web" ? "ready" : "available"}
            </span>
          ) : null}
          {showAction ? (
            <LoadingButton
              size="sm"
              onClick={install}
              loading={busy || ask.pending}
              onPointerEnter={prefetchPermissionPromptSheet}
              onFocus={prefetchPermissionPromptSheet}
            >
              {UPDATE_ACTION_COPY[action].cta}
            </LoadingButton>
          ) : (
            <LoadingButton
              size="sm"
              variant="outline"
              onClick={() => void (retrying ? retry() : check())}
              loading={checking || retryInFlight}
            >
              <RotateCw aria-hidden />
              {retrying ? "Try again" : "Check for updates"}
            </LoadingButton>
          )}
        </div>
      </SettingsRow>
      {needsInstallAccess && (installable || failure === "install_blocked") && (
        <InstallAccessRow />
      )}
      {unsavedDialog}
      {ask.open && (
        <Suspense fallback={null}>
          <PermissionPromptSheet
            permission="install_packages"
            open={ask.open}
            onOpenChange={ask.setOpen}
            onGranted={() => void installUpdate()}
          />
        </Suspense>
      )}
    </>
  );
}

/** Android: one tap to the screen that lets this app install its updates. */
function InstallAccessRow() {
  const permissions = useDevicePermissions();
  const entry = DEVICE_PERMISSIONS.find(
    ({ key }) => key === "install_packages",
  );
  if (!entry) return null;
  const error = permissions.errors.install_packages;
  return (
    <SettingsRow
      label={entry.askLabel}
      tone={error ? "error" : undefined}
      hint={error ?? entry.settingsHint}
    >
      <LoadingButton
        size="sm"
        variant="outline"
        loading={permissions.busy.install_packages === true}
        onClick={() =>
          void permissions.openPermissionSettings("install_packages")
        }
      >
        Allow
      </LoadingButton>
    </SettingsRow>
  );
}

function AccountPane() {
  const user = useAuth((state) => state.user);
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [editing, setEditing] = useState(false);
  const { confirm, dialog } = useConfirm();
  if (!user) return null;
  async function signOut() {
    if (signingOut) return;
    if (anyTabHasUnsavedWork()) {
      const discard = await confirm({
        title: "Sign out with unsaved changes?",
        description: "They will be lost.",
        confirmLabel: "Sign out",
        destructive: true,
      });
      if (!discard) return;
    }
    setSigningOut(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch (err) {
      toastError("Could not sign out", friendlyError(err));
    } finally {
      setSigningOut(false);
    }
  }
  return (
    <div className="settings-stack">
      <SettingsGroup id="setting-account">
        {accountFacts(user).map(([label, value]) => (
          <SettingsRow key={label} label={label}>
            <span className="settings-row-value">{value}</span>
          </SettingsRow>
        ))}
        {user.role === "developer" && (
          <SettingsActionRow
            id="setting-edit-profile"
            icon={<PencilLine />}
            label="Edit profile"
            onClick={() => setEditing(true)}
          />
        )}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          id="setting-sign-out"
          icon={<LogOut />}
          label="Sign out"
          destructive
          busy={signingOut}
          onClick={() => void signOut()}
        />
      </SettingsGroup>
      {dialog}
      {editing && (
        <Suspense fallback={null}>
          <ProfileDialog user={user} onClose={() => setEditing(false)} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * The Connected devices pane. The panel lists the sessions; the Sign in
 * device action opens the QR approval dialog here, over the Settings
 * window, so the dialog never replaces the pane underneath it. Every
 * signed-in user can approve their own new device.
 */
function DevicesPane() {
  const approve = useLazyOpen(
    QrApproveDialog.preload,
    "Could not open device sign-in",
  );
  const [everOpened, setEverOpened] = useState(false);
  if (approve.open && !everOpened) setEverOpened(true);
  return (
    <>
      <Suspense fallback={<SettingsPaneSkeleton pane="devices" />}>
        <DevicesPanel
          onSignInDevice={() => void approve.request()}
          onSignInDevicePreload={prefetchQrApproveDialog}
          signInDeviceBusy={approve.pending}
        />
      </Suspense>
      {everOpened && (
        <Suspense fallback={null}>
          <QrApproveDialog open={approve.open} onOpenChange={approve.setOpen} />
        </Suspense>
      )}
    </>
  );
}

/** The firm whose settings are shown: the one in use, until another is picked
 *  here. Nothing outside Settings follows it. */
function useSettingsFirm() {
  const firms = useMasters((state) => state.companies);
  const loaded = useMasters((state) => state.companiesLoaded);
  const inUse = useMasters((state) => state.activeCompanyId);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (loaded) rememberLoadedRows(FIRMS_LIST, firms.length);
  }, [loaded, firms.length]);
  return {
    firms,
    loaded,
    firm: firms.find((row) => row.id === picked)?.id ?? inUse,
    pick: setPicked,
  };
}
type SettingsFirm = ReturnType<typeof useSettingsFirm>;

/** Which firm it is, for the sections that belong to one. */
function FirmSelect({
  section,
  firm,
  onPick,
}: {
  section: SettingsSection | null;
  firm: SettingsFirm;
  onPick: (firm: string) => void;
}) {
  if (!isFirmSection(section)) return null;
  const value = firm.firm;
  if (!firm.loaded || !value) return <FirmSelectFrame />;
  if (firm.firms.length < 2) return null;
  return (
    <Suspense fallback={<FirmSelectFrame />}>
      <SettingsFirmSelect firms={firm.firms} value={value} onChange={onPick} />
    </Suspense>
  );
}

/** A section of one firm, once the firms are known. */
function FirmPane({
  firm,
  skeleton,
  children,
}: {
  firm: SettingsFirm;
  skeleton: ReactNode;
  children: (companyId: string) => ReactNode;
}) {
  const ready = firm.loaded || firm.firm !== null;
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (ready) return;
    let live = true;
    setFailure(null);
    useMasters
      .getState()
      .load()
      .catch((cause: unknown) => {
        if (live) setFailure({ cause });
      });
    return () => {
      live = false;
    };
  }, [ready, attempt]);
  if (firm.firm)
    return <Suspense fallback={skeleton}>{children(firm.firm)}</Suspense>;
  if (ready)
    return <ScreenNotice>Add a company in Masters first.</ScreenNotice>;
  if (!failure) return skeleton;
  return (
    <ScreenNotice
      tone="error"
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Try again
        </Button>
      }
    >
      {friendlyError(failure.cause, "Could not load your companies.")}
    </ScreenNotice>
  );
}

/**
 * What the window and the phone page share: where the address leads, the firm
 * shown, and the one way out of an open form.
 */
function useSettingsPlace(section: SettingsSection | null) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const firm = useSettingsFirm();
  const challan = settingsChallanOf(section, params);
  const [bar, setBar] = useState<SettingsBar | null>(null);
  const guardRef: SettingsFrame["guardRef"] = useRef(null);
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusHeading = useCallback(() => {
    (
      rootRef.current?.querySelector<HTMLElement>("[data-settings-heading]") ??
      titleRef.current
    )?.focus({ preventScroll: true });
  }, []);
  const frame = useMemo<SettingsFrame>(
    () => ({ setBar, guardRef, focusHeading }),
    [focusHeading],
  );
  /** Every way out of a pane goes through here. */
  const leave = useCallback((go: () => void) => {
    if (hasPendingSave()) toastError(PENDING_SAVE_BLOCK_COPY);
    else if (guardRef.current) guardRef.current(go);
    else go();
  }, []);

  const openChallan = (id: string) =>
    navigate(`/settings?section=challans&challan=${encodeURIComponent(id)}`, {
      state: OPENED_FROM,
    });
  /** Back steps over the entry the list pushed, so it is never met twice. */
  const closeChallan = () => {
    if (openedFrom() !== null) navigate(-1);
    else navigate("/settings?section=challans", { replace: true });
  };
  // A custom challan belongs to its own firm, so it closes before the next
  // firm shows, and nothing says that it is missing there.
  const [nextFirm, setNextFirm] = useState<string | null>(null);
  if (nextFirm && !challan) {
    setNextFirm(null);
    firm.pick(nextFirm);
  }
  const pickFirm = (next: string) =>
    leave(() => {
      if (challan && challan !== "new" && !isFixedChallan(challan)) {
        setNextFirm(next);
        closeChallan();
      } else firm.pick(next);
    });

  // A challan opens on its name, and closing it goes back to its row.
  const place = `${section ?? ""}:${challan ?? ""}`;
  const shown = useRef({ place, section, challan });
  useEffect(() => {
    const before = shown.current;
    shown.current = { place, section, challan };
    if (before.place === place || before.section !== section) return;
    const pane = rootRef.current;
    (
      pane?.closest(".settings-dialog-pane") ?? nearestScrollContainer(pane)
    )?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    const row =
      !challan && document.getElementById(`setting-challan-${before.challan}`);
    if (row) {
      row.scrollIntoView({ block: "nearest", behavior: "instant" });
      const target = row.matches("button") ? row : row.querySelector("button");
      return settleFocus(pane, () =>
        (target ?? row).focus({ preventScroll: true }),
      );
    }
    return settleFocus(pane, focusHeading);
  }, [place, section, challan, focusHeading]);

  const body = section && (
    // Unsaved settings count as unsaved work, as an open form does.
    <WorkTabIdContext value="settings">
      <PaneBody
        key={`${section}:${isFirmSection(section) ? firm.firm : ""}`}
        id={section}
        firm={firm}
        frame={frame}
        challan={challan}
        onOpenChallan={openChallan}
        onCloseChallan={closeChallan}
      />
    </WorkTabIdContext>
  );
  return {
    firmSelect: <FirmSelect section={section} firm={firm} onPick={pickFirm} />,
    challan,
    bar,
    leave,
    closeChallan,
    rootRef,
    titleRef,
    body,
  };
}

/** A question that has just been answered hands focus back to the button that
 *  asked it, a few frames after the page has moved on. The focus stays where
 *  the move put it, until the person presses something or is in the pane. */
const SETTLE_FRAMES = 12;
function settleFocus(pane: HTMLElement | null, focus: () => void) {
  focus();
  const wanted = document.activeElement;
  let left = SETTLE_FRAMES;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerdown", stop, true);
  };
  const check = () => {
    const active = document.activeElement;
    const moved = active !== wanted;
    if (moved && !pane?.contains(active)) focus();
    left -= 1;
    if (left > 0 && !(moved && pane?.contains(active)))
      frame = requestAnimationFrame(check);
    else stop();
  };
  frame = requestAnimationFrame(check);
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerdown", stop, true);
  return stop;
}

/** Cancel and Save of the open form. */
function SettingsBarButtons({ bar }: { bar: SettingsBar }) {
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={bar.saving}
        onClick={bar.cancel}
      >
        Cancel
      </Button>
      <LoadingButton type="submit" form={bar.formId} loading={bar.saving}>
        Save
      </LoadingButton>
    </>
  );
}

function PaneBody({
  id,
  firm,
  frame,
  challan,
  onOpenChallan,
  onCloseChallan,
}: {
  id: SettingsSection;
  firm: SettingsFirm;
  frame: SettingsFrame;
  challan: string | null;
  onOpenChallan: (challan: string) => void;
  onCloseChallan: () => void;
}) {
  switch (id) {
    case "orders":
      return (
        <FirmPane firm={firm} skeleton={<SettingsPaneSkeleton pane="orders" />}>
          {(companyId) => <OrdersPane companyId={companyId} frame={frame} />}
        </FirmPane>
      );
    case "challans":
      return (
        <FirmPane
          firm={firm}
          skeleton={<SettingsPaneSkeleton pane="challans" challan={challan} />}
        >
          {(companyId) => (
            <ChallansPane
              companyId={companyId}
              challan={challan}
              frame={frame}
              onOpen={onOpenChallan}
              onClose={onCloseChallan}
            />
          )}
        </FirmPane>
      );
    case "printing":
      return <PrintStationSettings />;
    case "appearance":
      return <AppearanceSettings />;
    case "controls":
      return <ControlsPane />;
    case "updates":
      return <UpdatesPane />;
    case "permissions":
      return (
        <Suspense fallback={<SettingsPaneSkeleton pane="permissions" />}>
          <PermissionsPane />
        </Suspense>
      );
    case "account":
      return <AccountPane />;
    case "devices":
      return <DevicesPane />;
    case "ai":
      return (
        <Suspense fallback={<SettingsPaneSkeleton pane="ai" />}>
          <AiConnectionsPanel />
        </Suspense>
      );
  }
}

export function SettingsRoute() {
  const phone = useFormFactor();
  return phone ? <SettingsPage /> : <SettingsWindow />;
}

/** How long a found setting stays marked; its tint fades sooner. */
const FLASH_MS = 1_700;

/** What every challan has. Which challan is the person's to choose, so each
 *  leads to the list. */
const CHALLAN_SETTINGS = [
  { title: "Prefix", keywords: "number numbering" },
  { title: "Next number", keywords: "numbering count start" },
  { title: "Suffix", keywords: "number numbering" },
  {
    title: RESTART_LABEL,
    keywords: "number numbering financial year reset start again",
  },
  { title: "Terms", keywords: "conditions printed bottom" },
];

/** One real setting part the rail search can jump to. */
type SettingEntry = {
  /** Anchor id inside the section pane. */
  id: string;
  title: string;
  section: SettingsSection;
  /** Extra words a search still matches. */
  keywords?: string;
};

const SETTING_CATALOG: SettingEntry[] = [
  {
    id: "setting-order-prefix",
    title: "Prefix",
    section: "orders",
    keywords: "order number numbering",
  },
  {
    id: "setting-order-next",
    title: "Next number",
    section: "orders",
    keywords: "order number numbering count start",
  },
  {
    id: "setting-order-suffix",
    title: "Suffix",
    section: "orders",
    keywords: "order number numbering",
  },
  {
    id: "setting-order-restart",
    title: RESTART_LABEL,
    section: "orders",
    keywords: "order number numbering financial year reset start again",
  },
  {
    id: "setting-challan-fixed",
    title: "Challan types",
    section: "challans",
    keywords: "delivery job work challan type set up",
  },
  {
    id: "setting-challan-custom",
    title: "Custom challans",
    section: "challans",
    keywords: "add challan type name",
  },
  ...CHALLAN_SETTINGS.map(({ title, keywords }) => ({
    id: "setting-challan-fixed",
    title,
    section: "challans" as const,
    keywords: `challan ${keywords}`,
  })),
  {
    id: "setting-color-mode",
    title: "Color mode",
    section: "appearance",
    keywords: "light dark system follow device",
  },
  {
    id: "setting-theme",
    title: "Theme",
    section: "appearance",
    keywords:
      "accent skin palette threads indigo blue teal green brown orange pink purple slate black",
  },
  {
    id: "setting-text-size",
    title: "Text size",
    section: "appearance",
    keywords: "font scale zoom larger smaller",
  },
  {
    id: "setting-contrast",
    title: "Contrast",
    section: "appearance",
    keywords: "text border edges display percent",
  },
  {
    id: "setting-haptics",
    title: "Haptic feedback",
    section: "controls",
    keywords: "vibration taps scans alerts",
  },
  {
    id: "setting-print-station",
    title: STATION_LABEL,
    section: "printing",
    keywords: "printer printing",
  },
  {
    id: "setting-pc-name",
    title: "Name of this PC",
    section: "printing",
    keywords: "computer printer printing",
  },
  {
    id: "setting-shortcuts",
    title: "Keyboard shortcuts",
    section: "controls",
    keywords: "keys ctrl cmd",
  },
  { id: "setting-version", title: "Installed version", section: "updates" },
  {
    id: "setting-updates",
    title: "Update status",
    section: "updates",
    keywords: "check download install retry",
  },
  {
    id: "setting-permissions",
    title: "Access on this device",
    section: "permissions",
    keywords: "camera install android allow",
  },
  {
    id: "setting-devices",
    title: "Signed-in devices",
    section: "devices",
    keywords: "connected devices sessions sign out revoke browser phone",
  },
  {
    id: "setting-sign-in-device",
    title: "Sign in device",
    section: "devices",
    keywords: "qr approve link pair new device code",
  },
  {
    id: "setting-ai-access",
    title: "Allow AI connections",
    section: "ai",
    keywords: "mcp claude agent connector chatgpt assistant code",
  },
  {
    id: "setting-account",
    title: "Name and contact",
    section: "account",
    keywords: "account profile name phone email role",
  },
  {
    id: "setting-sign-out",
    title: "Sign out",
    section: "account",
    keywords: "log out session",
  },
];

/** A key pressed in a field is text, so a "/" shortcut must not steal it. */
const isTypingTarget = (target: Element) =>
  target.matches(
    "textarea, select, [contenteditable=true], input:not([type=radio], [type=checkbox], [type=range])",
  );

const canTakeFocus = (element: HTMLElement) =>
  element.isConnected &&
  element.getClientRects().length > 0 &&
  !element.closest("[inert], [hidden]");

const settingsLink = () =>
  document.querySelector<HTMLElement>(
    '.shell-sidebar-footer a.shell-nav-link[href="/settings"]',
  ) ?? document.getElementById("main-content");

/** The page under Settings is inert until the address has moved back to it, so
 *  the place that was being worked in gets the focus once it has. */
function focusAfterClose(opener: HTMLElement | null) {
  if (!opener?.isConnected || canTakeFocus(opener)) return;
  const held = document.activeElement;
  let left = SETTLE_FRAMES;
  const tryFocus = () => {
    const active = document.activeElement;
    if (active !== held && active !== document.body) return;
    if (canTakeFocus(opener)) opener.focus({ preventScroll: true });
    else if ((left -= 1) > 0) requestAnimationFrame(tryFocus);
    else settingsLink()?.focus({ preventScroll: true });
  };
  requestAnimationFrame(tryFocus);
}

function SettingsWindow() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const returnTo = useContext(SettingsReturnContext);
  const sections = useSettingsSections();
  const [starting] = useState(() => startingSettingsSection(sections));
  const selected = settingsSectionOf(sections, params) ?? starting;
  const {
    firmSelect,
    challan,
    bar,
    leave,
    closeChallan,
    rootRef,
    titleRef,
    body,
  } = useSettingsPlace(selected);
  useEffect(() => rememberSettingsSection(selected), [selected]);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const flashCleanupRef = useRef<(() => void) | null>(null);
  const [opener] = useState(takeSettingsOpener);
  // Browser Back takes the window away without closing it, so nothing else
  // hands the focus back.
  useEffect(
    () => () => {
      if (document.activeElement !== document.body) return;
      if (opener && canTakeFocus(opener)) opener.focus({ preventScroll: true });
      else focusAfterClose(opener);
    },
    [opener],
  );
  // The search index only lists parts that exist on this device: no
  // Permissions off Android, no Printing off the desktop app.
  const hits = useMemo(() => {
    const phrase = query.trim().toLowerCase();
    if (!phrase) return [];
    const words = phrase.split(/\s+/);
    const found = (match: (haystack: string) => boolean) =>
      SETTING_CATALOG.filter(
        (entry) =>
          sections.includes(entry.section) &&
          match(
            `${entry.title} ${entry.keywords ?? ""} ${settingsSectionLabel(entry.section)}`.toLowerCase(),
          ),
      );
    const exact = found((haystack) => haystack.includes(phrase));
    // Words in another order count once nothing holds them as they were typed.
    return exact.length
      ? exact
      : found((haystack) => words.every((word) => haystack.includes(word)));
  }, [query, sections]);

  useEffect(() => {
    rootRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [selected, rootRef]);

  useEffect(
    () => () => {
      flashCleanupRef.current?.();
    },
    [],
  );

  // A search hit scrolls its part into view once the section pane has
  // rendered it, then flashes the anchor so the eye finds it. Lazy panes
  // (Permissions, Devices) render their anchors a moment later, so the
  // lookup retries briefly instead of giving up on the first frame.
  useEffect(() => {
    if (!pendingAnchor) return;
    let cancelled = false;
    let timer = 0;
    const started = performance.now();
    const reveal = () => {
      if (cancelled) return;
      const anchor = document.getElementById(pendingAnchor);
      if (anchor) {
        anchor.scrollIntoView({
          behavior: reducedMotionList()?.matches ? "instant" : "smooth",
          block: "start",
        });
        flashCleanupRef.current?.();
        const clearFlash = () => {
          window.clearTimeout(timer);
          anchor.classList.remove("settings-anchor-flash");
        };
        anchor.classList.add("settings-anchor-flash");
        const timer = window.setTimeout(clearFlash, FLASH_MS);
        flashCleanupRef.current = clearFlash;
        setPendingAnchor(null);
        return;
      }
      if (performance.now() - started < 2000) {
        timer = window.setTimeout(reveal, 50);
      } else {
        setPendingAnchor(null);
      }
    };
    timer = window.setTimeout(reveal, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pendingAnchor, selected]);

  const openSection = (id: SettingsSection) =>
    navigate(`/settings?section=${id}`);
  const goToHit = (entry: SettingEntry) => {
    if (entry.section === selected && !challan) {
      setPendingAnchor(entry.id);
      return;
    }
    leave(() => {
      setPendingAnchor(entry.id);
      openSection(entry.section);
    });
  };
  const followSection = (event: MouseEvent, id: SettingsSection) => {
    // A new browser tab leaves nothing here.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (id !== selected || challan) leave(() => openSection(id));
  };
  /** The arrows walk the sections, or what a search found. */
  const walkRail = (event: KeyboardEvent<HTMLElement>) => {
    const rows = [
      ...(navRef.current?.querySelectorAll<HTMLElement>(
        ".settings-nav-item, .settings-search-hit",
      ) ?? []),
    ];
    const at = rows.findIndex((row) => row === document.activeElement);
    const inSearch = document.activeElement === searchRef.current;
    if (!rows.length || (at < 0 && !inSearch)) return;
    const last = rows.length - 1;
    const to =
      event.key === "ArrowDown"
        ? Math.min(at + 1, last)
        : event.key === "ArrowUp" && !inSearch
          ? at - 1
          : event.key === "Home" && !inSearch
            ? 0
            : event.key === "End" && !inSearch
              ? last
              : null;
    if (to === null) return;
    event.preventDefault();
    (to < 0 ? searchRef.current : rows[to])?.focus();
  };

  function restoreFocus() {
    // Still inert: `focusAfterClose` waits for it.
    if (opener?.isConnected) return canTakeFocus(opener) ? opener : false;
    return settingsLink() ?? false;
  }

  return (
    <Dialog
      handoff="window"
      open={!closing}
      onOpenChange={(next) => {
        if (!next) leave(() => setClosing(true));
      }}
      onOpenChangeComplete={(next) => {
        if (next || !closing) return;
        focusAfterClose(opener);
        navigate(returnTo, { replace: true });
      }}
    >
      <DialogContent
        keepMounted
        data-settings-dialog
        showCloseButton={false}
        className="settings-dialog"
        style={noDragStyle}
        initialFocus={titleRef}
        finalFocus={restoreFocus}
        aria-describedby={undefined}
        onKeyDownCapture={(event) => {
          // Keys from a nested portaled dialog (a confirm sheet) belong to
          // that dialog, not to this one.
          const target = event.target;
          if (
            !(target instanceof Element) ||
            !event.currentTarget.contains(target)
          )
            return;
          if (event.key === "Escape" && query !== "") {
            // Escape clears a live search first; a second press closes.
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
            return;
          }
          if (event.key === "/" && !isTypingTarget(target)) {
            event.preventDefault();
            searchRef.current?.focus();
          }
        }}
      >
        <header className="settings-dialog-header">
          {challan && (
            <BackButton
              label="Back to Challans"
              surface="overlay"
              onClick={() => leave(closeChallan)}
            />
          )}
          <DialogTitle className="settings-dialog-title">Settings</DialogTitle>
          <span className="settings-dialog-separator" aria-hidden="true">
            /
          </span>
          <h1
            id="settings-section-title"
            ref={titleRef}
            tabIndex={-1}
            className="settings-dialog-section-title"
          >
            {settingsSectionLabel(selected)}
          </h1>
          {firmSelect}
          <DialogClose
            render={
              <CloseButton
                label="Close settings"
                className="settings-dialog-close"
              />
            }
          />
        </header>
        <div className="settings-dialog-body">
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The arrows move between the links inside; the list itself takes no key. */}
          <nav
            ref={navRef}
            className="settings-dialog-navigation"
            aria-label="Settings sections"
            onKeyDown={walkRail}
          >
            <div className="settings-search">
              <Search
                aria-hidden
                className="settings-search-icon size-(--icon-size-sm) shrink-0"
              />
              <input
                ref={searchRef}
                type="search"
                aria-label="Search settings"
                placeholder="Search"
                autoComplete="off"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="settings-search-input"
              />
              {query === "" ? (
                <Kbd aria-hidden="true">/</Kbd>
              ) : (
                <button
                  type="button"
                  className="settings-search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                >
                  <X aria-hidden className="size-(--icon-size-sm)" />
                </button>
              )}
            </div>
            {query.trim() === "" ? (
              <SettingsSectionList
                sections={sections}
                row={(id, content) => (
                  <Link
                    key={id}
                    id={`settings-nav-${id}`}
                    to={`/settings?section=${id}`}
                    aria-current={selected === id ? "page" : undefined}
                    className="settings-nav-item"
                    onClick={(event) => followSection(event, id)}
                  >
                    {content}
                  </Link>
                )}
              />
            ) : (
              <div className="settings-nav-list">
                {hits.map((entry) => {
                  const category = settingsSectionLabel(entry.section);
                  return (
                    <button
                      key={`${entry.section} ${entry.title}`}
                      type="button"
                      className="settings-search-hit"
                      onClick={() => goToHit(entry)}
                    >
                      <span className="settings-search-hit-title">
                        {entry.title}
                      </span>
                      {category !== entry.title && (
                        <span className="settings-search-hit-category">
                          {category}
                        </span>
                      )}
                    </button>
                  );
                })}
                {hits.length === 0 && (
                  <p className="settings-search-empty">
                    No settings match your search.
                  </p>
                )}
              </div>
            )}
          </nav>
          <div className="settings-dialog-main">
            <section
              ref={rootRef}
              className="settings-dialog-pane"
              aria-labelledby="settings-section-title"
            >
              {body}
            </section>
            {bar && (
              <div className="settings-dialog-footer">
                <SettingsBarButtons bar={bar} />
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const sections = useSettingsSections();
  const active = settingsSectionOf(sections, params);
  const {
    firmSelect,
    challan,
    bar,
    leave,
    closeChallan,
    rootRef,
    titleRef,
    body,
  } = useSettingsPlace(active);
  const pageRef = useRef<HTMLDivElement>(null);
  const previousSection = useRef<SettingsSection | null>(null);
  const onBack = () =>
    leave(() => {
      if (challan) closeChallan();
      else if (openedFrom() !== null) navigate(-1);
      else navigate("/settings", { replace: true });
    });
  useShellBackAction(
    active
      ? { onBack, label: challan ? "Back to Challans" : "Back to Settings" }
      : null,
  );

  useEffect(() => {
    nearestScrollContainer(pageRef.current)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    const previous = previousSection.current;
    if (active === null && previous !== null) {
      document
        .getElementById(`settings-nav-${previous}`)
        ?.focus({ preventScroll: true });
    } else {
      titleRef.current?.focus({ preventScroll: true });
    }
    previousSection.current = active;
  }, [active, titleRef]);

  return (
    <PageLayout
      ref={pageRef}
      width="compact"
      className="settings-page"
      data-settings-page
      data-save-bar={bar ? "" : undefined}
    >
      <div className="settings-page-heading">
        <PageHeader
          titleRef={titleRef}
          title={active ? settingsSectionLabel(active) : "Settings"}
          place={active ? "Settings" : undefined}
        />
      </div>
      {active ? (
        <>
          {firmSelect}
          {/* The phone page is its own settings pane, so the pane container it
              names in settings-group.css answers the same queries as the wide
              window's pane. */}
          <section
            ref={rootRef}
            className="settings-pane"
            aria-label={settingsSectionLabel(active)}
          >
            {body}
          </section>
          {bar && (
            <WorkPageActions>
              <SettingsBarButtons bar={bar} />
            </WorkPageActions>
          )}
        </>
      ) : (
        <nav
          aria-label="Settings sections"
          className="settings-page-navigation"
        >
          <SettingsSectionList
            phone
            sections={sections}
            row={(id, content) => (
              <Link
                key={id}
                id={`settings-nav-${id}`}
                to={`/settings?section=${id}`}
                state={OPENED_FROM}
                className="settings-row settings-action-row"
              >
                {content}
              </Link>
            )}
          />
        </nav>
      )}
    </PageLayout>
  );
}
