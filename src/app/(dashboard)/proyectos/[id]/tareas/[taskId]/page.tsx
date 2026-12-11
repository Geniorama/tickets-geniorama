import { notFound, redirect } from "next/navigation";
import { getRequiredSession, isStaff } from "@/lib/auth-helpers";
import { isAdmin } from "@/lib/roles";
import { canClientAccessTask, isStaffInvolvedInTasks } from "@/lib/task-access";
import { prisma } from "@/lib/prisma";
import { linkedTo, notLinkedTo } from "@/lib/vault-links";
import { TaskDetail } from "@/components/projects/task-detail";
import { BackButton } from "@/components/ui/back-button";
import { ActivityPanel } from "@/components/ui/activity-panel";
import { TaskChecklistPanel } from "@/components/ui/checklist-panel";
import { ProjectVaultPanel } from "@/components/vault/project-vault-panel";
import { ProjectAttachmentsPanel } from "@/components/projects/project-attachments-panel";
import { listComments } from "@/lib/comments";
import { listAttachments } from "@/lib/attachments";
import { listChecklists } from "@/lib/checklists";
import { listTimeEntries } from "@/lib/time-entries";
import type { InfoTab } from "@/components/ui/info-tabs";
import { clientHasPlanFeature } from "@/lib/plans.server";

export async function generateMetadata({ params }: { params: Promise<{ id: string; taskId: string }> }) {
  const { taskId } = await params;
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { title: true } });
  return { title: task?.title ?? "Tarea" };
}

export default async function TaskPage({
  params,
}: {
  params: Promise<{ id: string; taskId: string }>;
}) {
  const { id: projectId, taskId } = await params;
  const session = await getRequiredSession();
  const { id: userId, role } = session.user;
  const staff = isStaff(role);
  const admin = isAdmin(role);
  const client = !staff && !admin;

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      project: { select: { id: true, name: true, companyId: true, isPrivate: true, isDraft: true, createdById: true } },
      assignedTo: { select: { id: true, name: true } },
      reviewers: { select: { id: true, name: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });

  if (!task || task.projectId !== projectId) notFound();
  // Un proyecto en borrador solo existe para quien lo creó, sea cual sea su rol
  if (task.project?.isDraft && task.project.createdById !== userId) notFound();

  // Los borradores son privados: solo su creador puede verlos
  if (task.isDraft && task.createdById !== userId) notFound();

  const moveableProjects = admin
    ? await prisma.project.findMany({
        // Destinos para mover: activos y publicados
        where: { id: { not: projectId }, isActive: true, isDraft: false },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];

  // Access control
  if (admin) {
    // always allowed
  } else if (staff) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { managerId: true },
    });
    const hasAccess =
      project?.managerId === userId ||
      task.assignedToId === userId ||
      (await isStaffInvolvedInTasks([taskId], userId));
    if (!hasAccess) notFound();
  } else {
    // CLIENTE: cualquier tarea publicada de un proyecto que puede ver, o si lo
    // involucraron (mención o revisor) en un proyecto de su empresa.
    const hasAccess = await canClientAccessTask(taskId, userId);
    if (!hasAccess) redirect(`/proyectos/${projectId}`);
  }

  // Comentarios y adjuntos viven en tablas compartidas; se cargan una vez
  // superado el control de acceso de arriba.
  // Quien llega a una tarea de un proyecto privado sin ser miembro (responsable,
  // revisor o mencionado) ve la tarea, no el proyecto: nada de enlazarlo.
  const projectOpen =
    admin || !task.project?.isPrivate
      ? !client || !task.project?.isPrivate
      : !client &&
        !!(await prisma.projectMember.findUnique({
          where: { projectId_userId: { projectId, userId } },
          select: { userId: true },
        }));

  const [comments, attachments, checklists, timeEntries] = await Promise.all([
    listComments({ entityType: "TASK", entityId: taskId, includeInternal: true }),
    listAttachments("TASK", taskId),
    listChecklists({ entityType: "TASK", entityId: taskId }),
    listTimeEntries({ entityType: "TASK", entityId: taskId }),
  ]);

  // Configuración general del proyecto (accesos + adjuntos), visible también aquí.
  // La Bóveda es visible solo para el creador y los usuarios con los que se comparte.
  // Los clientes no ven esta sección: su acceso es a la tarea, no al proyecto.
  const vaultVisibility = { OR: [{ createdById: userId }, { sharedWith: { some: { userId } } }] };

  const [projectAttachments, linkedVaultEntries, availableVaultEntries] = client
    ? [[], [], []]
    : await Promise.all([
        listAttachments("PROJECT", projectId),
        prisma.vaultEntry.findMany({
          where: { ...linkedTo({ entityType: "PROJECT", entityId: projectId }), ...vaultVisibility },
          select: { id: true, title: true, username: true, url: true },
          orderBy: { title: "asc" },
        }),
        prisma.vaultEntry.findMany({
          where: { ...notLinkedTo({ entityType: "PROJECT", entityId: projectId }), ...vaultVisibility },
          select: { id: true, title: true, username: true, url: true },
          orderBy: { title: "asc" },
        }),
      ]);

  const canManageProject = staff || admin;

  // Configuración general del proyecto (Bóveda y archivos), como pestañas de la
  // ficha. Interna: un cliente no las ve.
  const projectTabs: InfoTab[] = client
    ? []
    : [
        {
          id: "boveda-proyecto",
          label: "Bóveda del proyecto",
          summary: linkedVaultEntries.length > 0 ? String(linkedVaultEntries.length) : null,
          content: (
            <ProjectVaultPanel
              projectId={projectId}
              linkedEntries={linkedVaultEntries}
              availableEntries={availableVaultEntries}
              canManage={canManageProject}
            />
          ),
        },
        {
          id: "archivos-proyecto",
          label: "Archivos del proyecto",
          summary: projectAttachments.length > 0 ? String(projectAttachments.length) : null,
          content: (
            <ProjectAttachmentsPanel
              projectId={projectId}
              attachments={projectAttachments}
              canManage={canManageProject}
            />
          ),
        },
      ];

  return (
    <div>
      <div style={{ marginBottom: "1rem" }}>
        {/* Un cliente con acceso a la tarea de un proyecto privado no puede
            abrir el proyecto: se le devuelve al listado */}
        <BackButton
          fallback={
            projectOpen ? `/proyectos/${projectId}` : "/tareas"
          }
        />
      </div>
      <TaskDetail
        task={{ ...task, comments, attachments, timeEntries }}
        session={session}
        projects={moveableProjects}
        canOpenProject={projectOpen}
        checklistSlot={
          <TaskChecklistPanel
            key="checklist"
            taskId={taskId}
            projectId={projectId}
            initialChecklists={checklists}
            canDelete={admin}
            readOnly={client}
          />
        }
        activitySlot={<ActivityPanel entityType="TASK" entityId={taskId} />}
        checklistItemCount={checklists.reduce((n, c) => n + c.items.length, 0)}
        checklistCheckedCount={checklists.reduce((n, c) => n + c.items.filter((i) => i.isChecked).length, 0)}
        projectTabs={projectTabs}
        clientAiTools={client && (await clientHasPlanFeature(userId, "aiTools"))}
      />
    </div>
  );
}
