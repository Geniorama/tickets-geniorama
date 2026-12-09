"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessagesSquare } from "lucide-react";
import { useChat } from "@/providers/chat-provider";
import { UnreadBadge } from "./unread-badge";

/**
 * Acceso directo al chat desde cualquier pantalla, fijo abajo a la izquierda.
 *
 * Solo donde no hay barra lateral (`lg:hidden`): en el ordenador el menú ya
 * tiene «Chat» siempre a la vista y el botón sobraría. Con el contador de
 * pendientes, que en el móvil es lo que dice que alguien escribió.
 *
 * Va por debajo del menú desplegable (z-20 frente a su fondo, z-30) para no
 * pintarse encima de él.
 */
export function ChatFab() {
  const pathname = usePathname();
  const unread = useChat()?.totalUnread ?? 0;

  // Ya se está en el chat, o este usuario no tiene
  if (!pathname || pathname === "/chat" || pathname.startsWith("/chat/")) return null;

  return (
    <Link
      href="/chat"
      aria-label={unread > 0 ? `Abrir el chat (${unread} mensajes sin leer)` : "Abrir el chat"}
      className="no-print fixed bottom-6 left-4 z-20 flex h-[3.25rem] items-center gap-2 rounded-full px-4 text-sm font-semibold shadow-lg lg:hidden"
      style={{ backgroundColor: "#fd1384", color: "#ffffff", boxShadow: "0 12px 28px rgba(253,19,132,0.4)", textDecoration: "none" }}
    >
      <MessagesSquare className="h-5 w-5" aria-hidden />
      Chat
      {unread > 0 && <UnreadBadge count={unread} inverted />}
    </Link>
  );
}
