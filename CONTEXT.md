# 🤖 MetaBot AI Platform — Contexto del Proyecto (Handoff para Antigravity)

> **Instrucción para el agente en la nueva PC:** Lee este archivo completo antes de continuar. Contiene toda la arquitectura, decisiones tomadas y el estado exacto donde quedó el proyecto.

---

## 1. Objetivo del Proyecto
Plataforma personal impulsada por IA para gestionar **Instagram y Facebook** (y a futuro **WhatsApp Business API**) desde un único dashboard web:
- Responder comentarios automáticamente con IA o con flujos configurables.
- Responder DMs con IA conversacional y memoria de historial por usuario.
- Enviar catálogos de productos (con imágenes alojadas en Cloudinary).
- **Automatizaciones tipo ManyChat por publicación**: seleccionar cualquier post de IG o FB, configurar hasta **10 respuestas públicas rotativas** (anti-spam de Meta), disparar un **DM automático con botón interactivo** (ej. *"HAZ CLIC AQUÍ PARA ENVIARTE EL CATÁLOGO"*) que al presionarse envía el link/catálogo, y activar/desactivar la IA por cada publicación.

---

## 2. Stack Tecnológico Definido (100% Gratuito)
| Componente | Servicio / Tecnología | Notas |
|---|---|---|
| **Frontend** | React 18 + Vite + TailwindCSS + React Query | Deploy en **Vercel** (gratis) |
| **Backend** | Node.js + Express (ES Modules) | Deploy en **Render.com** (gratis permanente; se eligió en lugar de Railway por límite de 1 mes/$5) |
| **Keep-Alive** | **UptimeRobot** | Ping cada 5 min a `/health` en Render para que no se duerma |
| **Base de Datos** | **MongoDB Atlas** (M0 Free Tier) | Guarda chats, memoria, catálogo, config y automatizaciones |
| **Imágenes** | **Cloudinary** | Almacenamiento de imágenes de catálogo/DMs |
| **IA (Dual)** | **Google Gemini (`gemini-1.5-flash`)** + **OpenAI (`gpt-4o-mini`)** | Seleccionable desde Settings/Dashboard; system prompt editable en la web |
| **APIs Sociales** | **Meta Graph API v21.0** | Webhooks para IG + FB (+ futuro WhatsApp) |

---

## 3. Estructura del Repositorio
Repositorio GitHub: `https://github.com/andryjs-beep/metabot-ai-platform.git` (rama `main`)

```
metabot-ai-platform/
├── CONTEXT.md                        # Este archivo de contexto
├── README.md                         # Documentación general
├── .gitignore
├── backend/
│   ├── .env.example                  # Plantilla de variables de entorno
│   ├── package.json
│   └── src/
│       ├── app.js                    # Express + MongoDB + CORS + /health
│       ├── models/
│       │   ├── Automation.js         # Flujos tipo ManyChat por publicación (hasta 10 respuestas + DM + botón + useAI)
│       │   ├── BotConfig.js          # Singleton: systemPrompt, aiModel, toggles globales, credenciales Meta
│       │   ├── Conversation.js       # Historial/memoria de DMs por usuario
│       │   ├── Message.js            # Registro de comentarios recibidos y respondidos
│       │   └── Product.js            # Catálogo de productos + Cloudinary publicId
│       ├── routes/
│       │   ├── auth.js               # GET/POST /api/auth/meta-config
│       │   ├── automations.js        # GET /posts + CRUD /api/automations
│       │   ├── catalog.js            # CRUD /api/catalog + Cloudinary upload
│       │   ├── comments.js           # CRUD + reply/ai-reply
│       │   ├── config.js             # GET/PUT /api/config + GET /stats
│       │   ├── messages.js           # Inbox DMs + ai-suggest + send catalog
│       │   └── webhooks.js           # GET verify + POST async (comments, DMs y postbacks)
│       └── services/
│           ├── aiService.js          # Router Gemini / OpenAI
│           ├── automationService.js  # Rotación anti-spam, Comment-to-DM con botón y manejo de postbacks
│           ├── cloudinaryService.js
│           ├── facebookService.js
│           ├── geminiService.js
│           ├── instagramService.js
│           ├── metaApi.js            # Graph API wrapper (posts, DMs, comentarios, botones postback)
│           └── openaiService.js
└── frontend/
    ├── .env.example                  # VITE_API_URL
    ├── vercel.json                   # Rewrites SPA
    ├── vite.config.js                # Proxy /api -> http://localhost:3000
    └── src/
        ├── api/client.js             # Axios con soporte VITE_API_URL y fallback /api
        ├── components/               # Sidebar, Modal, PlatformBadge, StatCard, ToggleSwitch
        └── pages/
            ├── Dashboard.jsx
            ├── Automations.jsx       # Constructor visual tipo ManyChat + vista previa en vivo
            ├── Comments.jsx
            ├── Messages.jsx
            ├── Catalog.jsx
            └── Settings.jsx          # System prompt, modelo IA, credenciales Meta e instrucciones
```

---

## 4. Estado Actual y Próximos Pasos Pendientes
- [x] **Código completo de Backend y Frontend** construido y verificado (`node --check` y `vite build` pasando).
- [x] **Paso 1 — GitHub**: Código subido a `https://github.com/andryjs-beep/metabot-ai-platform.git`.
- [ ] **Paso 2 — MongoDB Atlas** *(en curso)*: El usuario está creando el cluster M0 gratuito y el usuario `metabot` con acceso `0.0.0.0/0` para obtener `MONGODB_URI`.
- [ ] **Paso 3 — Cloudinary + API Keys de IA**: Obtener `CLOUDINARY_*`, `GEMINI_API_KEY` y (opcional) `OPENAI_API_KEY`.
- [ ] **Paso 4 — Deploy Backend en Render.com**: Conectar el repo (Root Directory: `backend`), cargar variables de entorno y obtener URL pública `https://...onrender.com`.
- [ ] **Paso 5 — Deploy Frontend en Vercel**: Conectar el repo (Root Directory: `frontend`), configurar `VITE_API_URL` apuntando a Render.
- [ ] **Paso 6 — Meta for Developers**: Crear app Business, configurar Webhook `https://.../api/webhook`, suscribirse a eventos de IG y FB y guardar tokens.
- [ ] **Paso 7 — UptimeRobot**: Monitor HTTP cada 5 min a `https://.../health`.

---

## 5. Nota sobre el nivel técnico del usuario
El usuario prefiere explicaciones **muy claras, paso a paso y sin jerga técnica innecesaria**, ya que está aprendiendo a configurar estos servicios en la nube.
