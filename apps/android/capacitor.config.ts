import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.katariasyntex.threads",
  appName: "threads.",
  webDir: "../app/dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    // KeyboardInsetsPlugin owns the inset channel: safe areas and the IME
    // height reach the page through that plugin's events, so SystemBars only
    // styles and shows/hides the bars.
    SystemBars: {
      insetsHandling: "disable",
    },
    // Manual self-hosted web bundle updates: no Capgo Cloud, no automatic
    // checks and no stats reporting. The app downloads a bundle with
    // download(), queues it for background or restart with next(), and calls
    // notifyAppReady() on every launch so a failed startup rolls back.
    CapacitorUpdater: {
      autoUpdate: false,
      updateUrl: "",
      channelUrl: "",
      statsUrl: "",
      allowModifyUrl: false,
      allowPreview: false,
      httpsOnly: true,
      resetWhenUpdate: true,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
      stripShakeMenu: true,
    },
  },
};

export default config;
