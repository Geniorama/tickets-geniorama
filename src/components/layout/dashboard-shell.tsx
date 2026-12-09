"use client";

import { useEffect, useState } from "react";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { FloatingTimer } from "./floating-timer";
import { ChatFab } from "@/components/chat/chat-fab";
import { InstallAppBanner } from "./install-app";
import { AgentChatFab } from "@/components/agent-chat/agent-chat-fab";
import { TourController } from "@/components/tour/tour-controller";
import { ChatProvider } from "@/providers/chat-provider";
import type { Session } from "next-auth";
import type { AccessLevel, AppKey, Role } from "@/generated/prisma";
import type { NavFeature } from "./nav-config";

const COLLAPSED_KEY = "sidebar-collapsed";

export function DashboardShell({
  role,
  apps,
  levels,
  features,
  user,
  avatarUrl,
  unreadCount,
  children,
}: {
  role: Role;
  /** Módulos concedidos, resueltos en servidor. */
  apps: AppKey[];
  levels: Partial<Record<AppKey, AccessLevel>>;
  features: NavFeature[];
  user: Session["user"];
  avatarUrl?: string | null;
  unreadCount: number;
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setCollapsed(window.localStorage.getItem(COLLAPSED_KEY) === "1");
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch {}
      return next;
    });
  }

  return (
    <ChatProvider userId={user.id} enabled={features.includes("chat")}>
      <div className="flex h-dvh" style={{ backgroundColor: "var(--app-sidebar-bg)" }}>
        {/* Backdrop mobile */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/50 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <Sidebar
          role={role}
          apps={apps}
          levels={levels}
          features={features}
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          collapsed={collapsed}
          onToggleCollapsed={toggleCollapsed}
        />

        <div className="flex flex-col flex-1 overflow-hidden min-w-0">
          <Topbar
            user={user}
            avatarUrl={avatarUrl}
            unreadCount={unreadCount}
            onMenuClick={() => setSidebarOpen((v) => !v)}
          />
          <InstallAppBanner />
          <main
            className="flex-1 overflow-y-auto p-4 md:p-6"
            style={{ backgroundColor: "var(--app-content-bg)" }}
          >
            {children}
          </main>
        </div>

        <FloatingTimer />
        {features.includes("chat") && <ChatFab />}
        {features.includes("agentChat") && <AgentChatFab large={role !== "CLIENTE"} />}
        <TourController role={role} />
      </div>
    </ChatProvider>
  );
}
