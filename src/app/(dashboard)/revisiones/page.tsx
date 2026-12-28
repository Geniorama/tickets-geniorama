import Link from "next/link";
import { Plus, ScanSearch, ExternalLink, MessageSquare } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getRequiredSession } from "@/lib/auth-helpers";
import { canManageReviews, reviewVisibilityWhere } from "@/lib/web-review/access";

export const metadata = { title: "Revisión web" };

export default async function RevisionesPage() {
  const session = await getRequiredSession();
  const [where, canManage] = await Promise.all([
    reviewVisibilityWhere(session.user),
    canManageReviews(session.user),
  ]);

  const reviews = await prisma.webReview.findMany({
    where,
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    take: 200,
    select: {
      id: true, name: true, url: true, environment: true, status: true, shareEnabled: true,
      company: { select: { name: true } },
      project: { select: { name: true } },
      _count: { select: { comments: { where: { parentId: null, status: "OPEN" } } } },
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Revisión web</h1>
          <p className="text-sm text-gray-500 mt-1">
            Revisa un sitio en pruebas o producción y deja comentarios sobre la propia página.
          </p>
        </div>
        {canManage && (
          <Link
            href="/revisiones/new"
            className="btn-m inline-flex items-center gap-1.5 bg-accent text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-accent-dark transition-colors"
          >
            <Plus className="w-4 h-4" />
            Nueva revisión
          </Link>
        )}
      </div>

      {reviews.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <ScanSearch className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500 font-medium">Aún no hay revisiones</p>
          <p className="text-sm text-gray-400 mt-1">
            {canManage
              ? "Crea una con la URL de pruebas o de producción y comparte el enlace con el cliente."
              : "Cuando el equipo abra una revisión de tus sitios, aparecerá aquí."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {reviews.map((r) => (
            <Link
              key={r.id}
              href={`/revisiones/${r.id}`}
              className="block bg-white rounded-xl border border-gray-200 p-4 hover:border-accent transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold text-gray-900 truncate">{r.name}</h2>
                <span
                  className={`shrink-0 text-xs font-medium px-2 py-0.5 rounded-full ${
                    r.environment === "PRODUCTION" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"
                  }`}
                >
                  {r.environment === "PRODUCTION" ? "Producción" : "Pruebas"}
                </span>
              </div>
              <p className="mt-1 flex items-center gap-1 text-xs text-gray-500 truncate">
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span className="truncate">{r.url}</span>
              </p>
              <p className="mt-2 text-xs text-gray-400 truncate">
                {[r.company?.name, r.project?.name].filter(Boolean).join(" · ") || "Interna"}
              </p>
              <div className="mt-3 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1 text-gray-600">
                  <MessageSquare className="w-3.5 h-3.5" />
                  {r._count.comments} abierto{r._count.comments === 1 ? "" : "s"}
                </span>
                <span className="text-gray-400">
                  {r.status === "CLOSED" ? "Cerrada" : r.shareEnabled ? "Enlace público activo" : "Abierta"}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
