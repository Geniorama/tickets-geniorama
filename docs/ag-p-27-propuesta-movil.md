# AG·P-27 · Propuesta técnica de Geniorama Chat para Android e iOS

30 de diciembre de 2026 · Documento de decisión, sin código de la aplicación · Base revisada: `main` en `5080937`, ticket AG·P-27 y diseño v2 de Dalí.

**Recomendación:** construir una sola app con React Native y Expo sobre el backend actual de Next.js, con push mediante Expo Push, chat por el SSE existente y suscripción ICS como método principal de calendario. MVP para clientes y equipo interno: **12 a 14 semanas, unas 740 a 850 horas** con dos desarrolladores y apoyo parcial de diseño y QA.

## Decisiones fijas y alcance

- Mismo inicio de sesión que la web, más desbloqueo biométrico. La v1.0 sale desde el inicio para `CLIENTE`, `COLABORADOR` y `ADMINISTRADOR`.
- El feed ICS incluye reuniones y entregas de **todos** los proyectos accesibles del usuario.
- Notas de voz en el MVP; selector de GIFs después. Los GIFs que ya existan en la web deben seguir mostrándose como imagen o adjunto para no dejar mensajes vacíos.
- Los tickets `CRITICA` **no** atraviesan el horario silencioso.
- Nombre en tiendas: **Geniorama Chat**, en las cuentas de **Geniorama Agencia SAS**. Identificador propuesto: `co.geniorama.chat`.
- Navegación de Dalí: Chat, Agenda, Avisos y Ajustes; tema oscuro inicial.

## Estado actual del backend

| Área | Lo que existe | Consecuencia para móvil |
| --- | --- | --- |
| Plataforma | Next.js 16, React 19, TypeScript, Prisma 7 y PostgreSQL (AWS RDS). Un push a `main` compila, migra y despliega con GitHub Actions a un servidor Linux con PM2, detrás de Nginx y Cloudflare. | Reutilizar backend y base de datos. Migraciones aditivas y despliegues solo con aprobación. |
| Autenticación | Auth.js (NextAuth 5), correo y contraseña con bcrypt, sesión JWT en cookie. Solo usuarios activos. No hay login social. | Crear sesiones móviles con Bearer; no depender de cookies del navegador. |
| API | `/api/v1` usa llaves de API; OAuth 2.1 existe solo para el servidor MCP. Buena parte del chat usa Server Actions. | Crear `/api/mobile/v1` que reutilice la lógica de dominio. No entregar llaves de API ni tokens MCP a la app. |
| Chat | General, directos, canales internos, proyectos y canales con clientes. Los clientes solo entran a sus canales `cl_` y ven mensajes desde `joinedAt`. SSE en `/api/chat/stream`. | Conservar estas reglas en cada endpoint. |
| Notificaciones | `notify()` y `notifyMany()` crean avisos y despachan Web Push (VAPID, `PushSubscription`), webhooks, Google Chat y WhatsApp. | Agregar el despacho móvil en el mismo punto, sin tocar cada emisor. |
| Genia y WhatsApp | Genia es un chat separado que reenvía a n8n con un token firmado por el servidor. WhatsApp saliente usa Zoho CPaaS; n8n crea tickets en borrador desde correo o WhatsApp entrante. | Mantener estas integraciones en el servidor. Ningún secreto de n8n va en la app. |

## 1. Comparación de tecnologías

| Opción | Ventajas | Desventajas para Geniorama | Esfuerzo relativo |
| --- | --- | --- | --- |
| **React Native + Expo** | Mismo TypeScript/React del equipo; comparte tipos y validaciones con la web; componentes nativos; push, biometría, calendario y audio integrados; EAS compila iOS sin mantener un Mac. | Las pantallas web de Next.js se reescriben como componentes nativos; hay que adoptar el ciclo de builds y módulos de Expo. | 1x |
| Flutter | Buen rendimiento y una sola base para ambas plataformas. | Dart y otro ecosistema; no comparte código TypeScript ni validaciones con la web. | 1,2–1,4x |
| Nativo Swift + Kotlin | Máximo control e integración con cada sistema. | Dos aplicaciones, dos conjuntos de pruebas y perfiles distintos para mantenerlas. | 1,8–2x |
| PWA mejorada / Capacitor | Menor costo inicial; reutiliza más interfaz web. Capacitor sí permite push nativo y publicación en tiendas. | La PWA es justamente la limitación actual en iOS. Capacitor conserva una interfaz web dentro de la app, con más fricción en gestos, audio y cola offline; una simple envoltura web puede encontrar reparos de Apple por funcionalidad mínima (4.2). | 0,5–0,7x |

