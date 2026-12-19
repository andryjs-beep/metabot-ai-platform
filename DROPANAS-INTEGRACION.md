# Integración con Drop Panas (DroPanas)

Resumen de la documentación oficial revisada en `https://app.dropanas.com/api/documentacion` y del panel de proveedor (diciembre 2026). Sirve como referencia para implementar el cliente API y el procesamiento de webhooks en MetaBot.

## 1. API REST de Proveedores y Dropshipers

- **Base URL:** `https://app.dropanas.com/api/v1`
- **Autenticación:** `Authorization: Bearer {tu_api_key}`
  - `live_sk_…` = producción
  - `test_sk_…` = sandbox
  - Los IDs no se comparten entre entornos: usar llave sandbox con IDs de sandbox y llave live con IDs reales; si no, responde `403 CROSS_MODE_OPERATION_FORBIDDEN`.
- **Rate limit:** 100 peticiones por minuto. Usar listados paginados con filtros (`GET /ordenes?desde=…&per_page=100`), cachear catálogos casi estáticos (oficinas, estados, categorías) y usar webhooks en lugar de polling.
- **Panel:** `https://app.dropanas.com/integraciones/api` muestra las llaves enmascaradas (`live_sk_••••`, `test_sk_••••`); están hasheadas y **no se pueden volver a ver**: si se pierden hay que regenerarlas (eso invalida las anteriores y las integraciones activas).
- **Endpoints principales:**

| Método | Endpoint | Descripción |
| --- | --- | --- |
| GET | `/api/v1/productos` | Lista productos con inventario por bodega |
| GET | `/api/v1/bodegas` | Lista bodegas asignadas |
| POST | `/api/v1/ordenes` | Crear un pedido nuevo |
| GET | `/api/v1/ordenes` | Listar pedidos (paginado) |
| GET | `/api/v1/ordenes/{id}/tracking` | Estado de tracking de una orden |
| GET | `/api/v1/cotizar-envio` | Cotizar el costo de un envío |
| GET | `/api/v1/novedades` | Listar novedades de pedidos |
| POST | `/api/v1/novedades/{id}/responder` | Responder una novedad |

- **Monedas:** la API maneja dólares y bolívares; el sufijo del campo indica la moneda (`precio_venta_usd`, `precio_venta_ves`). En creación de orden basta una de las dos.
- La documentación incluye secciones detalladas de: productos, bodegas, geografía (estados y ciudades), transportadoras (Tealca, ZOOM, MRW), cotización de envío, oficinas de retiro, categorías, órdenes (crear, listar, detalle, guía PDF, tracking), aprobación/rechazo/cancelación/edición de órdenes, novedades (incidentes), wallet y estados de tracking.

## 2. Webhooks

### Configuración en el panel

Ruta: **Integraciones → Webhooks** (`https://app.dropanas.com/integraciones/webhooks`).

Formulario «Crear webhook»:

1. **Nombre** (ej.: «MetaBot AI»).
2. **URL del webhook** (debe empezar por `https://`).
3. **¿A qué Bridge pertenece?** General (todos los pedidos) o un Bridge concreto (solo pedidos de esa tienda). El Bridge visible actualmente es `#154 — Lucibot`.
4. **Eventos a recibir** (los 16 listados abajo).
5. Al crear, copiar el **Webhook Secret** (solo se muestra una vez). Cada webhook firma con su propio secreto.
6. Se pueden tener hasta 5 webhooks activos por cuenta.

### Cabeceras de cada entrega

| Cabecera | Contenido |
| --- | --- |
| `X-DroPanas-Signature` | HMAC-SHA256 en hexadecimal del body crudo, usando el Webhook Secret |
| `X-DroPanas-Timestamp` | Timestamp Unix del envío |
| `X-DroPanas-Event` | Nombre del evento |
| `X-DroPanas-Delivery` | ID único de entrega (para deduplicar reintentos) |
| `X-DroPanas-Account` | ID de la cuenta DroPanas que origina el aviso; coincide con `cuenta.id` del payload |

### Validación de firma (equivalente Node.js)

```js
import crypto from 'crypto';

const expected = crypto
  .createHmac('sha256', webhookSecret)
  .update(rawBody) // body crudo, sin re-serializar
  .digest('hex');

// Comparar con crypto.timingSafeEqual contra X-DroPanas-Signature.
```

Si la firma no coincide: responder `401` y no procesar.

### Estructura del payload

Claves en español, iguales en todos los eventos; lo que cambia es `datos`:

```json
{
  "evento": "order.status_changed",
  "timestamp": "2026-08-17T15:30:00-04:00",
  "sandbox": true,
  "cuenta": { "id": 123, "nombre": "Tienda Ana" },
  "datos": {
    "orden_id": 12345,
    "tracking_number": "DP12345",
    "status_anterior": "En preparacion",
    "status_nuevo": "En camino",
    "updated_at": "2026-08-17T15:30:00-04:00",
    "pedido": {
      "numero_dropanas": 12345,
      "numero_externo": "LUCID-98765",
      "estado": "En camino",
      "transportadora": "Tealca",
      "numero_guia": "1234567890",
      "tracking_dropanas": "DP12345"
    }
  }
}
```

Notas de la documentación:

