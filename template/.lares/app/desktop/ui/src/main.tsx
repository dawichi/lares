import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { invoke, type LaunchInfo } from "./ipc.ts";
import { runSelfTest } from "./self-test.ts";

const root = document.getElementById("root");
const info = await invoke<LaunchInfo>("launch_info").catch(() => null);
if (info?.mode === "self-test") {
  const checks = await runSelfTest();
  await invoke("self_test_report", { checks });
} else if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