**Se confirma React Native + Expo**, con Expo Router y development builds. Ubicar la app en `apps/mobile` del mismo repositorio o en un repositorio separado; recomiendo el mismo repositorio, configurando el despliegue web para que un cambio exclusivamente móvil no reinicie el servidor. Aquí solo se comparten tipos y reglas puras: los permisos siempre se verifican en el backend.

## 2. Notificaciones push

**Servicio:** Expo Push para el MVP, que entrega a FCM (Android) y APNs (iOS). Es gratuito y permite hasta 600 notificaciones por segundo por proyecto. FCM y APNs directos también son gratuitos y dan más control, pero obligan a mantener dos integraciones. OneSignal o Firebase agregan un proveedor sin una ventaja necesaria. Encapsular el envío para poder pasar a FCM/APNs directos si hace falta. Configurar credenciales APNs y FCM v1 en la cuenta Expo de la empresa y activar la seguridad reforzada de Expo Push.

**Tabla `MobilePushDevice`**, separada de `PushSubscription`, que se conserva para la web:

- `id`, `userId`, `mobileSessionId`, token Expo **único**, plataforma, identificador de instalación, versión de la app, zona horaria, entorno (producción/pruebas), estado del permiso, creado, último uso y desactivado.
- Registrar y actualizar el token al iniciar sesión, al cambiar el token y al abrir la app. Si otro usuario inicia sesión en el mismo teléfono, el token pasa al nuevo usuario.
- Desactivar al cerrar sesión, revocar la sesión o desactivar la cuenta, y cuando Expo devuelva `DeviceNotRegistered`.
- `notify()` envía el push sin esperar el resultado, y el Web Push termina sin enviar si faltan las claves VAPID. El envío móvil debe ser independiente de VAPID y usar una cola persistente (`PushDelivery`) en PostgreSQL, procesada por el servidor cada pocos segundos. Guardar tickets de Expo, consultar recibos unos 15 minutos después, reintentar errores transitorios y evitar duplicados con una clave única por aviso y dispositivo. No usar para esto los cron de GitHub Actions, que son diarios o poco frecuentes.

| Evento | Hoy | MVP móvil |
| --- | --- | --- |
| Mensaje directo, mención, respuesta en hilo | Ya notifica | Mantener y deduplicar para que una mención y una respuesta generen un solo aviso por persona. |
| Mensaje nuevo en canal con cliente, proyecto, equipo o General | `postChatMessage` solo avisa de directos, menciones e hilos | **Crear aviso agrupado nuevo.** Por defecto activado en canales con clientes; desactivado en General, proyectos y canales internos, donde el usuario lo activa por canal. |
| Ticket o tarea: nuevo, asignación, cambio de estado o fecha, vencimiento | Ya pasa por `notify()` | Enviar según categoría. |
| Comentario público, mención en comentario, revisión o entrega lista para aprobar | Ya notifica | Enviar; nunca notificar a un cliente por un comentario `isInternal`. |
| Reunión o entrega próxima, cambio o cancelación | No hay modelo propio | Nuevo recordatorio, solo después de crear el modelo de agenda. |

No avisar al autor, respetar los permisos actuales en el momento del envío y suprimir el push si esa conversación está abierta y visible en ese dispositivo. Agrupar con el `pushTag()` existente.

**Deep links:** usar HTTPS Universal Links y Android App Links sobre `app.geniorama.co` (`/chat?c={canal}&t={hilo}&msg={id}`, `/tickets/{id}`, `/chat/tarea/{id}`), con retorno a la web, y aceptar también `geniorama://chat/{ch}?msg={id}`, `geniorama://task/{id}` y `geniorama://ticket/{id}` de Dalí. Publicar los archivos de asociación en `/.well-known/`. El payload solo lleva tipo e identificadores. Si la app está bloqueada o sin sesión, conservar el destino hasta desbloquear o entrar y volver a comprobar el acceso.