- El bloque `pedido` aparece en `order.created`, `order.status_changed`, `order.delivered`, `order.guide_generated` e `incident.created`. `numero_externo` es la `referencia_externa` enviada al crear la orden (`null` si no se envió); `numero_guia` llega `null` hasta que la transportadora asigna la guía.
- Los estados en `order.status_changed` llegan con el nombre tal cual los usa DroPanas (`"En camino"`, `"En reparto"`, `"Entregado"`…), no en minúsculas ni con guiones bajos.
- `order.created` **no incluye montos**; para totales hay que consultar `GET /api/v1/ordenes/{orden_id}` (`precio_venta_usd`, `precio_venta_ves`).
- `order.created` no se dispara para órdenes que nacen en `pendiente_aprobacion`; luego llega `order.approved` o `order.rejected`.
- `order.queued` / `order.queue_failed` se usan cuando la plataforma está en mantenimiento; `order.queue_failed` trae `error_code`.
- `order.guide_failed` trae `motivo` y la orden expone `tracking.guia_estado = fallida` y `tracking.guia_error`.

Ejemplo de `order.created`:

```json
{
  "evento": "order.created",
  "datos": {
    "orden_id": 12345,
    "tracking_number": "DP12345",
    "status": 0,
    "cliente": { "nombre": "Juan", "telefono": "04125555555" },
    "productos_count": 1,
    "created_at": "2026-08-17T10:30:00-04:00"
  }
}
```

Ejemplo de `incident.created`:

```json
{
  "evento": "incident.created",
  "datos": {
    "novedad_id": 567,
    "orden_id": 12345,
    "tracking": "TEST-2024-ABC123",
    "tipo": "no_entregado",
    "descripcion": "Cliente no disponible",
    "estado": "pendiente"
  }
}
```

### Eventos disponibles (16)

| Evento | Cuándo se dispara |
| --- | --- |
| `order.created` | Nueva orden creada (excepto si nace pendiente de aprobación) |
| `order.approved` | Orden pendiente aprobada (adicional a `order.created`) |
| `order.rejected` | Orden pendiente rechazada |
| `order.status_changed` | Cambio de estado de una orden |
| `order.delivered` | Orden confirmada como entregada |
| `order.guide_generated` | Transportadora asignó la guía (`numero_guia` poblado) |
| `order.guide_failed` | No se pudo generar la guía (`motivo`) |
| `order.queued` | Pedido diferido por mantenimiento |
| `order.queue_failed` | Pedido diferido no se pudo crear (`error_code`) |
| `incident.created` | Novedad/incidente creado |
| `incident.resolved` | Novedad resuelta |
| `product.created` | Producto creado vía API |
| `product.updated` | Producto actualizado |
| `product.stock_changed` | Cambió el inventario |
| `product.deleted` | Producto eliminado |
| `product.image_failed` | Falló la descarga/procesamiento de una imagen |

### Reintentos y respuesta esperada

- Si no se responde 2xx, DroPanas reintenta hasta 5 veces: inmediato, +30 s, +120 s, +480 s y +1920 s (~32 min). Tras el 5.º fallo la entrega se marca fallida.
- Responder **2xx lo antes posible** (aunque el procesamiento sea asíncrono). No seguir redirecciones (3xx) y el timeout por entrega es corto.

## 3. Estado en MetaBot

Implementado, publicado y conectado en producción (19 dic 2026):

- Backend desplegado en Render (`https://metabot-ai-platform.onrender.com`, commit `694b2ed`).
- Webhook **«MetaBot AI»** (ID 783) creado y activo en `https://app.dropanas.com/integraciones/webhooks`: Bridge **General**, los 16 eventos y la URL secreta del negocio. El **Webhook Secret** está guardado en `BotConfig.dropanasWebhookSecret` (`secretConfigured: true`) y no se expone por la API ni en la documentación.
- `POST /api/webhooks/dropanas/:token`: URL secreta por negocio (token de 48 hex en `BotConfig.dropanasWebhookToken`). Resuelve el tenant, verifica `X-DroPanas-Signature` cuando el negocio tiene secreto guardado, deduplica por `X-DroPanas-Delivery` y guarda el evento crudo en `WebhookEvent` con `event`, `eventId`, `accountId`, `signatureStatus`, `payload`. Responde `200` también a eventos desconocidos. No tiene rate limit.
- `GET /api/integrations/dropanas`: devuelve `webhookUrl`, los 16 eventos y `secretConfigured`.
- `POST /api/integrations/dropanas/rotate`: reemplaza el token de la URL.
- `PUT /api/integrations/dropanas/secret`: guarda el Webhook Secret (no se devuelve nunca).
- `GET /api/integrations/dropanas/events`: lista los últimos eventos recibidos del negocio.
- Si un negocio aún no guardó el secreto, el evento se acepta y se marca `signatureStatus: 'sin-secreto'`; cuando el secreto está guardado, una firma inválida o ausente responde `401` y no se guarda nada.
- Prueba de extremo a extremo en producción: entrega firmada válida → `200` y evento guardado con `signatureStatus: 'validada'`; firma inválida → `401` y no se guarda. La prueba dejó un evento sintético (`eventId: 'dlv-metabot-selftest-1797700539696'`, `accountId: '999001'`, `orderId: 990001`) que debe ignorarse o limpiarse antes de activar el procesamiento.

Pendiente:

1. Mapear cada evento a pedidos, clientes y productos de MetaBot (por ahora solo se almacena el evento crudo; no modifica datos del CRM).
2. Cliente API de Drop Panas (crear orden, cotizar envío, tracking, novedades). Requiere una API key visible; las del panel están hasheadas, así que hay que regenerarlas para copiarlas.
