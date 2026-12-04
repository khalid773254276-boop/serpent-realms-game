import type { CapacitorConfig } from "@capacitor/cli";

/**
 * SERPENT REALMS — Android shell.
 *
 * The game is a self-contained static bundle (Vite + vite-plugin-singlefile), so Capacitor only
 * has to serve `dist/` inside the WebView. There is no server dependency and no network access is
 * required at runtime: the app must run fully offline on a device.
 *
 * `webDir` is the same production output the browser build uses, which keeps one build artefact
 * for web and Android, and `verify-build` guards that it is complete.
 */
const config: CapacitorConfig = {
  appId: "com.serpentrealms.game",
  appName: "SERPENT REALMS",
  webDir: "dist",
  // The bundle is offline-only: no remote origin is loaded in the WebView.
  server: {
    androidScheme: "https",
  },
  android: {
    // WebGL needs hardware acceleration and the game draws its own frame; a translucent
    // status bar / webview background colour avoids a white flash before first paint.
    backgroundColor: "#0b130d",
    allowMixedContent: false,
    webContentsDebuggingEnabled: true,
  },
};

export default config;