**Permiso y preferencias:** crear primero los tres canales de Android de Dalí. Pedir permiso después del primer mensaje enviado o de abrir la segunda conversación, con botón «Continuar», o desde Ajustes. Preferencias por usuario guardadas en el servidor: los cinco grupos del diseño, silencio por conversación, contador del ícono, horario silencioso y privacidad. En pantalla bloqueada, por defecto, enviar desde el servidor solo «Nuevo mensaje» o un texto genérico equivalente; mostrar contenido únicamente si el usuario lo permite.

**Horario silencioso:** 21:00–08:00 por defecto, en la zona horaria del dispositivo, como en el diseño v2. Fines de semana opcionales y desactivados. Durante ese horario el aviso aparece solo en la pestaña Avisos; al terminar se envía **un único resumen** de los no leídos. Ninguna excepción, tampoco para `CRITICA`, y no usar notificaciones Time-Sensitive para saltarlo. Un único motor aplica esto antes de enviar, revisando la hora de nuevo justo antes de cada envío o reintento.

## 3. Calendario

| Método | Permisos y comportamiento | Uso |
| --- | --- | --- |
| Suscripción ICS | No requiere permiso del calendario en la app. Solo lectura; refleja cambios y cancelaciones cuando el calendario del usuario se actualiza. | **Principal en el MVP** |
| Agregar una copia | iOS 17+: solo escritura (`NSCalendarsWriteOnlyAccessUsageDescription`), sin poder leer ni modificar eventos. Android: `ACTION_INSERT`, sin `READ_CALENDAR` ni `WRITE_CALENDAR`; no siempre informa si se guardó. | Secundario en el MVP; avisar que la copia no se actualiza |
| Sincronización continua Google/iCloud | iOS: acceso completo (`NSCalendarsFullAccessUsageDescription`); Android: `READ_CALENDAR` y `WRITE_CALENDAR`, o conexión OAuth con Google. | Fase 2 |

En el MVP la app no lee el calendario personal. Validar en la fase 0, con dispositivos reales, qué permiso pide la versión de `expo-calendar` que se use para abrir la hoja del sistema. Mostrar los estados de Dalí: guardada, cancelada y desconocida.

**Datos que faltan.** No existe un modelo de reuniones de proyecto. `CrmActivity` registra reuniones del CRM por cuenta; `SchedulingLink` solo guarda enlaces para agendar. Las entregas pueden tomarse de `Project.dueDate`, pero no hay una marca para identificar tareas de entrega: `Task.category` es texto libre. Crear `ProjectEvent` para reuniones (proyecto, título, inicio, fin, enlace, visibilidad para clientes, cancelación) y una marca de entrega visible al cliente en tareas, con opción de crearla desde la web. La agenda de la app y el ICS leen la misma consulta. Inferir reuniones a partir de títulos sería poco fiable.

**Contenido:** reuniones y entregas de todos los proyectos a los que el usuario tiene acceso, más `Project.dueDate`. Agregar como filtro opcional los vencimientos de tareas visibles. Aplicar en cada descarga `clientProjectWhere` o las reglas equivalentes para el equipo; excluir borradores, proyectos sin acceso y eventos internos para clientes. Un cliente que pierde acceso deja de recibir esos eventos en la siguiente descarga.

**Formato:** UID `geniorama-{tipo}-{id}@app.geniorama.co`, con `SEQUENCE` y `LAST-MODIFIED`; cancelaciones con `STATUS:CANCELLED`. Horas en UTC con referencia a America/Bogota cuando la fecha no defina zona; eventos sin hora como día completo. Incluir solo título, proyecto y enlace: sin descripciones internas ni comentarios. Ventana propuesta: 30 días atrás y 12 meses adelante. Recordatorio predeterminado de 30 minutos; los recordatorios del propio calendario externo dependen de esa aplicación y no pasan por el motor de push.

**URL segura:** `https://app.geniorama.co/api/calendar/{token}.ics`, también ofrecida como `webcal://`. Generarla solo cuando el usuario la active, con 256 bits aleatorios, y guardar en `CalendarFeed` únicamente su hash SHA-256, usuario, fechas de creación, último acceso y revocación. Una suscripción activa por usuario. Como el token no se puede recuperar del hash, mostrarlo completo al crearlo y conservarlo en SecureStore del dispositivo que lo creó; en otro dispositivo, regenerarlo. Esto exige ajustar la pantalla 20, que muestra el enlace disponible para copiar.

