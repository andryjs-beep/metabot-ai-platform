# HANDOFF — MetaBot AI (continuar en Google Antigravity)

Generado: 2026-12-19. Contexto técnico exacto, sin cambios de código.

## 1) `git status` (exacto)

```
On branch main
Your branch is up to date with 'origin/main'.

nothing to commit, working tree clean
```

**Nota importante:** en esta sesión anterior había cambios locales, pero ya quedaron commiteados en `main` (no por mí). Último commit:
- `73306cc feat: add new views (CrmCustomers, DeliveryZones, Orders), update Settings and backend app.js`

Archivos incluidos en ese commit (CRM/Pedidos/Zonas/Settings/app):
- `backend/src/app.js` (modificado)
- `frontend/src/pages/CrmCustomers.jsx` (nuevo, tracked)
- `frontend/src/pages/DeliveryZones.jsx` (nuevo, tracked)
- `frontend/src/pages/Orders.jsx` (nuevo, tracked)
- `frontend/src/pages/Settings.jsx` (modificado)

No hay archivos modified/untracked pendientes ahora.

## 2) Rutas exactas

- `backend/src/app.js` → `C:\Users\PC1 GUAPA\metabot-ai-platform\backend\src\app.js`
- `frontend/src/pages/Settings.jsx` → `C:\Users\PC1 GUAPA\metabot-ai-platform\frontend\src\pages\Settings.jsx`
- `backend/src/routes/crm.js` → `C:\Users\PC1 GUAPA\metabot-ai-platform\backend\src\routes\crm.js`

## 3) Secciones exactas que le faltan a `Settings.jsx` (comparado con git: `HEAD~1` vs `HEAD`)

El commit `73306cc` reescribió `Settings.jsx` a tabs y **perdió** estas secciones/indicadores que sí existían en `HEAD~1` (pestaña Meta/Diagnóstico):

- Bloque **"Último evento de mensajería recibido"** (`metaConfig.lastMessaging`: `at/platform/kind/sender/payload/note`).
- Bloque **"Último evento standby"** (`metaConfig.lastStandby`: `at/platform/kind/entry`, aviso de hilo en standby).
- Bloque diagnóstico avanzado **"Tokens de Meta (metadatos; nunca se muestran los valores secretos)"** (`diagnostic.tokens`): `userToken`, `pageToken` (válido/tipo/appId/vence/data access/scopes), más:
  - `Scopes` (`token.scopes`).
  - **"Permisos por activo"** (`token.granularScopes`).
  - **"Permisos del usuario"** (`diagnostic.tokens.userPermissions`: granted/declined).
  - **"Rol del usuario que autorizó la app"** (`diagnostic.tokens.appRole`).
  - `diagnostic.tokens.reviewNotice`.
- Líneas de reparación de webhooks de app Meta en diagnóstico:
  - **"Webhook app Meta (Page)"** (`diagnostic.appWebhooks.pageRepair`).
  - **"Webhook app Meta (Instagram)"** (`diagnostic.appWebhooks.instagramRepair`).
- Render de notas de diagnóstico: `diagnostic.notes` (`ℹ️ {msg}`).

Siguen presentes (no perdidos): avisos `pageConflict/pageAccessError/commentReplyScopeWarning/webhookWarning/instagramLinkWarning/webhookNotes`, último evento Meta, último comentario, último clic de botón, último DM entrante, diagnóstico base (fanpage/IG/webhooks page+IG/appWebhooks objects), `repaired` y `warnings`.

## 4) Rutas de `crm.js`: montaje en `app.js` y frontend

**Backend (`backend/src/routes/crm.js`) — rutas definidas:**
- `GET /stats`
- `GET /customers`
- `POST /customers`
- `GET /customers/:id`
- `PUT /customers/:id`
- `DELETE /customers/:id`
- `POST /customers/:id/notes`
- `GET /customers/:id/orders`

**Montaje en `app.js`:** YA montado.
- `import crmRoutes from './routes/crm.js';`
- `app.use('/api/crm', requireAuth, crmRoutes);` (línea ~180)
(Órdenes `/api/orders`, zonas `/api/delivery-zones`, público `/api/public`, webhooks proveedor `/api/webhooks`, integraciones `/api/integrations` también están montados.)

**Frontend — FALTA montar:**
- `frontend/src/App.jsx`: NO importa ni enruta `CrmCustomers.jsx`, `Orders.jsx`, `DeliveryZones.jsx` (no hay rutas `/crm`, `/orders`, `/delivery-zones`).
- `frontend/src/components/Sidebar.jsx`: NO tiene enlaces/ítems para CRM, Pedidos ni Zonas de entrega.
- Las páginas existen (`frontend/src/pages/CrmCustomers.jsx`, `Orders.jsx`, `DeliveryZones.jsx`) pero no son accesibles desde la UI.

## 5) Próximos pasos (corto)

1. Restaurar en `frontend/src/pages/Settings.jsx` las secciones perdidas (punto 3) dentro de la nueva estructura por tabs, sin romper la navegación.
2. Conectar frontend CRM/Pedidos/Zonas: agregar imports+rutas en `frontend/src/App.jsx` y enlaces en `frontend/src/components/Sidebar.jsx` para `CrmCustomers`, `Orders`, `DeliveryZones`.
3. Verificar end-to-end: login → Settings (reconectar Meta con `pages_manage_engagement`) → Comments "Send AI Reply" muestra éxito/error real; y revisar vistas CRM/Orders/DeliveryZones contra sus endpoints `/api/crm`, `/api/orders`, `/api/delivery-zones`.
4. Solo después de validar: commit/push (Render/Vercel despliegan desde `main`).
