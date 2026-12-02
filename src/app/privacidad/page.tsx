import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { isAdmin } from "@/lib/roles";
import { GENIA_POLICY } from "@/lib/genia/policy";

/**
 * Política de privacidad para los mensajes por WhatsApp y GENIA.
 *
 * BORRADOR pendiente de revisión legal. Antes de poner `published: true` en
 * `src/lib/genia/policy.ts` hay que reemplazar cada <Pendiente> y confirmar la
 * lista de proveedores y los plazos.
 */

export const dynamic = "force-dynamic";
export const metadata = { title: "Política de privacidad — Geniorama" };

function Pendiente({ children }: { children: React.ReactNode }) {
  return (
    <mark style={{ backgroundColor: "var(--tone-amber-bg)", color: "var(--tone-amber-fg)", border: "1px solid var(--tone-amber-bd)", borderRadius: "0.25rem", padding: "0 0.25rem" }}>
      [PENDIENTE: {children}]
    </mark>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginTop: "1.75rem" }}>
      <h2 style={{ margin: "0 0 0.5rem", fontSize: "1rem", fontWeight: 700 }}>{title}</h2>
      {children}
    </section>
  );
}

const list: React.CSSProperties = { margin: "0.5rem 0 0", paddingLeft: "1.25rem", listStyle: "disc" };