Excluir la ruta del middleware de cookies y del caché de Cloudflare; responder con `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` y sin indexación. Ocultar el token en logs de Nginx, Cloudflare y monitoreo, limitar solicitudes y devolver el mismo 404 para tokens inválidos o revocados. El usuario puede revocar o regenerar desde móvil o web; el servidor revoca automáticamente al desactivar o eliminar la cuenta. Cerrar sesión borra la copia local del enlace, pero no revoca la suscripción externa salvo que el usuario lo elija, porque el calendario suele estar en otro dispositivo. La revocación impide nuevas descargas; no borra las copias que el calendario externo ya guardó.

**Duplicados:** guardar en el servidor el método elegido y un registro de copias por usuario y evento. Advertir antes de crear una copia si hay suscripción activa, y advertir al activar la suscripción si ya existen copias. Al activar cualquiera de las dos opciones, recordar que las copias anteriores deben borrarse a mano.

**Android:** Dalí propone agregar la suscripción desde Google Calendar en un computador. Mantener esa guía y ofrecer también otras apps compatibles y la descarga de un `.ics` puntual.

## 4. Autenticación, chat y notas de voz

### Autenticación

- Extraer la verificación de correo y contraseña de `src/auth.ts` a un servicio compartido. El móvil usa la misma cuenta y la recuperación de contraseña actual. Sin magic link, Google ni Apple en el MVP; por eso no se requiere Sign in with Apple.
- `MobileSession`: usuario, dispositivo, hashes de tokens, expiración y revocación. Token de acceso opaco de **15 minutos** y refresh token de **30 días** de inactividad, con máximo absoluto de 90 días. Rotar el refresh en cada uso; si se reutiliza uno anterior, revocar esa sesión. Comprobar usuario activo y rol actual en cada petición.
- Límite de intentos por cuenta e IP, respuestas genéricas y revocación al cambiar la contraseña, cerrar sesión o desactivar al usuario. Lista de dispositivos en Ajustes para cerrar sesiones remotas.
- Guardar tokens con **expo-secure-store** (Keychain/Keystore), solo en ese dispositivo. Nunca en AsyncStorage ni en la base de la caché.
- Biometría opcional con **expo-local-authentication** después del primer inicio: al abrir la app y tras 5 minutos en segundo plano. Alternativa: código del dispositivo o contraseña. Ocultar contenido en el selector de apps. La biometría solo desbloquea una sesión local; si la sesión expiró, hay que volver a escribir la contraseña.
- Excluir `/api/mobile` del middleware actual y devolver 401 en JSON. Adaptar los servicios de chat para recibir el actor autenticado en lugar de leer siempre la cookie.

### Chat en tiempo real

- **Reutilizar SSE**, sin agregar WebSocket ni Supabase Realtime: ya existe recepción en tiempo real y el envío va por HTTP. Exponer el mismo flujo con autenticación Bearer, usando un cliente SSE para móvil que admita cabeceras (no pasar tokens en la URL). Mantener latido de 25 s y renovación cada 30 min.
- Solo mantener la conexión con la app en primer plano; en segundo plano, cerrarla y usar push. Al volver o reconectar, sincronizar por cursor.
- El SSE actual no guarda eventos para reproducirlos. Agregar sincronización incremental que incluya mensajes nuevos, ediciones, borrados, reacciones y pérdida de acceso. No encontré indicador de «escribiendo…»; dejarlo para la fase 2.
- El bus vive en memoria y solo funciona con un proceso PM2. Hacer prueba de carga con las conexiones móviles adicionales; antes de escalar a varios procesos, migrar a PostgreSQL `LISTEN/NOTIFY` o Redis.
- MVP: todos los canales permitidos por rol, hilos de un nivel, Markdown, menciones, referencias, reacciones, edición y borrado, lecturas, adjuntos (10 archivos y 100 MB por mensaje; 10 MB por archivo general y hasta 100 MB por video) y detalle breve de tickets y tareas. Administración de canales sigue en la web.
- Restricción para clientes: un cliente solo ve los canales en los que fue agregado y no abre mensajes directos del equipo.

### Offline

