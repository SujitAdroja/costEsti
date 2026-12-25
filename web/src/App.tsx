import { createContext, useContext, useEffect, useState } from "react";
import { api } from "./api";
import CompanyPage from "./pages/Company";
import PricesPage from "./pages/Prices";
import ProjectPage from "./pages/Project";
import ProjectsPage from "./pages/Projects";

export type Route = { page: "projects" } | { page: "project"; id: number; tab?: string } | { page: "company" } | { page: "prices" };

interface Ctx {
  meta: any;
  go: (r: Route) => void;
  toast: (msg: string, bad?: boolean) => void;
}
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, "");
  const [a, b, c] = h.split("/");
  if (a === "project" && b) return { page: "project", id: Number(b), tab: c };
  if (a === "company") return { page: "company" };
  if (a === "prices") return { page: "prices" };
  return { page: "projects" };
}
function toHash(r: Route) {
  if (r.page === "project") return `#/project/${r.id}${r.tab ? `/${r.tab}` : ""}`;
  return `#/${r.page}`;
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseHash());
  const [meta, setMeta] = useState<any>(null);
  const [toastMsg, setToast] = useState<{ msg: string; bad?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    api.get("/api/meta").then(setMeta).catch((e) => setError(String(e.message ?? e)));
  }, []);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const go = (r: Route) => {
    location.hash = toHash(r);
  };
  const toast = (msg: string, bad?: boolean) => setToast({ msg, bad });

  return (
    <AppCtx.Provider value={{ meta, go, toast }}>
      <div className="topbar">
        <div className="brand" onClick={() => go({ page: "projects" })}>
          <span className="brand-dot" /> Hosting Cost Advisor
        </div>
        <div className="nav">
          <button className={route.page === "projects" || route.page === "project" ? "active" : ""} onClick={() => go({ page: "projects" })}>
            Projects
          </button>
          <button className={route.page === "company" ? "active" : ""} onClick={() => go({ page: "company" })}>
            Company hosting
          </button>
          <button className={route.page === "prices" ? "active" : ""} onClick={() => go({ page: "prices" })}>
            Prices & features
          </button>
        </div>
        <div className="spacer" />
        {meta && <span className="pill">Document reader: {meta.aiReader ? `Claude (${meta.aiReader})` : "built-in rules"}</span>}
        {meta && <span className="pill">DB: {meta.db === "pglite" ? "embedded PostgreSQL" : "PostgreSQL"}</span>}
      </div>
      <div className="page">
        {error && <div className="notice bad">Cannot reach the API: {error}. Is the server running on port 3001?</div>}
        {meta && route.page === "projects" && <ProjectsPage />}
        {meta && route.page === "project" && <ProjectPage key={route.id} id={route.id} tab={route.tab} />}
        {meta && route.page === "company" && <CompanyPage />}
        {meta && route.page === "prices" && <PricesPage />}
      </div>
      {toastMsg && <div className={`toast ${toastMsg.bad ? "bad" : ""}`}>{toastMsg.msg}</div>}
    </AppCtx.Provider>
  );
}
