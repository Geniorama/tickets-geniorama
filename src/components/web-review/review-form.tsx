"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createWebReview, updateWebReview } from "@/actions/web-review.actions";
import { runAction } from "@/lib/run-action";

type Option = { id: string; name: string };
type ProjectOption = Option & { companyId: string | null };
type SiteOption = Option & { companyId: string; domain: string };

type Initial = {
  id: string;
  name: string;
  url: string;
  environment: "TEST" | "PRODUCTION";
  companyId: string | null;
  projectId: string | null;
  siteId: string | null;
};

const inputClass =
  "w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500";

export function ReviewForm({
  companies,
  projects,
  sites,
  review,
}: {
  companies: Option[];
  projects: ProjectOption[];
  sites: SiteOption[];
  review?: Initial;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState(review?.url ?? "");
  const [companyId, setCompanyId] = useState(review?.companyId ?? "");
  const [projectId, setProjectId] = useState(review?.projectId ?? "");
  const [siteId, setSiteId] = useState(review?.siteId ?? "");

  const visibleProjects = companyId ? projects.filter((p) => p.companyId === companyId) : projects;
  const visibleSites = companyId ? sites.filter((s) => s.companyId === companyId) : sites;

  function pickSite(id: string) {
    setSiteId(id);
    const site = sites.find((s) => s.id === id);
    if (!site) return;
    if (!companyId) setCompanyId(site.companyId);
    if (!url) setUrl(`https://${site.domain}`);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    const input = {
      name: String(form.get("name") ?? ""),
      url,
      environment: (form.get("environment") === "PRODUCTION" ? "PRODUCTION" : "TEST") as "TEST" | "PRODUCTION",
      companyId: companyId || null,
      projectId: projectId || null,
      siteId: siteId || null,
    };
    startTransition(async () => {
      const out = await runAction(() => (review ? updateWebReview(review.id, input) : createWebReview(input)), { timeoutMs: 60_000 });
      if (!out.ok) return setError(out.error);
      if (!out.data.ok) return setError(out.data.error);
      router.push(`/revisiones/${review?.id ?? ("id" in out.data ? out.data.id : "")}`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5 max-w-2xl">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Nombre <span className="text-red-500">*</span>
          </label>
          <input name="name" required defaultValue={review?.name} placeholder="Ej: Rediseño home — ronda 1" className={inputClass} />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Entorno</label>
          <select name="environment" defaultValue={review?.environment ?? "TEST"} className={inputClass}>
            <option value="TEST">Pruebas</option>
            <option value="PRODUCTION">Producción</option>
          </select>
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          URL a revisar <span className="text-red-500">*</span>
        </label>
        <input
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://pruebas.cliente.com"
          className={inputClass}
        />
        <p className="text-xs text-gray-400 mt-1">
          Debe ser pública (no localhost ni redes internas). La revisión es de solo lectura: los formularios del sitio no se envían.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Empresa</label>
          <select value={companyId} onChange={(e) => { setCompanyId(e.target.value); setProjectId(""); setSiteId(""); }} className={inputClass}>
            <option value="">Interna (sin empresa)</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Proyecto</label>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={inputClass}>
            <option value="">Ninguno</option>
            {visibleProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Sitio registrado</label>
          <select value={siteId} onChange={(e) => pickSite(e.target.value)} className={inputClass}>
            <option value="">Ninguno</option>
            {visibleSites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      </div>
      <p className="text-xs text-gray-400 -mt-2">
        Los clientes de la empresa (o del proyecto) podrán ver y comentar esta revisión con su cuenta.
      </p>

      {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="btn-m bg-accent text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-accent-dark transition-colors disabled:opacity-60"
        >
          {pending ? "Guardando…" : review ? "Guardar cambios" : "Crear revisión"}
        </button>
        <button type="button" onClick={() => router.back()} className="px-4 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-100">
          Cancelar
        </button>
      </div>
    </form>
  );
}