Caché cifrada de solo lectura con expo-sqlite y SQLCipher, con la clave en SecureStore: últimas 20 conversaciones, 50 mensajes por conversación, máximo 7 días, y la agenda próxima. Cola persistente y ordenada para texto, notas de voz y adjuntos, con un `clientMessageId` único por autor para que los reintentos no dupliquen mensajes. Reintento automático con espera creciente (hasta 5 intentos) y luego «No se pudo enviar» con reintentar o descartar. No reintentar automáticamente errores de permisos o validación. Borrar caché, cola y notificaciones al cerrar sesión o cambiar de usuario; si solo expira la sesión, conservar la cola cifrada para la misma cuenta.

### Notas de voz

- Grabar y reproducir con **expo-audio**, pidiendo micrófono al primer uso. Grabar en iOS y Android como **AAC mono en M4A (audio/mp4), 32–64 kbps**; tipo ya aceptado por el servidor.
- Límites: descartar menos de 1 s; máximo **5 minutos**, como en la web; máximo 10 MB por audio, dentro del límite general del mensaje. En la web, al llegar a 5 minutos la nota se envía sola; en móvil propongo detenerla y permitir escucharla, enviarla o descartarla. Si entra una llamada o la app pasa a segundo plano, detener y conservar el borrador.
- Guardar en **Cloudflare R2** mediante `postChatMessage` y `TeamMessageAttachment`, agregando tipo MIME y duración. Borrar de R2 al borrar el mensaje o la cuenta, según la política de retención.
- Hoy la URL del archivo se guarda al subirlo: es pública si existe `CLOUDFLARE_R2_PUBLIC_URL` o firmada por 7 días en caso contrario. Verificar la configuración de producción y entregar al móvil enlaces nuevos de corta duración (por ejemplo, 15 minutos) tras comprobar permisos. Para archivos grandes, evaluar subida directa a R2 con URL prefirmada; para el MVP también sirve el multipart actual.
- Probar en iOS la reproducción de notas WebM/Ogg grabadas desde Chrome en la web. Si falla, convertir esas notas en el servidor a AAC o mostrar la opción de abrirlas en la web.
- Transcripción de notas del chat de equipo: fase 2. La transcripción actual con OpenAI es solo para Genia.

## 5. Cuentas de desarrollador, tiendas y costos

Precios verificados el 30 de diciembre de 2026, en USD, sin impuestos.

| Concepto | Costo |
| --- | --- |
| Apple Developer Program | **99 USD al año** |
| Google Play Console | **25 USD, pago único** |
| D-U-N-S | Gratuito |
| EAS Free | **0 USD**: 15 builds Android y 15 iOS al mes, cola de baja prioridad; EAS Submit incluido |
| EAS Starter | **19 USD/mes** + consumo adicional; incluye 45 USD de crédito |
| EAS Production | **199 USD/mes** + consumo adicional |
| Build adicional en planes pagos | Android 1 USD y iOS 2 USD con máquinas medianas; 2 y 4 USD con máquinas grandes |
| Expo Push, FCM y APNs | Sin costo de envío |

**Presupuesto del primer año: 124 USD** si se usa EAS Free, más unos 57 USD si se paga EAS Starter durante los tres meses finales de pruebas y lanzamiento. No incluye almacenamiento adicional ni dispositivos de prueba.

- **Cuentas:** empezar en la semana 1. Buscar el D-U-N-S de **Geniorama Agencia SAS** y, si no existe, solicitarlo; el mismo número sirve para Apple y Google. Apple indica hasta 5 días hábiles para recibirlo y hasta 2 más para que le llegue la información. El nombre legal debe coincidir exactamente; debe inscribirse una persona con autoridad para vincular a la empresa, con correo corporativo y doble factor.
- **Privacidad:** completar App Privacy de Apple, el manifiesto de privacidad de iOS y Data Safety de Google: identidad, correo, mensajes, audio, archivos, identificadores de dispositivo y diagnósticos. Declarar Expo y los demás proveedores. La página `/privacidad` actual sigue como **borrador**, cubre WhatsApp y Genia y no es visible para clientes; hay que ampliarla y publicarla, junto con una página de soporte, antes de enviar a revisión.
- **Eliminación de cuenta:** las búsquedas en el código no muestran un flujo para eliminar la propia cuenta, y no aparece en las pantallas de Dalí. Aunque las cuentas las cree la agencia, agregarlo al MVP para evitar rechazos: iniciar la eliminación desde Ajustes y publicar además una URL web, que Google exige. Eliminar o anonimizar datos personales, revocar sesiones, dispositivos y feed, y explicar qué registros de facturación se conservan por obligación legal.
- **Revisión:** cuenta demo con datos ficticios de una empresa aislada, rol cliente, conversaciones y agenda, sin depender de un código que llegue a un teléfono real. Explicar en las notas que es una app para clientes y equipo de Geniorama. Preparar una segunda cuenta demo si es necesario para probar la eliminación.
- **Contenido de usuarios:** agregar términos de uso, reporte de mensajes y bloqueo de usuarios, con un proceso para que el equipo atienda los reportes (Apple 1.2 y política de contenido de Google Play).
- **Otros:** textos claros de permisos, clasificación de edad, capturas para ambos sistemas, cumplimiento del nivel de API objetivo de Google Play. App gratuita para usuarios existentes, sin compras dentro de la app y sin enlaces de compra de servicios digitales.
- Distribuir betas con TestFlight y pruebas internas de Google Play. Publicar gradualmente después de la aprobación de Angel. Usar EAS Update solo para cambios compatibles; los cambios nativos requieren nuevo build.

