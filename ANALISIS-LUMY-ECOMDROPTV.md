# Análisis funcional de Lumy (ecomdroptv.com) y cómo adaptarlo a MetaBot

> Fecha: 19 de diciembre de 2026
> Fuente: sesión autenticada del usuario en `https://www.ecomdroptv.com/`, revisada en modo lectura (no se modificó nada en Lumy).
> Objetivo: inventariar funciones para **replicar conceptos y flujos con desarrollo propio** en MetaBot AI Platform. No se copia código, diseño, marca ni datos de terceros.

---

## 1. Resumen ejecutivo

Lumy (marca comercial de EcomDropTV) es una **suite todo-en-uno para ecommerce de productos físicos**, muy enfocada en **COD (pago contra entrega) y dropshipping en Colombia/LatAm**. No es solo un CRM: cubre todo el embudo:

1. **Captación:** Meta Ads, TikTok Ads, análisis de creativos, generador de contenido, armador de campañas.
2. **Conversión:** landing pages, tienda online, páginas de servicios con agenda, pagos en línea, píxeles/CAPI, dominios propios.
3. **Operación:** CRM de pedidos tipo tablero, logística (Dropi), inventario con stock y costos, integraciones (Google Sheets, webhooks, lista negra).
4. **Conversación:** WhatsApp con bandeja compartida, tablero de embudo, plantillas aprobadas por Meta, flujo automático de pedidos y un **Agente IA de ventas** muy configurable.
5. **Retención y crecimiento:** segmentos de clientes para recompra, plantillas de remarketing, referidos, academia y comunidad.
6. **Inteligencia:** resumen con ROAS/CPA/AOV/break-even, consejos automáticos, “Plan del día”, notas privadas y auditoría con IA.

**Conclusión:** MetaBot ya tiene la base técnica más difícil (multi-negocio, webhooks IG/FB, IA con memoria, catálogo, inbox). Lo que falta es convertirlo en un **sistema operativo de ventas por chat**: pedidos, WhatsApp Cloud API, Agente IA que cierra ventas, seguimiento y luego landings + ads + crecimiento.

---

## 2. Inventario de módulos observados

### 2.1 Resumen (dashboard)
- KPIs por periodo (Hoy, Ayer, 3/7/15/30 días, personalizado): pedidos, facturación, gasto en ads, costo por pedido.
- Comparativa Meta Ads vs TikTok Ads (gasto, share, impresiones, clicks, CTR, CPC, CPM, compras, CPA).
- Tarjetas: ventas, píxel, gasto total, costo por resultado, click al destino, conversión web, CTR, visitas, CAC, CPM.
- Gráficos día a día por plataforma y métrica seleccionable.
- “Consejos según tus tendencias” (alertas automáticas, p. ej. caída de compras) y “Plan del día” con acciones priorizadas.
- Notas privadas del usuario.

### 2.2 Publicidad
- **Meta Ads:** selector de cuenta, filtros por periodo/estado (activas, pausadas), pestañas Campañas / Conjuntos / Anuncios.
  - Métricas: gasto, impresiones, clicks, CTR, CPC, CPM, resultados (conversaciones, interacciones), pedidos, costo/resultado, alcance, frecuencia, ROAS, ROAS real, break-even ROAS, AOV, presupuesto, mensajes WA, % velocidad de carga web, % conversión formulario, % conversión web, hook rate, hold rate, “meta cuenta de más”, eliminados.
  - Notas por campaña, exportar CSV, columnas configurables.
- **TikTok Ads:** mismas métricas y comparativas (en la cuenta revisada no estaba conectado).
- **Análisis de creativos (Insights):** rendimiento por creativo en Meta/TikTok en 3/7/14/30 días.
- **Generar contenido ganador:** análisis con IA de creativos y propuestas.
- **Armar campaña:** construcción de campañas a partir de creativos/audiencias ganadores (en preparación en la cuenta).

### 2.3 Landing Page / Tienda
- **Resumen de landings:** visitas, pedidos, conversión y ventas consolidadas; desglose por canal Landing / Tienda / WhatsApp.
- **Mis landings:** landings y product pages con plantillas, estados Publicada/Borrador, subdominio o dominio propio, visitas, pedidos, conversión, editar/copiar.
- **CRM Pedidos:** tablero Kanban + vista por producto + lista; “Registrar venta”; filtros por periodo, etiquetas y retención.
  - Etapas observadas: Lead WhatsApp, Abandonado, Carrito abandonado, Repetidos, Esperando pago, Nuevo Pedido, Contactado, Pendiente confirmación, Confirmado, Guía generada, En tránsito, Entregado, Novedad, Reclamar en oficina, Devuelto, Cancelado, Estado por revisar.
  - Envío a Dropi con botón de camión; alerta de “Guías estancadas”.
