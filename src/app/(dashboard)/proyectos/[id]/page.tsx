import { notFound } from "next/navigation";
import { getRequiredSession, isStaff } from "@/lib/auth-helpers";
import { isAdmin } from "@/lib/roles";
import { getClientAccessibleTaskIds, isStaffInvolvedInTasks } from "@/lib/task-access";
import { prisma } from "@/lib/prisma";
import { linkedTo, notLinkedTo } from "@/lib/vault-links";
import { ProjectDetail } from "@/components/projects/project-detail";
import { ActivityPanel } from "@/components/ui/activity-panel";
import { BackButton } from "@/components/ui/back-button";
import { CollaboratorSchedulingCard } from "@/components/collaborator/collaborator-scheduling-card";
import { clientHasPrioritySupport, clientHasPlanFeature } from "@/lib/plans.server";
import { canClientAccessProject } from "@/lib/project-access";
import { withCommentCounts } from "@/lib/comments";
import { listAttachments } from "@/lib/attachments";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id }, select: { name: true } });
  return { title: project?.name ?? "Proyecto" };
}

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const { id: projectId } = await params;
  const session = await getRequiredSession();
  const { id: userId, role } = session.user;
  const sp = await searchParams;
  const staff = isStaff(role);
  const admin = isAdmin(role);

  const rawView = sp.view;
  const view =
    rawView === "kanban"
      ? "kanban"
      : rawView === "calendario"
      ? "calendario"
      : "lista";

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      company: { select: { id: true, name: true } },
      manager: { select: { name: true } },
      createdBy: { select: { name: true } },
      members: { select: { userId: true } },
      tasks: {
        // Los borradores son privados: cada quien solo ve los suyos
        where: { OR: [{ isDraft: false }, { createdById: userId }] },
        include: {
          assignedTo: { select: { name: true } },
          createdBy: { select: { name: true } },
          project: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!project) notFound();
  // Un proyecto en borrador solo existe para quien lo creó, sea cual sea su rol
  if (project.isDraft && project.createdById !== userId) notFound();

  // Vault entries linked to this project, visibles solo para el creador y los compartidos
  const vaultVisibility = {
    OR: [
      { createdById: userId },
      { sharedWith: { some: { userId } } },
    ],
  };

  const linkedVaultEntries = await prisma.vaultEntry.findMany({
    where: {
      ...linkedTo({ entityType: "PROJECT", entityId: projectId }),
      ...vaultVisibility,
    },
    select: { id: true, title: true, username: true, url: true },
    orderBy: { title: "asc" },
  });

  // Available vault entries to link (only for staff/admin)
  const availableVaultEntries = (staff || admin)
    ? await prisma.vaultEntry.findMany({
        where: {
          ...notLinkedTo({ entityType: "PROJECT", entityId: projectId }),
          ...vaultVisibility,
        },
        select: { id: true, title: true, username: true, url: true },
        orderBy: { title: "asc" },
      })
    : [];

  // Access control
  const memberIds = project.members.map((m) => m.userId);
  if (admin) {
    // always allowed
  } else if (project.isPrivate) {
    // Proyecto privado: solo miembros explícitos
    if (!memberIds.includes(userId)) notFound();
  } else if (staff) {
    // Proyecto público: debe ser manager, tener tareas asignadas o que lo
    // hayan involucrado (mención o revisor) en alguna
    const hasAccess =
      project.managerId === userId ||
      project.tasks.some((t) => t.assignedToId === userId) ||
      (await isStaffInvolvedInTasks(project.tasks.map((t) => t.id), userId));
    if (!hasAccess) notFound();
  } else {
    // CLIENTE proyecto público: debe pertenecer a la empresa del proyecto.
    // Misma regla que usa el informe con IA (lib/project-access).
    if (!(await canClientAccessProject(projectId, userId))) notFound();
  }

  // El cliente enlaza al detalle de las tareas que puede abrir
  const isClient = !staff && !admin;
  const accessibleTaskIds = isClient
    ? [...(await getClientAccessibleTaskIds(project.tasks.map((t) => t.id), userId))]
    : [];

  // Conteo de comentarios y adjuntos: ya no vienen por relación, las tablas
  // son compartidas.
  const [tasks, attachments] = await Promise.all([
    withCommentCounts("TASK", project.tasks),
    listAttachments("PROJECT", projectId),
  ]);

  // Los links prioritarios del responsable, solo con soporte prioritario en el plan
  const priorityUnlocked = !isClient || (await clientHasPrioritySupport(userId));

  return (
    <div style={{ padding: "1.5rem" }}>
      <div style={{ marginBottom: "1rem" }}>
        <BackButton fallback="/proyectos" />
      </div>
      <ProjectDetail
        project={{ ...project, tasks, attachments }}
        view={view as "lista" | "kanban" | "calendario"}
        isAdmin={admin}
        isStaff={staff}
        isClient={isClient}
        accessibleTaskIds={accessibleTaskIds}
        linkedVaultEntries={linkedVaultEntries}
        availableVaultEntries={availableVaultEntries}
        clientAiTools={isClient && (await clientHasPlanFeature(userId, "aiTools"))}
        activitySlot={<ActivityPanel entityType="PROJECT" entityId={projectId} />}
        schedulingSlot={
          <CollaboratorSchedulingCard
            userId={project.managerId}
            category="PROYECTOS"
            heading="Agenda una llamada con el responsable del proyecto"
            priorityUnlocked={priorityUnlocked}
          />
        }
      />
    </div>
  );
}
