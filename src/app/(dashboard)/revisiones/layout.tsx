import { requireModule } from "@/lib/access/can";

// La revisión web vive dentro de Proyectos: mismo módulo, mismas fronteras.
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireModule("PROYECTOS");
  return children;
}