- **Tienda / página de bio:** editor visual + **modo código** con plantilla HTML/CSS, subir fotos/videos, productos, importar HTML, descargar, publicar, vista previa real, y edición del código con IA (“Pídele un cambio a la IA”).
- **Páginas de servicios:** landings de servicios con agenda/citas y flujos de WhatsApp asociados.
- **Inventario:** stock propio, stock en bodega Dropi, entradas, conteo físico, ajustes por color, umbral de aviso, costo, historial, reservas/entregas, ocultar en tienda, dejar de vender al llegar a 0, filtros (agotado, stock bajo, sin control).
- **Integraciones:** pagos en línea (Bold, Wompi, Mercado Pago, PayPal, Hotmart), Google Sheets en vivo, lista negra de clientes, webhooks hacia sistema propio.
- **Píxeles & dominios:** Meta Pixel + CAPI, TikTok Pixel + Events API, píxeles adicionales, evento de compra, GA4, Google Ads, GTM, Clarity, Hotjar; dominios propios.

### 2.4 WhatsApp (el corazón del producto)
- **Bandeja:**
  - Lista de conversaciones con vista previa, hora, estado de entrega, origen (anuncio), etiquetas y filtros: Todos, No leídos, Pide humano, Mías, Con pedido, Error, Por vencer (ventana 24 h), Pospuestas, número anterior.
  - Etiquetas de negocio: INTERESADO, NO VENDERLE, PEDIDO ENTREGADO, PROGRAMAR PEDIDO PARA OTRO DÍA, pendiente por enviar, etc.
  - Indicación de “Escribirle es gratis” (ventana de 24 h) y “Cierra en X min”.
- **Tablero (embudo):** leads, necesita persona, por responder, compras, ventas, conversión, % por anuncio, primera respuesta; embudo Llegó → Te toca responder → Esperando al cliente → Seguimiento → Confirmó → Enviado al CRM → Perdido, con tarjetas por etapa.
- **Plantillas:**
  - Crear/editar/duplicar; asistente “Armar con IA” y “Traer de IA”.
  - Categoría (Utilidad/Marketing), idioma, encabezado (texto, imagen o PDF), pie, cuerpo con variables `{{n}}`, hasta 6 botones (respuesta rápida, enlace, llamada) y vista previa tipo teléfono.
  - Biblioteca agrupada por objetivo: antes de comprar, confirmar pedido, avisos de envío, después de la entrega (21 plantillas aprobadas en la cuenta).
- **Flujo de pedidos:**
  - Mensaje inicial por plantilla aprobada con variables mapeadas a datos del pedido (nombre, producto, valor, dirección, ciudad, transportadora, guía, link de rastreo, motivo de novedad, etc.).
  - Acciones por botón: confirmar pedido, corregir datos con IA, pagar en línea, cancelar, responder con Agente IA, pasar a persona, solo registrar/avisar; subir a Dropi al confirmar; IA que corrige datos.
  - Recordatorios programables si no responde (1, 2, 4, 6, 8, 12, 24, 48 h) con plantilla y variables.
  - Flujos para páginas de servicio: solicitud recibida, cita agendada, pago recibido, recordatorios.
  - “Armar flujo con IA” usando plantillas aprobadas.
- **Api:** número conectado (`+58 414-6173478` en la cuenta), estado y clave de API.
- **Agente IA:**
  - Encendido/apagado, modo **Automático** (responde solo) o **Borrador** (el humano aprueba), espera para juntar mensajes seguidos (30 s a 5 min), límite de respuestas por chat/hora.
  - Personalidad: tono, tú/usted, largo, emojis, fotos de producto, expresiones locales, forma de pedir datos (de a poco o todos en un mensaje), nombre del asesor, saludo, instrucciones personalizadas (hasta 4000 caracteres) y versiones anteriores.
  - Seguimientos automáticos: retomar compra a las 3 h, retomar compra de cliente repetidor, “escríbeme mañana”, plantilla para lead de anuncio a las 24–72 h, remarketing con IA 3 días.
  - Horarios/días para mensajes proactivos; nunca escribe a quien pidió humano, dijo que no o se dio de baja; fuera de 24 h solo plantilla aprobada.
  - Paso a humano: siempre si lo piden; por preguntas fuera de datos, daño/reclamo con foto/video, mensajes seguidos sin entenderse, tiempo de espera, temas prohibidos; mensaje de espera; devolución a la IA tras X tiempo.
  - Manejo de dudas (ofrecer alternativas 1–3 veces, oferta de única vez), catálogo con enlace o lista de productos, ventas por enlace.
  - Cobro: pagos en línea, transferencia/Pago Móvil con cuentas, entrega en agencia, tasa Bs/USD.
  - “No atender”: IDs de anuncios, productos o frases prohibidas.
  - Catálogo de productos/servicios/eventos del agente, respuestas rápidas y simulador de conversación.

