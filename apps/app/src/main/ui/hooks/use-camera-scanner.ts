import { useEffect, useRef, useState } from "react";
import { parseQrScanId } from "@kataria-syntex/shared";

const MAX_SCAN_WIDTH = 640;
const SCAN_INTERVAL_MS = 120;

export function useCameraScanner(
  onCode: (code: string) => void,
  active: boolean,
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let frame = 0;
    let cancelled = false;
    let lastScan = 0;
    setScanError(null);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    async function start() {
      try {
        const { default: decode } = await import("jsqr");
        if (cancelled) return;
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const video = videoRef.current;
        if (!video || !context) {
          media.getTracks().forEach((track) => track.stop());
          setScanError("Camera unavailable. Enter the code manually.");
          return;
        }
        video.srcObject = media;
        await video.play();
        if (cancelled) return;
        const scan = (time: number) => {
          if (cancelled) return;
          if (
            time - lastScan >= SCAN_INTERVAL_MS &&
            video.videoWidth > 0 &&
            video.readyState >= 2
          ) {
            lastScan = time;
            const scale = Math.min(1, MAX_SCAN_WIDTH / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(
              0,
              0,
              canvas.width,
              canvas.height,
            );
            const qr = decode(pixels.data, pixels.width, pixels.height);
            const id = qr?.data ? parseQrScanId(qr.data) : null;
            if (id) {
              media.getTracks().forEach((track) => track.stop());
              onCodeRef.current(id);
              return;
            }
          }
          frame = requestAnimationFrame(scan);
        };
        frame = requestAnimationFrame(scan);
      } catch {
        stream?.getTracks().forEach((track) => track.stop());
        if (!cancelled)
          setScanError("Camera unavailable. Enter the code manually.");
      }
    }
    void start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [active]);

  return { videoRef, scanError };
}
