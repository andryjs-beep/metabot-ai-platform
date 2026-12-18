# Contexto: Solucionar Botón y DM (MetaBot AI Platform)

> Fecha: 18 de diciembre de 2026
> Repo: `https://github.com/andryjs-beep/metabot-ai-platform` (rama `main`)
> Este archivo es un handoff para otro agente/PC. Léelo completo antes de tocar código.

---

## 1. Objetivo

Que en las cuentas de MetaBot (ADN Store VE y ADN Textil y Estampados) funcionen de punta a punta:

1. Cliente comenta una publicación → MetaBot responde el comentario con el flujo configurado.
2. MetaBot envía un DM con botón ("HAZ CLIC WHATSAPP").
3. Cliente toca el botón → MetaBot envía un segundo DM con el número de WhatsApp y el enlace `wa.me`.
4. La IA responde los DMs normales.

Estado: **parcialmente resuelto**. Los DMs con IA sí responden (comprobado en logs), pero el seguimiento del botón y los flujos en ADN Store VE siguen fallando o no se han podido verificar.

---

## 2. Arquitectura y URLs

- Frontend: React + Vite en Vercel → `https://metabot-ai-platform.vercel.app`
- Backend: Node/Express en Render → `https://metabot-ai-platform.onrender.com`
- Base de datos: MongoDB Atlas
- Meta Graph API v21.0
- Servicio Render: `srv-dceb1fmq1p3s73dufmdg` (plan **Free**, región Oregon)
- App de Meta: **ADN Conecta IA** (`app_id 2265456317714565`), en modo live.

---

## 3. Síntomas reportados por el usuario

- Cliente real en @adnstoreve: el bot envió el DM inicial con botón, el cliente tocó "HAZ CLIC WHATSAPP" (se ve el globo azul) y escribió "hla", "buenas tardes" → **no llegó nada de vuelta**.
- Comentarios en posts de ADN Store VE reciben respuesta de la **IA general** en vez del flujo.
- El botón de WhatsApp "se queda ahí" sin enviar el segundo mensaje.
- El login mostraba "Network Error" porque el backend en Render estaba en 502.

---

## 4. Lo que YA está verificado (no volver a comprobarlo)

### Meta (via MCP `meta-devtools`, conectado en OpenCode)

- Suscripciones de webhook a nivel de app:
  - `page`: `feed`, `messages`, `messaging_postbacks`
  - `instagram`: `messages`, `comments`, `live_comments`, `messaging_postbacks`
- Permisos con `standard_access: true`: `instagram_manage_messages`, `instagram_manage_comments`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`.

**Conclusión:** Meta sí entrega los eventos. El problema no es la conexión de Meta.

### Backend (logs de Render)

En `2026-12-18T19:30` se ve un ciclo completo de DM funcionando:

```
📨 [instagram Webhook] message recibido; sender=…36497
✅ [IG DM] Replied to user 1661711164836497
```

Para `IG entry=17841480621003150`, tenant `6b1cc8703f1f2be51d5cbef9`.

**No aparece ninguna línea de `Postback` ni de `Follow-up`** cuando el cliente toca el botón. Eso es lo que hay que investigar.

### Render

- El servicio se cae intermitentemente con **502 Bad Gateway** (Render responde en <2 s, no es un cold start).
- Dos veces se revivió con **Manual Deploy → Deploy latest commit**.
- Existe un monitor de **UptimeRobot** cada 5 min a `/health`, pero aun así se produjo el 502 (no está garantizando que se mantenga vivo).
- Plan Free: se apaga por inactividad.

---

## 5. Cambios de código ya desplegados (commit `56648a4`)

- `BotConfig`: nuevos campos `defaultInstagramAutomationId` y `defaultFacebookAutomationId`.
- `automationService.js`: nueva `findAutomationForComment(platform, postId, config)` que resuelve el flujo así:
  1. Flujo exacto del `postId`.
  2. Flujo predeterminado de la cuenta.
  3. Único flujo activo de la plataforma.
  4. Ninguno → IA general.
- `instagramService.js` / `facebookService.js`: usan `findAutomationForComment` y registran rutas `flow-*`, `flow-default-*`, `flow-keyword-miss`, `ai-general`.
- `automations.js`: nuevo endpoint `PUT /api/automations/default-flow`; `/ads` devuelve `reconnectRequired` cuando el token de usuario de Meta está vencido.
- `Automations.jsx`: selector de "Flujo predeterminado para anuncios y publicaciones sin flujo" por plataforma, aviso de reconexión de Meta y campo manual aclarado como **ID de publicación** (no de anuncio).

Pruebas: `npm test` → 16/16 OK. `node --check` OK. `vite build` OK.

---

## 6. Hipótesis pendientes (en orden de probabilidad)

1. **El postback del botón no llega al webhook** (o llega como mensaje de texto y no se reconoce):
   - Revisar `messaging_postbacks` en la suscripción por cuenta de Instagram (`subscribed_apps`).
   - Probar tocar el botón y buscar en Render: `🔘 [instagram Postback]`.
2. **El flujo no se encuentra al procesar el clic** (`flow_not_found`):
   - `Automation.findOne({ _id, ownerId, platform })` puede fallar por `ownerId`/`platform` distinto.
   - Revisar diagnóstico "Último botón" en Settings.
3. **El envío del segundo DM falla** (ventana de 24 h, permisos, token):
   - Buscar `❌ [instagram Button]` o `error` en el log.
4. **No hay flujo predeterminado elegido** y la cuenta tiene 8 flujos IG / 14 FB activos → `findAutomationForComment` no elige ninguno y cae a la IA general.
5. **Render caído (502) justo durante las pruebas**: hace que todo parezca roto.

---

## 7. Cómo diagnosticar paso a paso

1. Confirmar que el backend está arriba:
   `curl.exe -s -m 90 https://metabot-ai-platform.onrender.com/health`
   Debe devolver `{"status":"ok",...,"dbState":"connected"}`. Si es 502: Render → **Manual Deploy**.