## 6. Fases, estimación y riesgos

Supuesto: dos desarrolladores que trabajan en paralelo en backend y móvil, con QA separado por parte de Qala. Horas aproximadas; incluyen pruebas de desarrollo.

| Fase | Semanas | Horas | Contenido |
| --- | --- | ---: | --- |
| 0. Validación | 1 | 60 | Cuentas de tiendas, cierre de decisiones, aprobación del diseño v2 por Qala y prototipo en dispositivos reales: login, push, SSE, calendario y audio. |
| 1. Base y acceso | 2 | 120 | API móvil, sesiones, biometría, navegación, recuperación de contraseña y eliminación de cuenta. |
| 2. Chat | 3,5 | 220 | Conversaciones, hilos, adjuntos, notas de voz, detalles de tareas y tickets, caché y cola offline. |
| 3. Push | 1,5 | 90 | Dispositivos, cola de envío, eventos nuevos, preferencias, horario silencioso y deep links. |
| 4. Agenda | 1,5 | 100 | Modelo de reuniones y entregas, agenda, copia al calendario y feed ICS. |
| 5. QA y lanzamiento | 2,5 | 150 | QA en iOS y Android, pruebas de aislamiento entre clientes, moderación, fichas de tiendas, TestFlight, revisión y lanzamiento. |
| **Total MVP** | **12** | **740** | Con 15 % de contingencia: **unas 850 horas y hasta 14 semanas**. |

**Posterior al MVP (4–5 semanas, 160–240 horas):** selector de GIFs, Genia en móvil, sincronización continua con Google/iCloud, transcripción, indicador de escritura y tema claro. El ticket pide paridad con el chat web; conviene aprobar estos aplazamientos de forma explícita.

| Riesgo | Mitigación |
| --- | --- |
| Fuga de información entre clientes o del equipo a un cliente | Reutilizar reglas de acceso, excluir comentarios internos y hacer pruebas automáticas con dos empresas clientes en chat, push, caché e ICS. |
| No hay datos estructurados de reuniones y entregas | Decidir el modelo en la fase 0 y construir también la captura mínima en la web. |
| Push perdido o duplicado | Cola persistente, recibos de Expo, limpieza de tokens y pruebas reales en iPhone y varios Android. |
| Retraso de cuentas o rechazo en tiendas | Iniciar D-U-N-S y cuentas en la semana 1; enviar una beta interna temprano; preparar privacidad y eliminación desde el inicio. |
| Enlace ICS filtrado | Token revocable, contenido mínimo, logs sin token y advertencia al compartirlo. |
| Calendarios externos tardan horas en actualizarse | Avisarlo en la interfaz; la agenda dentro de la app y los push dan la información reciente. |
| Carga de SSE en un solo proceso o cortes al desplegar | Prueba de carga, reconexión con sincronización y monitoreo; escalar el bus antes de agregar procesos. |
| Archivos de audio o adjuntos accesibles por enlaces duraderos | Auditar R2 y generar enlaces cortos con control de acceso. |
| Diseño aún sin aprobación de QA y tipografías | Qala revisó la primera versión y no la aprobó; la v2 debe volver a QA. Verificar la licencia móvil de Qanelas; usar Inter si no permite embeberla. |

