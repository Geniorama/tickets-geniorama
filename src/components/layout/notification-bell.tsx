"use client";

import { useState, useEffect, useRef, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import {
  getNotifications,
  markAsRead,
  markSubjectAsRead,
  markAllAsRead,
  type NotificationItem,
} from "@/actions/notification.actions";
import { runAction } from "@/lib/run-action";
import { groupNotifications, type NotificationGroup } from "@/lib/notification-groups";

function timeAgo(date: Date | string): string {
  const diff = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (diff < 60) return "ahora";
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export function NotificationBell({ initialUnreadCount }: { initialUnreadCount: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [isPending, startTransition] = useTransition();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const groups = groupNotifications(notifications);

  // Cerrar al hacer clic fuera
  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  /*
   * Al entrar en una página, al volver a la pestaña y cada 60 s: marca leído lo
   * de lo que se está viendo y trae el contador.
   *
   * Es un `fetch` y no un Server Action a propósito: los Server Actions corren
   * en fila por navegador, y un sondeo colgado dejaba sin respuesta a todos los
   * botones de la app. Aquí tiene tiempo límite y no corre con la pestaña
   * oculta: lo que llega sin que nadie lo mire sigue sin leer.
   */
  useEffect(() => {
    if (isOpen) return;
    let cancelled = false;

    async function refresh() {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/notifications/read", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: pathname }),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) return;
        const { count } = (await res.json()) as { count: number };
        if (!cancelled && typeof count === "number") setUnreadCount(count);
      } catch {
        // Sin red o lento: se reintenta en el siguiente ciclo.
      }
    }

    void refresh();
    const interval = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [isOpen, pathname]);

  async function handleToggle() {
    const opening = !isOpen;
    setIsOpen(opening);
    if (opening) {
      // El contador viene del servidor, no de la lista: la lista puede tener
      // tope y el número de la campana debe ser el real.
      const r = await runAction(() => getNotifications(), { timeoutMs: 15_000 });
      if (!r.ok) {
        // Se muestra la lista vacía en vez de dejar el panel cargando para siempre.
        setLoaded(true);
        return;
      }
      setNotifications(r.data.items);
      setUnreadCount(r.data.unreadCount);
      setLoaded(true);
    }
  }

  async function handleGroupClick(group: NotificationGroup<NotificationItem>) {
    if (group.unread) {
      // Marcarlo como leído no debe impedir abrir el enlace.
      const [latest] = group.items;
      const r = await runAction(
        () => (latest.link ? markSubjectAsRead(group.key) : markAsRead(latest.id)),
        { timeoutMs: 8_000 },
      );
      if (r.ok) {
        const ids = new Set(group.items.map((n) => n.id));
        setNotifications((prev) =>
          prev.map((item) => (ids.has(item.id) ? { ...item, isRead: true } : item))
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    }
    setIsOpen(false);
    if (group.link) router.push(group.link);
  }

  function handleMarkAll() {
    startTransition(async () => {
      const r = await runAction(() => markAllAsRead(), { timeoutMs: 15_000 });
      if (!r.ok) return;
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    });
  }

  const badge = Math.min(unreadCount, 99);

  return (
    <div ref={dropdownRef} style={{ position: "relative" }}>
      {/* Botón campana */}
      <button
        onClick={handleToggle}
        title="Notificaciones"
        aria-label="Notificaciones"
        className="h-10 w-10 sm:h-8 sm:w-8"
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "0.5rem",
          border: "none",
          background: "none",
          cursor: "pointer",
          color: isOpen ? "#fd1384" : "var(--app-icon-color)",
        }}
      >
        <Bell className="h-5 w-5 sm:h-[1.125rem] sm:w-[1.125rem]" />
        {unreadCount > 0 && (
          <span
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              transform: "translate(35%, -35%)",
              backgroundColor: "#fd1384",
              color: "#fff",
              fontSize: "0.6rem",
              fontWeight: 700,
              lineHeight: 1,
              padding: "0.2rem 0.28rem",
              borderRadius: "9999px",
              minWidth: "1rem",
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            {badge}{unreadCount > 99 ? "+" : ""}
          </span>
        )}
      </button>

      {/* Dropdown */}
      {isOpen && (
        <div
          className="mobile-popover"
          style={{
            position: "absolute",
            top: "calc(100% + 0.625rem)",
            right: 0,
            width: "22rem",
            maxHeight: "30rem",
            backgroundColor: "var(--app-card-bg)",
            border: "1px solid var(--app-border)",
            borderRadius: "0.75rem",
            boxShadow: "0 8px 32px rgba(0,0,0,0.18)",
            zIndex: 200,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {/* Cabecera */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0.875rem 1rem",
              borderBottom: "1px solid var(--app-border)",
              flexShrink: 0,
            }}
          >
            <span style={{ fontSize: "0.9rem", fontWeight: 600, color: "var(--app-body-text)" }}>
              Notificaciones
            </span>
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAll}
                disabled={isPending}
                style={{
                  fontSize: "0.75rem",
                  color: "#fd1384",
                  background: "none",
                  border: "none",
                  cursor: isPending ? "not-allowed" : "pointer",
                  opacity: isPending ? 0.5 : 1,
                  fontWeight: 500,
                  padding: 0,
                }}
              >
                Marcar todo como leído
              </button>
            )}
          </div>

          {/* Lista */}
          <div style={{ overflowY: "auto", flex: 1 }}>
            {!loaded ? (
              <p
                style={{
                  padding: "2rem 1rem",
                  textAlign: "center",
                  fontSize: "0.875rem",
                  color: "var(--app-text-muted)",
                }}
              >
                Cargando…
              </p>
            ) : notifications.length === 0 ? (
              <div style={{ padding: "2.5rem 1rem", textAlign: "center" }}>
                <Bell
                  style={{
                    width: "1.75rem",
                    height: "1.75rem",
                    color: "var(--app-text-muted)",
                    margin: "0 auto 0.625rem",
                    display: "block",
                  }}
                />
                <p style={{ fontSize: "0.875rem", color: "var(--app-text-muted)" }}>
                  Sin notificaciones
                </p>
              </div>
            ) : (
              groups.map((g) => (
                <button
                  key={`${g.unread}-${g.key}`}
                  onClick={() => handleGroupClick(g)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "0.75rem 1rem",
                    border: "none",
                    borderBottom: "1px solid var(--app-border)",
                    cursor: "pointer",
                    backgroundColor: !g.unread ? "transparent" : "rgba(253,19,132,0.05)",
                    display: "flex",
                    gap: "0.625rem",
                    alignItems: "flex-start",
                  }}
                >
                  {/* Punto no leído */}
                  <span
                    style={{
                      width: "0.5rem",
                      height: "0.5rem",
                      borderRadius: "9999px",
                      backgroundColor: !g.unread ? "transparent" : "#fd1384",
                      flexShrink: 0,
                      marginTop: "0.3125rem",
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p
                      style={{
                        fontSize: "0.8125rem",
                        fontWeight: g.unread ? 600 : 400,
                        color: "var(--app-body-text)",
                        marginBottom: "0.125rem",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {g.heading}
                    </p>
                    <p
                      style={{
                        fontSize: "0.75rem",
                        color: g.unread && g.hasMention && g.items.length > 1 ? "#fd1384" : "var(--app-text-muted)",
                        overflow: "hidden",
                        display: "-webkit-box",
                        WebkitBoxOrient: "vertical",
                        WebkitLineClamp: 2,
                      }}
                    >
                      {g.detail}
                    </p>
                  </div>
                  <span
                    style={{
                      fontSize: "0.6875rem",
                      color: "var(--app-text-muted)",
                      flexShrink: 0,
                      marginTop: "0.125rem",
                    }}
                  >
                    {timeAgo(g.items[0].createdAt)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
