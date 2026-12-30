import { appDisplayName } from "@lares/core";
import { useEffect } from "react";
import { Failed, Loading } from "./components/common.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { Shell } from "./components/Shell.tsx";
import { Toaster } from "./components/ui/toast.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { ZoomIndicator } from "./components/ZoomIndicator.tsx";
import { identity } from "./lib/identity.ts";
import { routeLabel } from "./lib/route-label.ts";
import { homeRoute, startRoute } from "./lib/start-route.ts";
import { Surface } from "./personal/Surface.tsx";
import { setRouteNamer, useRoute } from "./router.ts";
import { type LocalSettings, SettingsProvider, useSettings } from "./settings.tsx";
import { useVault, VaultProvider } from "./vault.tsx";
import { AgendaPage } from "./views/Agenda.tsx";
import { AreasPage, NotePage } from "./views/Areas.tsx";
import { BudgetPage, LEDGER } from "./views/Budget.tsx";
import { ChangesPage } from "./views/Changes.tsx";
import { Daily } from "./views/Daily.tsx";
import { DataPage } from "./views/Data.tsx";
import { GroupPage } from "./views/Groups.tsx";
import { IssuesPage } from "./views/Issues.tsx";
import { Knowledge } from "./views/Knowledge.tsx";
import { SettingsPage } from "./views/Settings.tsx";
import { ViewsPage } from "./views/Views.tsx";

function Page() {
  const { state } = useVault();
  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const { startPage } = useSettings();
  const ledger = snapshot?.modules.has(LEDGER) === true;
  const profile = identity(snapshot?.manifest, ledger);
  const files = state.kind === "ready" ? state.files : new Map();
  // The page this brain opens on, chosen in Settings on this computer, wins over the brain's own `dashboard.home`;
  // a choice that no longer matches a page (an area or view that is gone) falls back to it.
  const context = snapshot === null ? null : { snapshot, files, ledger };
  const chosen = context === null ? null : startRoute(startPage, context);
  const route = useRoute(chosen ?? homeRoute(profile.home, context));
  // The choice is per brain, and which brain this is takes a moment: the start address waits for it, so the
  // brain's own home page doesn't flash first.
  // Back names the page it returns to (area and tab, note, view), read from the vault as it is now.
  const names = { snapshot, files, links: profile.links };
  setRouteNamer((to) => routeLabel(to, names));

  return (
    <Shell route={route}>
      <ErrorBoundary
        resetKey={window.location.hash}
        fallback={(message) => <Failed what="This page couldn't be shown." message={message} />}
      >
        {route.view === "settings" ? (
          <SettingsPage />
        ) : state.kind === "loading" ? (
          <Loading />
        ) : state.kind === "failed" ? (
          <Failed what="Your brain can't be read, so nothing from it is shown." message={state.message} />
        ) : route.view === "daily" ? (
          <Daily state={state} />
        ) : route.view === "knowledge" ? (
          <Knowledge state={state} />
        ) : route.view === "agenda" ? (
          <AgendaPage snapshot={state.snapshot} files={state.files} today={state.today} mode={route.mode} />
        ) : route.view === "areas" ? (
          <AreasPage snapshot={state.snapshot} files={state.files} area={route.area} tab={route.tab} />
        ) : route.view === "groups" ? (
          <GroupPage snapshot={state.snapshot} files={state.files} slug={route.slug} />
        ) : route.view === "note" ? (
          <NotePage snapshot={state.snapshot} files={state.files} path={route.path} />
        ) : route.view === "views" ? (
          <ViewsPage snapshot={state.snapshot} files={state.files} name={route.name} />
        ) : route.view === "budget" && state.snapshot.modules.has(LEDGER) ? (
          <BudgetPage snapshot={state.snapshot} today={state.today} />
        ) : route.view === "budget" ? (
          // Without finance-ledger the route doesn't exist: the same as any unknown address.
          <AgendaPage snapshot={state.snapshot} files={state.files} today={state.today} mode={undefined} />
        ) : route.view === "changes" ? (
          <ChangesPage today={state.today} commit={route.commit} />
        ) : route.view === "data" ? (
          <DataPage
            snapshot={state.snapshot}
            kind={route.kind}
            name={route.name}
            line={route.line}
            tablePath={route.tablePath}
          />
        ) : (
          <IssuesPage snapshot={state.snapshot} />
        )}
      </ErrorBoundary>
    </Shell>
  );
}

function OwnerDashboard() {
  const { state } = useVault();
  const name = appDisplayName(state.kind === "ready" ? state.snapshot.manifest : null);
  useEffect(() => {
    document.title = name;
  }, [name]);
  return (
    <>
      <ErrorBoundary fallback={() => <Page />}>
        <Surface>
          <Page />
        </Surface>
      </ErrorBoundary>
      <ZoomIndicator />
    </>
  );
}

export function App(props: { readonly settings: LocalSettings; readonly brainScope: string | null }) {
  return (
    <Toaster>
      <TooltipProvider delayDuration={300}>
        <VaultProvider>
          <SettingsProvider initial={props.settings} brainScope={props.brainScope}>
            <OwnerDashboard />
          </SettingsProvider>
        </VaultProvider>
      </TooltipProvider>
    </Toaster>
  );
}
