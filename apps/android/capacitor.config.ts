import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.katariasyntex.bizapp",
  appName: "Kataria Syntex",
  webDir: "../app/dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    // No artificial splash hold: the fixed 500 ms launch delay only slowed
    // every cold start, and MainActivity already paints the launch background
    // and system bars before the WebView draws.
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: true,
    },
    // KeyboardInsetsPlugin owns the inset channel: safe areas and the IME
    // height reach the page through that plugin's events, so SystemBars only
    // styles and shows/hides the bars.
    SystemBars: {
      insetsHandling: "disable",
    },
  },
};

export default config;