### 2.5 Crecimiento, referidos y otros
- **Crecimiento:** base de clientes a partir de pedidos entregados, teléfonos unificados y exclusión de quienes pidieron no recibir; segmentos listos para campaña: opinión post-entrega (3–14 días), reposición, nueva compra (30–90 días), inactivos (>90 días), VIP (3+ entregas o >US$120), acompañamiento post-compra (≤2 días), complemento, anunciar novedad, reconquistar (>1 año). Crea la plantilla desde cada oportunidad y evita repetir mensaje el mismo día.
- **Referidos:** link corto, comunidades, comisiones recurrentes por niveles (10/15/20%) y saldo.
- **Academia y Comunidad:** cursos y comunidad de usuarios.
- **Facturación / Conexiones:** plan, límites, cuentas conectadas.

---

## 3. Qué ya tiene MetaBot y qué brecha hay

| Área | MetaBot actual | Brecha frente a Lumy |
|---|---|---|
| Multi-negocio | `ownerId`, `requireAuth`, `runWithTenant`, pruebas de fuga | Mantenerlo en todos los módulos nuevos |
| Canales | Webhooks IG/FB (comentarios, DMs, postbacks), inbox básico | WhatsApp Cloud API (webhook, envío, plantillas, ventana 24 h) |
| IA | Gemini/OpenAI con prompt + catálogo + historial | Tool calling para pedidos, modo borrador, debounce, handoff, seguimientos, resumen de memoria |
| Catálogo | `Product` + Cloudinary + categorías | Variantes/colores, stock, costo, activo/oculto, inventario |
| CRM | `Conversation.crmStatus` básico | `Customer`, timeline, notas, etapas, etiquetas, dedupe por teléfono/canal |
| Pedidos | No existe | `Order`, ítems, totales, pagos, historial, tracking |
| Despachos | No existe | Zonas/tarifas, motorizado local, transportista nacional, guías, eventos |
| Landings | No existe | Constructor de landings/tienda, plantillas, píxeles, dominios |
| Ads | MCP local `crm-meta` (uso desde OpenCode) | Integración en backend con caché, métricas, alertas y análisis IA |
| Crecimiento | Remarketing 24 h básico | Segmentos RFM, opt-out, plantillas de recompra, campañas |

---

## 4. Qué copiar/adaptar y qué NO copiar tal cual

**Sí conviene replicar (concepto y flujo):**
- CRM de pedidos con tablero y etapas orientadas a WhatsApp/COD.
- Bandeja de WhatsApp con etiquetas, filtros, ventana 24 h y atribución de anuncio.
- Plantillas y flujo de confirmación con botones + recordatorios + paso a humano.
- Agente IA configurable con modo automático/borrador, instrucciones y seguimientos.
- Inventario con stock, costo, umbrales e historial.
- Crecimiento por segmentos de clientes y lista negra/opt-out.
- Landings de producto con plantillas, píxeles y CTA a WhatsApp.
- Panel de ads con ROAS/CPA/AOV/break-even y notas.

**No copiar tal cual / adaptar:**
- **Pasarelas colombianas** (Bold, Wompi, Nequi, PSE, Sistecrédito): para Venezuela usar Pago Móvil, transferencia, Zelle, USDT, Binance/TakeproFit, etc.; PayPal si se necesita internacional.
- **Dropi / Envios99:** solo si el usuario los usa; para Maracaibo/San Francisco y nacional, priorizar zonas propias + Zoom/MRW/Tealca.
- **Editor de tienda por código con IA:** muy potente pero costoso de construir y asegurar (XSS, aislamiento, publicación). Primera versión: plantillas configurables + productos; modo código después.
- **TikTok Ads, referidos, academia, comunidad:** posponer hasta validar el núcleo.
- **Código, HTML/CSS, textos, marca ni diseños propietarios:** inspirarse en funciones, redactar textos propios y usar componentes propios.

---

## 5. Roadmap recomendado para MetaBot