export default async function PrivacidadPage() {
  if (!GENIA_POLICY.published) {
    const session = await auth();
    if (!session?.user || !isAdmin(session.user.role)) notFound();
  }

  return (
    <main style={{ minHeight: "100dvh", backgroundColor: "var(--app-content-bg)", color: "var(--app-body-text)", padding: "2rem 1rem" }}>
      <article
        style={{
          maxWidth: "46rem",
          margin: "0 auto",
          padding: "2rem clamp(1rem, 4vw, 2.5rem)",
          backgroundColor: "var(--app-card-bg)",
          border: "1px solid var(--app-border)",
          borderRadius: "0.75rem",
          fontSize: "0.9375rem",
          lineHeight: 1.65,
        }}
      >
        {!GENIA_POLICY.published && (
          <p role="note" style={{ margin: "0 0 1.5rem", padding: "0.75rem 1rem", borderRadius: "0.5rem", backgroundColor: "var(--tone-amber-bg)", border: "1px solid var(--tone-amber-bd)", color: "var(--tone-amber-fg)", fontSize: "0.875rem" }}>
            <strong>Borrador sin publicar.</strong> Solo lo ven los administradores. Todavía no se le pide a ningún
            cliente que lo acepte.
          </p>
        )}

        <h1 style={{ margin: 0, fontSize: "1.5rem", fontWeight: 700 }}>
          Política de privacidad: mensajes por WhatsApp y asistente GENIA
        </h1>
        <p style={{ margin: "0.5rem 0 0", fontSize: "0.8125rem", color: "var(--app-text-muted)" }}>
          Versión {GENIA_POLICY.version}
        </p>

        <Section title="1. Quién es el responsable">
          <p style={{ margin: 0 }}>
            El responsable del tratamiento de tus datos personales es <Pendiente>razón social</Pendiente>, NIT{" "}
            <Pendiente>número</Pendiente>, con domicilio en <Pendiente>dirección y ciudad</Pendiente> (en adelante,
            «Geniorama»). Para cualquier asunto sobre tus datos puedes escribir a{" "}
            <Pendiente>correo de protección de datos</Pendiente>.
          </p>
          <p style={{ margin: "0.5rem 0 0" }}>
            Esta política se rige por la Ley 1581 de 2012, el Decreto 1377 de 2013 (compilado en el Decreto 1074 de
            2015) y las demás normas colombianas de protección de datos personales.
          </p>
        </Section>

        <Section title="2. Qué datos tratamos">
          <ul style={list}>
            <li>Tu nombre, correo, empresa y número de WhatsApp.</li>
            <li>Los mensajes y notas de voz que intercambias con GENIA, y sus transcripciones.</li>
            <li>
              La información de tu cuenta que GENIA consulta para responderte: tickets, comentarios, proyectos, planes,
              servicios, sitios y, si tienes autorización para verla, facturación.
            </li>
            <li>La fecha en que aceptaste esta política y la versión aceptada.</li>
          </ul>
          <p style={{ margin: "0.5rem 0 0" }}>
            No envíes por el chat contraseñas, datos de tarjetas ni datos sensibles: no los necesitamos para atenderte.
          </p>
        </Section>

        <Section title="3. Para qué los usamos">
          <ul style={list}>
            <li>Reconocerte cuando escribes y responder tus consultas con la información de tu cuenta.</li>
            <li>Crear tickets y dejar comentarios o notas para el equipo a partir de la conversación.</li>
            <li>
              Enviarte por WhatsApp respuestas y avisos relacionados con tus servicios. Los avisos de la plataforma los
              activas y eliges tú en «Mis integraciones».
            </li>
            <li>Revisar las conversaciones para resolver fallas y mejorar la atención.</li>
          </ul>
          <p style={{ margin: "0.5rem 0 0" }}>No vendemos tus datos.</p>
        </Section>

        <Section title="4. Asistente con inteligencia artificial">
          <p style={{ margin: 0 }}>
            GENIA es un asistente automatizado basado en inteligencia artificial. Sus respuestas pueden contener errores:
            confirma con nuestro equipo lo que sea importante. El equipo de Geniorama puede leer las conversaciones.
          </p>
        </Section>

        <Section title="5. Con quién se comparten">
          <p style={{ margin: 0 }}>
            Para prestar el servicio usamos proveedores que tratan datos por encargo nuestro, algunos fuera de Colombia:
          </p>
          <ul style={list}>
            <li>Meta (WhatsApp), para el envío y la recepción de mensajes.</li>
            <li>Zoho, para el envío de avisos y correos.</li>
            <li>Anthropic y OpenAI, para generar respuestas y transcribir notas de voz.</li>
            <li>n8n, para el funcionamiento automatizado del asistente.</li>
            <li>Amazon Web Services y Cloudflare, para alojamiento, almacenamiento y red.</li>
          </ul>
          <p style={{ margin: "0.5rem 0 0" }}>
            Al aceptar esta política autorizas esa transmisión y transferencia internacional. El uso de WhatsApp está
            sujeto además a las condiciones y la política de privacidad de Meta.
          </p>
        </Section>

        <Section title="6. Cuánto tiempo los conservamos">
          <p style={{ margin: 0 }}>
            Conservamos tus datos mientras mantengas una relación con Geniorama. Las conversaciones se guardan durante{" "}
            <Pendiente>plazo de conservación</Pendiente>, salvo que una obligación legal exija más tiempo.
          </p>
        </Section>

        <Section title="7. Tus derechos">
          <p style={{ margin: 0 }}>Como titular de los datos puedes:</p>
          <ul style={list}>
            <li>Conocer, actualizar y rectificar tus datos.</li>
            <li>Pedir prueba de la autorización que diste y saber qué uso se les ha dado.</li>
            <li>Revocar la autorización o pedir la supresión de tus datos cuando no exista un deber de conservarlos.</li>
            <li>Acceder gratuitamente a tus datos.</li>
            <li>Presentar quejas ante la Superintendencia de Industria y Comercio.</li>
          </ul>
          <p style={{ margin: "0.5rem 0 0" }}>
            Envía tu solicitud a <Pendiente>correo de protección de datos</Pendiente>. Las consultas se responden en un
            máximo de diez días hábiles y los reclamos en un máximo de quince días hábiles, con las prórrogas que permite
            la ley.
          </p>
        </Section>

        <Section title="8. Cómo dejar de recibir mensajes">
          <p style={{ margin: 0 }}>
            En «Mis integraciones» puedes apagar los avisos por WhatsApp en cualquier momento. Si además borras tu
            número y guardas, retiramos la aceptación registrada y GENIA dejará de reconocerte por ese medio.
          </p>
        </Section>

        <Section title="9. Cambios">
          <p style={{ margin: 0 }}>
            Si esta política cambia de forma importante, publicaremos la nueva versión aquí y te pediremos aceptarla de
            nuevo.
          </p>
        </Section>
      </article>
    </main>
  );
}
