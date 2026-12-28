import {
  LayoutDashboard, Ticket, Building2, Users, BookOpen, CreditCard,
  BarChart3, FolderKanban, ListTodo, TrendingUp, Server as ServerIcon, Globe,
  KeyRound, Plug, Sparkles, Repeat, Webhook, LayoutList, LayoutTemplate,
  CalendarClock, Wrench, Briefcase, ShieldCheck, Handshake, Target, Receipt,
  History, FileText, MessageSquare, Gauge, MessagesSquare, MessageCircle, ScanSearch,
} from "lucide-react";
import { GenieIcon } from "@/components/ui/genie-icon";
import type { AppKey, Role } from "@/generated/prisma";

/**
 * Configuración de navegación: qué secciones tiene cada módulo y qué se muestra
 * siempre. Vive aparte de `src/lib/access/apps.ts` a propósito — aquel es el
 * registro de permisos que consume el servidor y no debe arrastrar iconos.
 *
 * El acceso al módulo lo decide `getAccessibleApps()`. El filtro `roles` de
 * cada sección es un segundo tamiz para las que, dentro de un módulo abierto,
 * siguen siendo internas (plantillas de ticket, recurrentes…).
 */

export type NavCapability = "ver" | "crear" | "editar" | "gestionar";

export type NavSection = {
  href: string;
  label: string;
  icon: React.ElementType;
  /** Si se omite, la ve cualquiera que tenga el módulo. */
  roles?: readonly Role[];
  /**
   * Nivel mínimo dentro del módulo. Sin esto, el menú ofrecería enlaces que al
   * pulsarlos redirigen al dashboard — por ejemplo, «Plantillas» a alguien con
   * nivel Lectura en Proyectos.
   */
  requires?: NavCapability;
  /** Marca la sección de entrada del módulo. */
  isRoot?: boolean;
  /**
   * Para las herramientas transversales que trabajan sobre un módulo: solo se
   * ofrecen a quien tenga alguno de estos. El Panel y el asistente no le dicen
   * nada a quien solo lleva Facturación.
   */
  anyApp?: readonly AppKey[];
  /** Solo si el usuario tiene esta función (la resuelve el layout en servidor). */
  feature?: NavFeature;
};

/** Funciones que dependen del plan o de la configuración, no del rol. */
export type NavFeature = "agentChat" | "chat";

const STAFF = ["ADMINISTRADOR", "COLABORADOR"] as const;
const ADMIN = ["ADMINISTRADOR"] as const;
/** Los módulos donde vive el trabajo del día a día: tickets y tareas. */
export const WORK_APPS = ["TICKETS", "PROYECTOS"] as const satisfies readonly AppKey[];

/** Icono de cada módulo en el lanzador y en la cabecera del sidebar. */
export const APP_ICONS: Record<AppKey, React.ElementType> = {
  TICKETS:         Ticket,
  PROYECTOS:       FolderKanban,
  INFRAESTRUCTURA: Wrench,
  PORTAL:          Briefcase,
  ADMIN:           ShieldCheck,
  CRM:             Handshake,
  FACTURACION:     Receipt,
  PORTAL_FACTURACION: Receipt,
};

