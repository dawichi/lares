import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { Shell } from "./components/Shell.tsx";
import { Failed, Loading } from "./components/ui.tsx";
import { useRoute } from "./router.ts";
import { useVault, VaultProvider } from "./vault.tsx";
import { AgendaPage } from "./views/Agenda.tsx";
import { AreasPage } from "./views/Areas.tsx";
import { ChangesPage } from "./views/Changes.tsx";
import { DataPage } from "./views/Data.tsx";
import { IssuesPage } from "./views/Issues.tsx";
import { ViewsPage } from "./views/Views.tsx";

function Page() {
  const route = useRoute();
  const { state } = useVault();
  return (
    <Shell route={route}>
      <ErrorBoundary resetKey={window.location.hash} fallback={(message) => <Failed message={message} />}>
        {state.kind === "loading" ? (
          <Loading />
        ) : state.kind === "failed" ? (
          <Failed message={state.message} />
        ) : route.view === "agenda" ? (
          <AgendaPage snapshot={state.snapshot} today={state.today} mode={route.mode} />
        ) : route.view === "areas" ? (
          <AreasPage snapshot={state.snapshot} files={state.files} area={route.area} />
        ) : route.view === "views" ? (
          <ViewsPage snapshot={state.snapshot} name={route.name} />
        ) : route.view === "changes" ? (
          <ChangesPage today={state.today} commit={route.commit} />
        ) : route.view === "data" ? (
          <DataPage snapshot={state.snapshot} kind={route.kind} name={route.name} />
        ) : (
          <IssuesPage snapshot={state.snapshot} />
        )}
      </ErrorBoundary>
    </Shell>
  );
}

export function App() {
  return (
    <VaultProvider>
      <Page />
    </VaultProvider>
  );
}
