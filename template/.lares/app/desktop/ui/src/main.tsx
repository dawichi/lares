import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { DESKTOP, invoke, type LaunchInfo } from "./ipc.ts";
import { checkViews, runSelfTest } from "./self-test.ts";

const root = document.getElementById("root");
const render = () => {
  if (root === null) return;
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
};

const info = await invoke<LaunchInfo>("launch_info").catch(() => null);
if (info?.mode === "self-test" && root !== null) {
  const mode = DESKTOP ? "desktop" : "web";
  const checks = [...(await runSelfTest(mode)), ...(await checkViews(root, render))];
  await invoke("self_test_report", { checks });
} else {
  render();
}
