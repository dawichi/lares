import { effectivePreferences } from "@lares/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { DESKTOP, invoke, type LaunchInfo } from "./ipc.ts";
import { checkViews, runSelfTest } from "./self-test.ts";
import { applyDocumentPreferences, EMPTY_SETTINGS, loadLocalSettings } from "./settings.tsx";

const root = document.getElementById("root");
const info = await invoke<LaunchInfo>("launch_info").catch(() => null);
// The self-test starts from the built-in defaults, so it never depends on (or keeps) a user's settings.
const settings = info?.mode === "self-test" ? EMPTY_SETTINGS : await loadLocalSettings();
// Theme and density before the first paint (the vault's own defaults apply once it has loaded).
applyDocumentPreferences(effectivePreferences(settings.preferences, {}));

const render = () => {
  if (root === null) return;
  createRoot(root).render(
    <StrictMode>
      <App settings={settings} />
    </StrictMode>,
  );
};

if (info?.mode === "self-test" && root !== null) {
  const mode = DESKTOP ? "desktop" : "web";
  const checks = [...(await runSelfTest(mode)), ...(await checkViews(root, render))];
  await invoke("self_test_report", { checks });
} else {
  render();
}
