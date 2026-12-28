"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, Check, CheckCircle2, Copy, ExternalLink, Link2, Lock, MessageSquarePlus, MousePointer2,
  Monitor, Pencil, RotateCcw, Smartphone, Tablet, Trash2, Unlock,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import {
  addReviewComment, deleteReviewComment, deleteWebReview, getProxyToken, listReviewComments,
  setReviewCommentStatus, setWebReviewShare, setWebReviewStatus,
} from "@/actions/web-review.actions";
import { runAction } from "@/lib/run-action";
import type { NewAnchor, ReviewComment, ReviewRef } from "@/lib/web-review/types";

type Device = "desktop" | "tablet" | "mobile";
const DEVICE_WIDTH: Record<Device, string> = { desktop: "100%", tablet: "768px", mobile: "390px" };

type Pending = NewAnchor;

export type WorkspaceReview = {
  id: string;
  name: string;
  url: string;
  environment: "TEST" | "PRODUCTION";
  status: "OPEN" | "CLOSED";
  shareEnabled: boolean;
  shareToken: string | null;
};

const GUEST_KEY = "rv-guest";

function readGuest(): { name: string; email: string } {
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    if (raw) {
      const v = JSON.parse(raw) as { name?: string; email?: string };
      return { name: v.name ?? "", email: v.email ?? "" };
    }
  } catch {
    /* sin almacenamiento: se pide cada vez */
  }
  return { name: "", email: "" };
}

