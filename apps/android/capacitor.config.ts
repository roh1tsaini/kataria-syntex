import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.katariasyntex.bizapp",
  appName: "Kataria Syntex",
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
  },
};

export default config;
