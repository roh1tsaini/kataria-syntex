import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.katariasyntex.bizapp",
  appName: "Kataria Syntex",
  webDir: "../app/dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    SystemBars: {
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