export function ReviewWorkspace({
  review,
  initialToken,
  initialComments,
  reviewRef,
  mode: access,
  currentUserId,
  canManage,
  canResolve,
}: {
  review: WorkspaceReview;
  initialToken: string;
  initialComments: ReviewComment[];
  reviewRef: ReviewRef;
  mode: "member" | "guest";
  currentUserId: string | null;
  canManage: boolean;
  canResolve: boolean;
}) {
  const router = useRouter();
  const guest = access === "guest";
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const entry = useMemo(() => {
    const u = new URL(review.url);
    return u.pathname + u.search;
  }, [review.url]);

  const [token, setToken] = useState(initialToken);
  const [frameSrc, setFrameSrc] = useState(`/rv/${initialToken}${entry}`);
  const [currentPath, setCurrentPath] = useState(entry);
  const [comments, setComments] = useState<ReviewComment[]>(initialComments);
  const [status, setStatus] = useState(review.status);
  const [mode, setMode] = useState<"browse" | "comment">("browse");
  const [device, setDevice] = useState<Device>("desktop");
  const [pending, setPending] = useState<Pending | null>(null);
  const [draft, setDraft] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [scope, setScope] = useState<"page" | "all">("page");
  const [showResolved, setShowResolved] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [guestInfo, setGuestInfo] = useState(() => (typeof window === "undefined" ? { name: "", email: "" } : readGuest()));
  const [share, setShare] = useState({ enabled: review.shareEnabled, token: review.shareToken });
  const [shareOpen, setShareOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, startTransition] = useTransition();

  const closed = status === "CLOSED";

  // Numeración estable: el orden de creación entre todos los comentarios raíz.
  const roots = useMemo(() => comments.filter((c) => !c.parentId), [comments]);
  const numbered = useMemo(() => roots.map((c, i) => ({ ...c, n: i + 1 })), [roots]);
  const repliesOf = useCallback((id: string) => comments.filter((c) => c.parentId === id), [comments]);

  // ── Comunicación con el iframe ────────────────────────────────────────
  const send = useCallback((msg: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage({ rv: 1, ...msg }, "*");
  }, []);

  const pagePins = useMemo(
    () =>
      numbered
        .filter((c) => c.pagePath === currentPath)
        .map((c) => ({
          id: c.id, n: c.n, status: c.status, selector: c.selector,
          offsetX: c.offsetX, offsetY: c.offsetY, docX: c.docX, docY: c.docY,
        })),
    [numbered, currentPath],
  );

  useEffect(() => send({ type: "rv:pins", pins: pagePins }), [pagePins, send]);
  useEffect(() => send({ type: "rv:mode", mode: closed ? "browse" : mode }), [mode, closed, send]);
  useEffect(() => send({ type: "rv:focus", id: activeId }), [activeId, send]);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const d = e.data as { rv?: number; type?: string } & Record<string, unknown>;
      if (!d || d.rv !== 1) return;

      if (d.type === "rv:ready") {
        setCurrentPath(String(d.path ?? "/"));
        setPending(null);
      } else if (d.type === "rv:pick") {
        setPending({
          pagePath: "",
          selector: (d.selector as string) || null,
          offsetX: d.offsetX as number,
          offsetY: d.offsetY as number,
          docX: d.docX as number,
          docY: d.docY as number,
          viewportWidth: d.viewportWidth as number,
        });
        setActiveId(null);
      } else if (d.type === "rv:pin-click") {
        setActiveId(String(d.id));
        document.getElementById(`rv-thread-${d.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } else if (d.type === "rv:blocked") {
        setNotice("Durante la revisión los formularios del sitio están desactivados.");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Esc cancela el comentario en curso o sale del modo comentar.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (pending) setPending(null);
      else setMode("browse");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // ── Sincronización ────────────────────────────────────────────────────
  const refresh = useCallback(async () => {
    const out = await runAction(() => listReviewComments(reviewRef));
    if (out.ok && out.data.ok) {
      setComments(out.data.comments);
      setStatus(out.data.status);
    }
  }, [reviewRef]);

  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  // La llave del proxy dura 12 h: se renueva antes de que caduque.
  useEffect(() => {
    const t = setInterval(async () => {
      const out = await runAction(() => getProxyToken(reviewRef));
      if (out.ok && out.data.ok) setToken(out.data.token);
    }, 6 * 60 * 60 * 1000);
    return () => clearInterval(t);
  }, [reviewRef]);

  // ── Acciones ──────────────────────────────────────────────────────────
  function goTo(path: string) {
    if (path === currentPath) return;
    setFrameSrc(`/rv/${token}${path}`);
    setCurrentPath(path);
  }

  function submitComment() {
    if (!pending) return;
    if (guest && guestInfo.name.trim().length < 2) return setNotice("Escribe tu nombre para comentar.");
    const anchor = { ...pending, pagePath: currentPath };
    startTransition(async () => {
      const out = await runAction(() =>
        addReviewComment(reviewRef, { body: draft, anchor, guest: guest ? guestInfo : undefined }),
      );
      if (!out.ok) return setNotice(out.error);
      if (!out.data.ok) return setNotice(out.data.error);
      if (guest) {
        try { localStorage.setItem(GUEST_KEY, JSON.stringify(guestInfo)); } catch { /* sin almacenamiento */ }
      }
      const created = out.data.comment;
      setComments((prev) => [...prev, created]);
      setPending(null);
      setDraft("");
      setMode("browse");
      setActiveId(created.id);
    });
  }

  function reply(parentId: string, body: string, done: () => void) {
    if (guest && guestInfo.name.trim().length < 2) return setNotice("Escribe tu nombre para comentar.");
    startTransition(async () => {
      const out = await runAction(() =>
        addReviewComment(reviewRef, { body, parentId, guest: guest ? guestInfo : undefined }),
      );
      if (!out.ok) return setNotice(out.error);
      if (!out.data.ok) return setNotice(out.data.error);
      if (guest) {
        try { localStorage.setItem(GUEST_KEY, JSON.stringify(guestInfo)); } catch { /* sin almacenamiento */ }
      }
      const created = out.data.comment;
      setComments((prev) => [...prev, created]);
      done();
    });
  }

  function toggleResolved(c: ReviewComment) {
    const next = c.status === "OPEN" ? "RESOLVED" : "OPEN";
    setComments((prev) => prev.map((x) => (x.id === c.id ? { ...x, status: next } : x)));
    startTransition(async () => {
      const out = await runAction(() => setReviewCommentStatus(reviewRef, c.id, next));
      if (!out.ok || !out.data.ok) {
        setNotice(out.ok ? (out.data as { error: string }).error : out.error);
        void refresh();
      }
    });
  }

  function remove(c: ReviewComment) {
    if (!confirm("¿Eliminar este comentario?")) return;
    startTransition(async () => {
      const out = await runAction(() => deleteReviewComment(reviewRef, c.id));
      if (!out.ok || !out.data.ok) return setNotice(out.ok ? (out.data as { error: string }).error : out.error);
      setComments((prev) => prev.filter((x) => x.id !== c.id && x.parentId !== c.id));
    });
  }

  function changeShare(change: { enabled?: boolean; rotate?: boolean }) {
    startTransition(async () => {
      const out = await runAction(() => setWebReviewShare(review.id, change));
      if (!out.ok || !out.data.ok) return setNotice(out.ok ? (out.data as { error: string }).error : out.error);
      setShare({ enabled: out.data.shareEnabled, token: out.data.shareToken });
    });
  }

  function toggleStatus() {
    const next = closed ? "OPEN" : "CLOSED";
    startTransition(async () => {
      const out = await runAction(() => setWebReviewStatus(review.id, next));
      if (!out.ok || !out.data.ok) return setNotice(out.ok ? (out.data as { error: string }).error : out.error);
      setStatus(next);
      router.refresh();
    });
  }

  function removeReview() {
    if (!confirm("¿Eliminar la revisión y todos sus comentarios? No se puede deshacer.")) return;
    startTransition(async () => {
      const out = await runAction(() => deleteWebReview(review.id));
      if (!out.ok || !out.data.ok) return setNotice(out.ok ? (out.data as { error: string }).error : out.error);
      router.push("/revisiones");
      router.refresh();
    });
  }

  const shareUrl =
    share.enabled && share.token && typeof window !== "undefined" ? `${window.location.origin}/r/${share.token}` : null;

  async function copyShare() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setNotice("No se pudo copiar. Selecciona el enlace y cópialo a mano.");
    }
  }

  const visible = numbered.filter(
    (c) => (scope === "all" || c.pagePath === currentPath) && (showResolved || c.status === "OPEN"),
  );
  const openCount = numbered.filter((c) => c.status === "OPEN").length;

  return (
    <div className={`flex flex-col min-h-[480px] bg-gray-100 ${guest ? "h-dvh" : "h-[calc(100dvh-6.5rem)] -m-4 md:-m-6"}`}>
      {/* Barra superior */}
      <div className="flex flex-wrap items-center gap-2 bg-white border-b border-gray-200 px-3 py-2">
        {!guest && (
          <Link href="/revisiones" className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100" title="Volver">
            <ArrowLeft className="w-4 h-4" />
          </Link>
        )}
        <div className="min-w-0 mr-2">
          <h1 className="text-sm font-semibold text-gray-900 truncate">{review.name}</h1>
          <p className="text-xs text-gray-500 truncate">
            <span className={review.environment === "PRODUCTION" ? "text-red-600" : "text-amber-600"}>
              {review.environment === "PRODUCTION" ? "Producción" : "Pruebas"}
            </span>
            {" · "}
            {currentPath}
          </p>
        </div>

        <div className="flex items-center gap-1 ml-auto">
          <div className="flex rounded-lg border border-gray-200 overflow-hidden">
            <button
              onClick={() => setMode("browse")}
              className={`px-2.5 py-1.5 text-xs font-medium flex items-center gap-1 ${mode === "browse" ? "bg-gray-900 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
            >
              <MousePointer2 className="w-3.5 h-3.5" /> Navegar
            </button>
            <button
              onClick={() => !closed && setMode("comment")}
              disabled={closed}
              title={closed ? "La revisión está cerrada" : "Haz clic en la página para comentar"}
              className={`px-2.5 py-1.5 text-xs font-medium flex items-center gap-1 disabled:opacity-40 ${mode === "comment" ? "bg-accent text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" /> Comentar
            </button>
          </div>

          <div className="hidden sm:flex rounded-lg border border-gray-200 overflow-hidden">
            {([["desktop", Monitor], ["tablet", Tablet], ["mobile", Smartphone]] as const).map(([d, Icon]) => (
              <button
                key={d}
                onClick={() => setDevice(d)}
                title={d === "desktop" ? "Escritorio" : d === "tablet" ? "Tableta" : "Móvil"}
                className={`px-2 py-1.5 ${device === d ? "bg-gray-900 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          <a
            href={review.url}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
            title="Abrir el sitio en otra pestaña"
          >
            <ExternalLink className="w-4 h-4" />
          </a>

          {canManage && (
            <>
              <div className="relative">
                <button
                  onClick={() => setShareOpen((v) => !v)}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-1"
                >
                  <Link2 className="w-3.5 h-3.5" /> Compartir
                </button>
                {shareOpen && (
                  <div className="absolute right-0 top-full mt-1 z-30 w-80 rounded-xl border border-gray-200 bg-white p-3 shadow-lg space-y-2">
                    <label className="flex items-center justify-between text-sm text-gray-700">
                      Enlace público
                      <input
                        type="checkbox"
                        checked={share.enabled}
                        disabled={busy}
                        onChange={(e) => changeShare({ enabled: e.target.checked })}
                      />
                    </label>
                    <p className="text-xs text-gray-500">
                      Cualquiera con el enlace puede ver el sitio y comentar dejando su nombre. Los clientes de la empresa ya entran con su cuenta.
                    </p>
                    {shareUrl && (
                      <>
                        <div className="flex gap-1">
                          <input readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} className="flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-1 text-xs text-gray-700" />
                          <button onClick={copyShare} className="px-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50" title="Copiar">
                            {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                          </button>
                        </div>
                        <button onClick={() => changeShare({ rotate: true })} disabled={busy} className="text-xs text-gray-500 hover:text-red-600">
                          Generar un enlace nuevo (el actual deja de funcionar)
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              <Link href={`/revisiones/${review.id}/edit`} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100" title="Editar">
                <Pencil className="w-4 h-4" />
              </Link>
              <button onClick={toggleStatus} disabled={busy} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100" title={closed ? "Reabrir revisión" : "Cerrar revisión"}>
                {closed ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              </button>
              <button onClick={removeReview} disabled={busy} className="p-1.5 rounded-lg text-gray-500 hover:bg-red-50 hover:text-red-600" title="Eliminar revisión">
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {notice && <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-xs text-amber-800">{notice}</div>}
      {closed && (
        <div className="bg-gray-100 border-b border-gray-200 px-3 py-1.5 text-xs text-gray-600">
          Revisión cerrada: puedes consultar los comentarios, pero ya no se admiten nuevos.
        </div>
      )}

      <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
        {/* Sitio */}
        <div className="flex-1 min-h-0 min-w-0 overflow-auto p-3 flex justify-center">
          <iframe
            ref={iframeRef}
            key={frameSrc}
            src={frameSrc}
            title={`Revisión de ${review.name}`}
            // Sin allow-same-origin: el sitio revisado no puede tocar nuestra sesión.
            sandbox="allow-scripts allow-popups allow-modals"
            onLoad={() => {
              send({ type: "rv:mode", mode: closed ? "browse" : mode });
              send({ type: "rv:pins", pins: pagePins });
            }}
            className="bg-white h-full rounded-lg border border-gray-200 shadow-sm transition-[width]"
            style={{ width: DEVICE_WIDTH[device], maxWidth: "100%" }}
          />
        </div>

        {/* Comentarios */}
        <aside className="lg:w-80 xl:w-96 shrink-0 max-h-[45%] lg:max-h-none border-t lg:border-t-0 lg:border-l border-gray-200 bg-white flex flex-col">
          <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-gray-900">
              Comentarios <span className="text-gray-400 font-normal">· {openCount} abierto{openCount === 1 ? "" : "s"}</span>
            </p>
            <div className="flex gap-1 text-xs">
              <button onClick={() => setScope(scope === "page" ? "all" : "page")} className="px-2 py-1 rounded-md bg-gray-100 text-gray-600 hover:bg-gray-200">
                {scope === "page" ? "Esta página" : "Todas"}
              </button>
              <button onClick={() => setShowResolved((v) => !v)} className={`px-2 py-1 rounded-md ${showResolved ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
                Resueltos
              </button>
            </div>
          </div>

          <div ref={listRef} className="flex-1 overflow-y-auto p-3 space-y-3">
            {pending && (
              <div className="rounded-lg border-2 border-accent bg-pink-50/40 p-2.5 space-y-2">
                <p className="text-xs font-medium text-gray-700">Nuevo comentario en este punto</p>
                {guest && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={guestInfo.name}
                      onChange={(e) => setGuestInfo((g) => ({ ...g, name: e.target.value }))}
                      placeholder="Tu nombre *"
                      className="border border-gray-300 rounded-md px-2 py-1 text-xs"
                    />
                    <input
                      value={guestInfo.email}
                      onChange={(e) => setGuestInfo((g) => ({ ...g, email: e.target.value }))}
                      placeholder="Correo (opcional)"
                      className="border border-gray-300 rounded-md px-2 py-1 text-xs"
                    />
                  </div>
                )}
                <textarea
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submitComment(); }}
                  rows={3}
                  placeholder="Describe lo que hay que cambiar…"
                  className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm text-gray-900 resize-y"
                />
                <div className="flex justify-end gap-1.5">
                  <button onClick={() => { setPending(null); setDraft(""); }} className="px-2.5 py-1 text-xs rounded-md text-gray-600 hover:bg-gray-100">
                    Cancelar
                  </button>
                  <button
                    onClick={submitComment}
                    disabled={busy || !draft.trim()}
                    className="px-3 py-1 text-xs rounded-md bg-accent text-white font-medium hover:bg-accent-dark disabled:opacity-50"
                  >
                    Comentar
                  </button>
                </div>
              </div>
            )}

            {!pending && !closed && visible.length === 0 && (
              <p className="text-sm text-gray-400 text-center py-8">
                {mode === "comment"
                  ? "Haz clic en cualquier punto de la página para dejar un comentario."
                  : "Sin comentarios aquí. Pulsa «Comentar» y haz clic sobre la página."}
              </p>
            )}

            {visible.map((c) => (
              <Thread
                key={c.id}
                c={c}
                n={c.n}
                replies={repliesOf(c.id)}
                active={activeId === c.id}
                otherPage={c.pagePath !== currentPath ? c.pagePath : null}
                canResolve={canResolve}
                canComment={!closed}
                canDeleteAny={canManage}
                currentUserId={currentUserId}
                onSelect={() => { setActiveId(c.id); if (c.pagePath !== currentPath) goTo(c.pagePath); }}
                onResolve={() => toggleResolved(c)}
                onDelete={remove}
                onReply={reply}
                busy={busy}
              />
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Thread({
  c, n, replies, active, otherPage, canResolve, canComment, canDeleteAny, currentUserId, onSelect, onResolve, onDelete, onReply, busy,
}: {
  c: ReviewComment;
  n: number;
  replies: ReviewComment[];
  active: boolean;
  otherPage: string | null;
  canResolve: boolean;
  canComment: boolean;
  canDeleteAny: boolean;
  currentUserId: string | null;
  onSelect: () => void;
  onResolve: () => void;
  onDelete: (c: ReviewComment) => void;
  onReply: (parentId: string, body: string, done: () => void) => void;
  busy: boolean;
}) {
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const resolved = c.status === "RESOLVED";
  const mayDelete = (x: ReviewComment) => canDeleteAny || (!!currentUserId && x.authorId === currentUserId);

  return (
    <div
      id={`rv-thread-${c.id}`}
      onClick={onSelect}
      className={`rounded-lg border p-2.5 cursor-pointer transition-colors ${active ? "border-accent bg-pink-50/40" : "border-gray-200 hover:border-gray-300"} ${resolved ? "opacity-70" : ""}`}
    >
      <div className="flex items-start gap-2">
        <span className={`mt-0.5 w-5 h-5 shrink-0 rounded-full text-[11px] font-bold text-white flex items-center justify-center ${resolved ? "bg-gray-500" : "bg-accent"}`}>
          {resolved ? <Check className="w-3 h-3" /> : n}
        </span>
        <div className="min-w-0 flex-1">
          <Entry c={c} />
          {otherPage && <p className="text-[11px] text-gray-400 truncate">en {otherPage}</p>}
        </div>
        <div className="flex gap-0.5" onClick={(e) => e.stopPropagation()}>
          {canResolve && (
            <button onClick={onResolve} title={resolved ? "Reabrir" : "Marcar como resuelto"} className="p-1 rounded text-gray-400 hover:text-green-600 hover:bg-gray-100">
              {resolved ? <RotateCcw className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            </button>
          )}
          {mayDelete(c) && (
            <button onClick={() => onDelete(c)} title="Eliminar" className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-gray-100">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {replies.length > 0 && (
        <div className="mt-2 ml-7 space-y-2 border-l-2 border-gray-100 pl-2.5">
          {replies.map((r) => (
            <div key={r.id} className="flex items-start gap-1">
              <div className="min-w-0 flex-1"><Entry c={r} /></div>
              {mayDelete(r) && (
                <button onClick={(e) => { e.stopPropagation(); onDelete(r); }} title="Eliminar" className="p-1 rounded text-gray-300 hover:text-red-600">
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {canComment && (
        <div className="mt-2 ml-7" onClick={(e) => e.stopPropagation()}>
          {replying ? (
            <div className="space-y-1.5">
              <textarea
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={2}
                placeholder="Responder…"
                className="w-full border border-gray-300 rounded-md px-2 py-1 text-sm text-gray-900 resize-y"
              />
              <div className="flex justify-end gap-1.5">
                <button onClick={() => { setReplying(false); setText(""); }} className="px-2 py-0.5 text-xs text-gray-500 hover:bg-gray-100 rounded">Cancelar</button>
                <button
                  disabled={busy || !text.trim()}
                  onClick={() => onReply(c.id, text, () => { setText(""); setReplying(false); })}
                  className="px-2.5 py-0.5 text-xs rounded bg-accent text-white disabled:opacity-50"
                >
                  Responder
                </button>
              </div>
            </div>
          ) : (
            <button onClick={() => setReplying(true)} className="text-xs text-gray-400 hover:text-accent">Responder</button>
          )}
        </div>
      )}
    </div>
  );
}

function Entry({ c }: { c: ReviewComment }) {
  return (
    <>
      <p className="text-xs text-gray-500">
        <span className="font-medium text-gray-800">{c.authorName}</span>
        {c.isGuest && <span className="ml-1 text-gray-400">(invitado)</span>}
        {c.isTeam && <span className="ml-1 text-accent">· equipo</span>}
        <span className="ml-1 text-gray-400">
          · {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true, locale: es })}
        </span>
      </p>
      <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{c.body}</p>
    </>
  );
}