## Ajustes al diseño de Dalí

La versión v2 ya corrige la mayoría de los puntos de Qala: el ICS es el mecanismo principal, las copias avisan que no se actualizan y el horario silencioso no tiene excepciones.

1. **Mensajes de canales:** la pantalla 07 ofrece avisos para proyectos, clientes y General. Hoy esos mensajes no generan avisos salvo mención o respuesta en hilo; hay que crearlos.
2. **Reuniones y entregas:** la agenda muestra tipos de evento que el backend todavía no distingue.
3. **Sesión expirada:** la pantalla 14 ofrece «Usar Face ID / huella». Si expiró el acceso, sí; si expiró o se revocó toda la sesión, solo contraseña.
4. **«Leído ✓✓»:** `TeamChatRead` guarda hasta dónde leyó cada persona, pero el SSE solo envía esos eventos al mismo usuario. Mostrar «Enviado» en el MVP o ampliar el backend para confirmar lecturas de otros.
5. **Enlace ICS:** con almacenamiento mediante hash, la pantalla 20 no puede recuperar el enlace en un dispositivo distinto.
6. **Pantallas faltantes:** eliminación de cuenta, reporte y bloqueo de usuarios, y sesiones activas.
7. **Vencimientos de tareas:** Dalí incluye en el feed todos los vencimientos de todos los proyectos; lo confirmado por Angel son reuniones y entregas. Definir este punto antes de desarrollar. Un proyecto puede tener muchas tareas que no le interesan al cliente.

## 7. Decisiones pendientes para Angel

1. **¿Cómo se registran las reuniones y entregas?** Recomendado: crear reuniones de proyecto y marcar tareas como entregas visibles para el cliente desde la web; incluir también la fecha final del proyecto.
2. **¿El feed incluye además todos los vencimientos de tareas?** Recomendado: incluirlos para el equipo solo en tareas propias y, para clientes, únicamente los marcados como visibles; ofrecer un filtro por usuario.
3. **¿Qué mensajes de canal generan push por defecto?** Recomendado: activados en canales con clientes; en General, proyectos e internos, solo menciones, directos e hilos, con opción de activar cada canal.
4. **¿Qué pasa con los avisos retenidos durante el horario silencioso?** Recomendado: un solo resumen al terminar, con los no leídos.
5. **¿La preferencia de horario silencioso afecta también a WhatsApp y Web Push?** Recomendado: aplicarla primero solo al push móvil y decidir después si se extiende.
6. **¿Genia entra en el MVP móvil?** Recomendado: no; agregarla en la fase siguiente para reducir alcance y riesgo. Los clientes seguirán teniendo Genia en la web y WhatsApp.
7. **¿Los clientes ven en móvil confirmaciones de lectura de otras personas?** Recomendado: mostrar solo «Enviado» en el MVP.
8. **¿Qué hacemos con los mensajes compartidos al eliminar una cuenta?** Recomendado con revisión legal: anonimizar el autor como «Usuario eliminado», borrar sus datos personales y audios, y conservar los registros que la ley obligue.
9. **¿Qué versiones mínimas de sistema soportamos?** Recomendado: iOS 17 y Android 10 o superior, ajustándolo a los mínimos del SDK de Expo elegido y a los dispositivos de los clientes.
10. **¿Ya existen el D-U-N-S y las cuentas de desarrollador de Geniorama Agencia SAS, y quién será el titular?** Recomendado: usar las existentes si están a nombre de la empresa; si no, que Oscar Pedraza o Angel las abra esta semana con un correo corporativo compartido.
11. **¿Se aprueban el presupuesto y la dedicación de dos desarrolladores durante 12–14 semanas?** Recomendado: sí, empezando por la fase 0 y recalculando al terminarla.

## Fuentes

- [Apple Developer Program](https://developer.apple.com/programs/whats-included/)
- [Apple: D-U-N-S](https://developer.apple.com/help/account/membership/D-U-N-S/)
- [Apple: eliminación de cuentas](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/)
- [Google Play: registro](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en)
- [Google Play: información requerida para cuentas](https://support.google.com/googleplay/android-developer/answer/13628312)
- [Expo: precios](https://expo.dev/pricing)
- [Expo: preguntas frecuentes de push](https://docs.expo.dev/push-notifications/faq/)