export const APP_SECTIONS: Record<AppKey, NavSection[]> = {
  TICKETS: [
    { href: "/tickets",             label: "Tickets",     icon: Ticket,         isRoot: true },
    { href: "/tickets/plantillas",  label: "Plantillas de ticket", icon: LayoutTemplate, roles: STAFF },
    { href: "/admin/tickets-recurrentes", label: "Recurrentes", icon: Repeat, roles: STAFF, requires: "gestionar" },
    { href: "/reportes",            label: "Reportes de tickets", icon: BarChart3 },
  ],
  PROYECTOS: [
    { href: "/proyectos",                 label: "Proyectos",   icon: FolderKanban,   isRoot: true },
    { href: "/proyectos/reportes",        label: "Reportes de proyectos", icon: BarChart3 },
    { href: "/revisiones",                label: "Revisión web", icon: ScanSearch },
    { href: "/tareas",                    label: "Tareas",      icon: ListTodo,       roles: STAFF },
    { href: "/tareas/plantillas",         label: "Plantillas de tarea", icon: LayoutTemplate, roles: STAFF, requires: "editar" },
    { href: "/admin/tareas-recurrentes",  label: "Recurrentes", icon: Repeat,         roles: ADMIN, requires: "gestionar" },
  ],
  INFRAESTRUCTURA: [
    { href: "/admin/sitios",    label: "Sitios y apps", icon: Globe,      isRoot: true, requires: "ver" },
    { href: "/admin/servicios", label: "Servicios",     icon: ServerIcon, requires: "ver" },
  ],
  PORTAL: [
    { href: "/mis-empresas",  label: "Mis empresas",  icon: Building2,  isRoot: true },
    { href: "/mis-planes",    label: "Mis planes",    icon: CreditCard },
    { href: "/mis-servicios", label: "Mis servicios", icon: ServerIcon },
    { href: "/informes",      label: "Informes",      icon: FileText, roles: ["CLIENTE"] },
  ],
  ADMIN: [
    { href: "/admin/users",         label: "Usuarios",      icon: Users,      isRoot: true, requires: "gestionar" },
    { href: "/admin/companies",     label: "Empresas",      icon: Building2, requires: "gestionar" },
    { href: "/admin/plans",         label: "Planes",        icon: BookOpen, requires: "gestionar" },
    { href: "/admin/estadisticas",  label: "Productividad", icon: TrendingUp, requires: "gestionar" },
    { href: "/admin/integraciones", label: "Integraciones del equipo", icon: Plug, requires: "gestionar" },
    { href: "/admin/actividad",     label: "Actividad",     icon: History, requires: "gestionar" },
    { href: "/admin/feedback",      label: "Feedback",      icon: MessageSquare, requires: "gestionar" },
    { href: "/admin/conversaciones", label: "Conversaciones del agente", icon: MessagesSquare, requires: "gestionar" },
  ],
  CRM: [
    { href: "/crm", label: "Cuentas", icon: Handshake, isRoot: true, requires: "ver" },
    { href: "/crm/oportunidades", label: "Oportunidades", icon: Target, requires: "ver" },
    { href: "/crm/contactos", label: "Contactos", icon: Users, requires: "ver" },
  ],
  FACTURACION: [
    { href: "/facturacion", label: "Cobros", icon: Receipt, isRoot: true, requires: "ver" },
  ],
  PORTAL_FACTURACION: [
    { href: "/mi-facturacion", label: "Mis facturas", icon: Receipt, isRoot: true, requires: "ver" },
  ],
};

/**
 * Lo que no pertenece a ningún módulo: herramientas y páginas de cuenta que
 * acompañan al usuario esté donde esté.
 */
export const ALWAYS_VISIBLE: NavSection[] = [
  { href: "/dashboard",    label: "Inicio",       icon: LayoutDashboard },
  { href: "/gerencial",    label: "Gerencia",     icon: Gauge, roles: ["ADMINISTRADOR"], anyApp: ["FACTURACION"] },
  { href: "/panel",        label: "Panel",        icon: LayoutList,    roles: STAFF, anyApp: WORK_APPS },
  // El equipo siempre; un cliente, si está en el chat de algún proyecto
  { href: "/chat",         label: "Chat",         icon: MessageCircle, roles: ["CLIENTE", ...STAFF], feature: "chat" },
  { href: "/mi-asistente", label: "GENIA", icon: GenieIcon, roles: ["CLIENTE", ...STAFF], feature: "agentChat" },
  { href: "/boveda",       label: "Bóveda",       icon: KeyRound },
  { href: "/agendar",      label: "Agendar",      icon: CalendarClock },
  { href: "/integraciones",label: "Mis integraciones", icon: Webhook },
  { href: "/novedades",    label: "Novedades",    icon: Sparkles },
];

/** Rutas que pertenecen a un módulo pero no son sección propia del menú. */
const EXTRA_PREFIXES: Partial<Record<AppKey, string[]>> = {
  PROYECTOS: ["/proyectos", "/tareas", "/revisiones", "/admin/tareas-recurrentes"],
  TICKETS:   ["/tickets", "/reportes", "/admin/tickets-recurrentes"],
  INFRAESTRUCTURA: ["/admin/sitios", "/admin/servicios"],
  PORTAL:    ["/mis-empresas", "/mis-planes", "/mis-servicios", "/informes"],
  ADMIN:     ["/admin/users", "/admin/companies", "/admin/plans", "/admin/estadisticas", "/admin/integraciones", "/admin/actividad", "/admin/feedback", "/admin/conversaciones"],
  CRM:       ["/crm"],
  FACTURACION: ["/facturacion"],
  PORTAL_FACTURACION: ["/mi-facturacion"],
};

/**
 * A qué módulo pertenece una ruta. Devuelve null para lo transversal, que no
 * cambia la app activa: entrar a la Bóveda no debe sacarte de Proyectos.
 *
 * El orden importa: `/admin/tareas-recurrentes` es de PROYECTOS aunque cuelgue
 * de `/admin`, así que se comprueba el prefijo más largo primero.
 */
export function appForPath(pathname: string): AppKey | null {
  const candidatos: { app: AppKey; prefix: string }[] = [];

  for (const [app, prefixes] of Object.entries(EXTRA_PREFIXES) as [AppKey, string[]][]) {
    for (const prefix of prefixes) {
      if (pathname === prefix || pathname.startsWith(prefix + "/")) {
        candidatos.push({ app, prefix });
      }
    }
  }

  if (candidatos.length === 0) return null;
  candidatos.sort((a, b) => b.prefix.length - a.prefix.length);
  return candidatos[0].app;
}
