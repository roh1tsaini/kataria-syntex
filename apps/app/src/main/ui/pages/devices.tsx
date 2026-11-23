import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@kataria-syntex/app-core";
import { useSearchParams } from "react-router-dom";
import { ScanLine } from "lucide-react";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { WorkPage } from "@/ui/components/work-page";
import { DevicesPanel, DeviceInfoPage } from "@/ui/components/devices-panel";
import { Button } from "@/ui/components/ui/button";
import { QrApproveDialog } from "@/ui/components/qr-approve-dialog";
import {
  TASK_PARAM,
  parseDeviceTasks,
  serializeDeviceTask,
  withTaskStack,
} from "@/ui/lib/task-stack";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import { useLayerScrollMemory } from "@/ui/lib/work-layers";

/**
 * The Devices page. The signed-in sessions register keeps its home here; a
 * device's information opens as a dedicated work page inside the shell, so
 * browser or Android Back returns to the list before leaving Devices.
 */
export function DevicesPage() {
  const [qrApproveOpen, setQrApproveOpen] = useState(false);
  const isOwner = useAuth((s) => s.user?.role === "super_admin");
  const devices = useAuth((s) => s.devices);
  const [params, setParams] = useSearchParams();
  const [loaded, setLoaded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const layers = useMemo(
    () => parseDeviceTasks(params.get(TASK_PARAM)),
    [params],
  );
  const infoLayer = layers[0] ?? null;
  const infoOpen = infoLayer !== null;

  const closeInfo = useCallback(() => {
    setParams((current) => withTaskStack(current, [], serializeDeviceTask), {
      replace: true,
    });
    reestablishSaveTrap();
  }, [setParams]);
  const openInfo = useCallback(
    (id: string) => {
      setParams(
        (current) =>
          withTaskStack(
            current,
            [{ kind: "device-info", id }],
            serializeDeviceTask,
          ),
        { replace: false },
      );
      reestablishSaveTrap();
    },
    [setParams],
  );

  useLayerScrollMemory(rootRef, infoOpen ? 1 : 0);

  // Back from the info page returns focus to the device's row button.
  const lastInfoId = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!infoLayer) {
      if (lastInfoId.current) {
        const row = document.querySelector<HTMLElement>(
          `[data-device-open="${CSS.escape(lastInfoId.current)}"]`,
        );
        if (row) {
          row.focus({ preventScroll: true });
        } else {
          const fallback =
            rootRef.current?.querySelector<HTMLElement>("[data-device-open]") ??
            titleRef.current;
          fallback?.focus({ preventScroll: true });
        }
      }
      return;
    }
    lastInfoId.current = infoLayer.id;
  }, [infoLayer]);

  const inspecting = infoLayer
    ? (devices.find((device) => device.id === infoLayer.id) ?? null)
    : null;
  const handleLoaded = useCallback(() => setLoaded(true), []);

  return (
    <>
      <div
        ref={rootRef}
        hidden={infoOpen}
        inert={infoOpen}
        className="work-page-host"
      >
        <PageLayout width="compact">
          <PageHeader
            titleRef={titleRef}
            title="Devices"
            action={
              isOwner ? (
                <Button
                  shape="capsule"
                  className="page-primary-action"
                  aria-label="Sign in device"
                  onClick={() => setQrApproveOpen(true)}
                  title="Scan the QR code or type the code shown on another device to sign it in as the owner"
                >
                  <ScanLine aria-hidden />
                  <span>Sign in device</span>
                </Button>
              ) : undefined
            }
          />

          <DevicesPanel
            onInspectDevice={(device) => openInfo(device.id)}
            onLoaded={handleLoaded}
          />
        </PageLayout>
      </div>
      {isOwner && (
        <QrApproveDialog open={qrApproveOpen} onOpenChange={setQrApproveOpen} />
      )}
      {infoLayer && (
        <div data-work-layer={0} className="work-page-layer">
          {loaded && !inspecting ? (
            <WorkPage id="device-info" title="Device" onBack={closeInfo}>
              <ScreenNotice tone="error">
                That device isn&apos;t signed in anymore.
              </ScreenNotice>
            </WorkPage>
          ) : (
            <DeviceInfoPage device={inspecting} onBack={closeInfo} />
          )}
        </div>
      )}
    </>
  );
}