### Fase A — Núcleo comercial (mayor impacto)
1. **CRM + Pedidos + Zonas + Despachos** (Fase 1 ya iniciada): modelos `Customer`, `Order`, `DeliveryZone`, `Counter`; servicios y rutas; estados ampliados tipo Lumy (`lead_whatsapp`, `carrito_abandonado`, `pendiente_confirmacion`, `guia_generada`, `en_transito`, `entregado`, `novedad`, `reclamar_oficina`, `devuelto`).
2. **WhatsApp Cloud API:** webhook `whatsapp_business_account`, envío texto/plantilla, estados de entrega, ventana 24 h, sincronización de plantillas.
3. **Bandeja WhatsApp** con etiquetas, filtros, origen de anuncio, respuestas rápidas y paso a humano.
4. **Agente IA de ventas:** modo automático/borrador, debounce, límite de respuestas, instrucciones, catálogo con fotos, tool calling para cotizar/crear pedido, handoff y seguimientos.
5. **Flujo de pedido:** confirmación por plantilla, botones (confirmar, corregir datos, cancelar, pagar, humano), recordatorios 1–24 h, notificaciones de estado.
6. **Inventario básico** ligado al catálogo.

### Fase B — Captación y conversión
- Landings de producto por tenant con plantillas (hero, beneficios, reseñas, FAQ, CTA WhatsApp/formulario).
- Checkout simple: datos de envío + método de pago (Pago Móvil/Zelle/USDT/contraentrega) + creación de pedido.
- Meta Pixel + Conversions API, GA4 opcional; dominio/subdominio configurable.
- Página de bio/tienda simple (rejilla de productos + carrito por WhatsApp).

### Fase C — Crecimiento
- Segmentos automáticos de clientes (post-entrega, repetidores, VIP, inactivos, complemento).
- Plantillas de recompra aprobadas y envíos programados respetando opt-out y horarios.
- Lista negra de clientes y motivos.
- Cupones simples y seguimiento de atribución.

### Fase D — Inteligencia de ads
- Servicio de Meta Marketing API en backend con caché por tenant (campañas, conjuntos, anuncios, insights).
- Métricas derivadas: ROAS, ROAS real, break-even, AOV, CPA, hook/hold rate, velocidad web.
- Notas por campaña, export CSV, alertas y “Plan del día”.
- Análisis de creativos con IA usando datos reales.
- TikTok Ads solo si se usa.

### Fase E — Integraciones y extras
- Google Sheets, webhooks salientes, notificaciones al dueño (WhatsApp/Telegram/correo).
- Pasarelas de pago según país, transportistas, referidos, planes/limitaciones.

---

## 6. Arquitectura sugerida (respetando multi-tenant)

- **Modelos nuevos:** `Customer`, `Order`, `DeliveryZone`, `Counter`, `WhatsAppTemplate`, `WhatsAppFlow`, `WhatsAppConfig` (o dentro de `BotConfig`), `InventoryMovement`, `CustomerSegment`, `Landing`, `AdSnapshot`, `AdNote`, `OutboundCampaign`, `OptOut`.
- **Todo con `ownerId` indexado** y pruebas de aislamiento por tenant.
- **Trabajos en segundo plano** (recordatorios, debounce de IA, seguimientos, sincronización de plantillas/ads): cola persistente en MongoDB + worker en Render (o cron de Render) para no depender de `setTimeout`.
- **Webhooks:** un solo `/api/webhook` que despache por `object` (`instagram`, `page`, `whatsapp_business_account`), resolviendo tenant por `phone_number_id`/`page_id`/`ig_id` antes de tocar datos.
- **Seguridad:** nunca confiar en precios del cliente/IA; tokens solo en backend; sanitizar HTML de landings; rate limits; no loguear secretos ni PII.
- **IA:** function calling + servidor como fuente de verdad; resumen de conversación (`aiSummary`), borrador (`orderDraft`) y handoff en `Conversation`.

---

## 7. Preguntas para definir el siguiente paso

1. ¿Qué módulos queremos atacar primero? (recomendado: WhatsApp + Agente IA + CRM de pedidos).
2. ¿Operamos para Venezuela (Maracaibo/San Francisco/nacional), Colombia o ambos?
3. ¿Usas Dropi, Zoom/MRW/Tealca o motorizados propios?
4. ¿Qué métodos de pago y pasarelas necesitas?
5. ¿Quieres landings de producto y tienda, o primero solo WhatsApp + pedidos?

---

## 8. Nota de estado del repo

- Este análisis es solo lectura sobre Lumy; no se tocó nada en `ecomdroptv.com`.
- En MetaBot quedó iniciada la Fase 1 con archivos nuevos sin conectar aún: `backend/src/models/{Customer,DeliveryZone,Order,Counter}.js` y `backend/src/utils/{crmRules,orderRules,serviceErrors}.js`. Faltan servicios, rutas, montaje en `app.js` y pruebas.
- Hay un cambio ajeno sin commitear en `backend/src/services/facebookService.js`; no se modificó.
