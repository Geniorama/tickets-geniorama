import { Suspense } from "react";
import { getRequiredSession } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { countUnreadSubjects } from "@/lib/notification-read";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { OverdueAlertLoader } from "@/components/layout/overdue-alert-loader";
import { TimerProvider } from "@/providers/timer-provider";
import type { ActiveTimer } from "@/providers/timer-provider";
import { findRunningTimerForUser } from "@/lib/time-entries";
import { getAccessibleApps, getGrants } from "@/lib/access/can";
import { agentChatAvailableFor } from "@/lib/agent-chat";
import { clientMemberships } from "@/lib/chat/access";
import { isStaff } from "@/lib/roles";
import { FeedbackWidget } from "@/components/feedback/feedback-widget";
import { GeniaWhatsAppBanner } from "@/components/layout/genia-whatsapp-banner";
import { clientHasPlanFeature } from "@/lib/plans.server";
import { consentAccepted, consentRequired } from "@/lib/genia/policy";
import { PushSync } from "@/components/layout/push-sync";
import { VAPID_PUBLIC_KEY } from "@/lib/push/config";

// Evitar que Next.js cachee el layout protegido en el cliente.
// Sin esto, después del logout el router cache puede servir el dashboard
// sin pasar por el middleware de autenticación.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getRequiredSession();
  const userId = session.user.id;

  // Queries ligeras: count + findFirst — no bloquean significativamente
  const [unreadCount, runningTimer, me, apps, levels, agentChat, hasChat] = await Promise.all([
    countUnreadSubjects(userId),
    // Los registros de tiempo son polimórficos: una sola consulta cubre
    // tickets y tareas, y el título de la entidad se resuelve dentro.
    findRunningTimerForUser(userId),
    prisma.user.findUnique({
      where: { id: userId },
      select: { avatarUrl: true, whatsappPhone: true, whatsappConsentVersion: true },
    }),
    getAccessibleApps(session.user),
    getGrants(userId),
    // El chat con el agente: al equipo siempre; a los clientes con el agente en su plan.
    agentChatAvailableFor(userId).catch(() => false),
    isStaff(session.user.role) ||
      clientMemberships(userId).then((m) => m.length > 0).catch(() => false),
  ]);

  // El banner de GENIA: clientes con el agente en su plan a quienes les falta el
  // número o aceptar la política. El plan solo se consulta si les falta algo.
  const geniaPending =
    consentRequired(session.user.role) &&
    !(me?.whatsappPhone && consentAccepted(me.whatsappConsentVersion)) &&
    (await clientHasPlanFeature(userId, "aiAgent").catch(() => false));

  const initialTimers: ActiveTimer[] = runningTimer
    ? [
        {
          type: runningTimer.type,
          resourceId: runningTimer.id,
          ...(runningTimer.type === "task" ? { projectId: runningTimer.projectId } : {}),
          title: runningTimer.title,
          startedAt: runningTimer.startedAt.toISOString(),
        },
      ]
    : [];

  return (
    <TimerProvider initialTimers={initialTimers}>
      <DashboardShell
        role={session.user.role}
        apps={apps}
        levels={levels}
        features={[...(agentChat ? ["agentChat" as const] : []), ...(hasChat ? ["chat" as const] : [])]}
        user={session.user}
        avatarUrl={me?.avatarUrl ?? null}
        unreadCount={unreadCount}
      >
        <Suspense fallback={null}>
          <OverdueAlertLoader userId={userId} />
        </Suspense>
        {geniaPending && <GeniaWhatsAppBanner userId={userId} hasPhone={Boolean(me?.whatsappPhone)} />}
        {children}
        <FeedbackWidget aboveGenia={agentChat} />
        <PushSync publicKey={VAPID_PUBLIC_KEY} />
      </DashboardShell>
    </TimerProvider>
  );
}