2. En **Automations** (ADN Store VE): elegir explícitamente el flujo predeterminado de Instagram y de Facebook.
3. Tocar el botón desde la cuenta del cliente y luego revisar en Render los logs con:
   `[IG DM]`, `Postback`, `Button`, `Follow-up`, `instagram Webhook`.
4. En **Settings → Revisar conexión**, leer:
   - **Último comentario procesado**: ruta, ID de publicación, nota.
   - **Último botón**: resultado (`received`, `flow_not_found`, `sent`, `error`) y nota.
   - **Último DM entrante**: resultado y nota.
5. Si el postback no aparece: revisar la suscripción por cuenta (`messaging_postbacks`) con el MCP `meta-devtools` (`devtools_webhook_list`) o en Settings.

---

## 8. Archivos clave

- `backend/src/routes/webhooks.js` → `processMessagingEvent`, `resolveTenantForEntry`, dedupe.
- `backend/src/services/automationService.js` → `handlePostbackEvent`, `processAutomationButtonClick`, `sendAutomationFollowUp`, `tryHandleButtonClickMessage`, `findAutomationForComment`.
- `backend/src/services/instagramService.js` → `handleIncomingComment`, `handleIncomingDM`.
- `backend/src/services/facebookService.js` → equivalentes de Facebook.
- `backend/src/models/BotConfig.js` → credenciales Meta, campos `default*`, diagnósticos `metaLastComment*`, `metaLastButton*`, `metaLastDm*`.
- `backend/src/routes/auth.js` → OAuth, `subscribePageBestEffort`, diagnósticos `/meta-config` y `/meta/diagnose`.
- `backend/src/models/Automation.js` → flujo por publicación (índice único `ownerId + platform + postId`).
- `frontend/src/pages/Automations.jsx` → selector de publicaciones, editor de flujo, flujo predeterminado.
- `frontend/src/pages/Settings.jsx` → tarjetas de diagnóstico.
- `backend/test/comment-tenant-context.test.js` → 16 pruebas de regresión.

---

## 9. Comandos útiles

```powershell
# Backend (Windows PowerShell NO acepta &&; usa ;)
cd backend
npm test
node --check src/services/automationService.js

# Frontend
cd frontend
npm run build

# Health del backend
curl.exe -s -m 90 https://metabot-ai-platform.onrender.com/health
```

Para desplegar: `git push origin main` (Render y Vercel redespliegan solos).

---

## 10. Notas y trampas

- **No hay `.env` local** ni acceso a la base de datos de producción desde esta PC: no se puede consultar BotConfig/Automation/Conversation en vivo. Los diagnósticos salen de Render logs y de la UI.
- El MCP de Meta está configurado en `C:\Users\PC1 GUAPA\.config\opencode\opencode.json` como `meta-devtools` (`https://mcp.facebook.com/devtools`, OAuth ya autorizado). Da acceso a la app ADN Conecta IA.
- El plan Free de Render se duerme y a veces queda trabado en 502; el redeploy manual lo revive. Considerar upgrade a Starter (~$7/mes) si sigue pasando.
- El campo manual de Automations es **ID de publicación** (media id / post_id), NO el ID del anuncio. Un ID de anuncio guardado como `postId` nunca coincide con el webhook.
- En Instagram, el clic del botón puede llegar como `messaging_postbacks` o como mensaje con `quick_reply`; el código maneja ambos (`tryHandleButtonClickMessage`).
- La ventana de 24 h de Meta limita el envío de DMs; el clic del cliente cuenta como interacción y la reabre.
- La cuenta ADN Store VE es `adnredesociales@gmail.com`; ADN Textil es `@adntextilve`.
