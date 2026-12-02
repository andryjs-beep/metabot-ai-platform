# 🤖 MetaBot AI Platform

Plataforma personal con IA para gestionar Instagram + Facebook (y futuro WhatsApp) desde un solo panel de control.

## 🚀 Stack

| Capa | Tecnología |
|------|-----------|
| Backend | Node.js + Express (Render.com) |
| Frontend | React + Vite + TailwindCSS (Vercel) |
| IA | Google Gemini 1.5 Flash + OpenAI GPT-4o mini |
| Base de Datos | MongoDB Atlas |
| Imágenes | Cloudinary |
| Webhooks | Meta Graph API |

---

## 📁 Estructura

```
metabot-platform/
├── backend/   → API Node.js + Express
└── frontend/  → Dashboard React
```

---

## ⚡ Inicio Rápido

### Backend

```bash
cd backend
npm install
copy .env.example .env
# Rellena las variables en .env
npm run dev
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

---

## 🔑 Variables de entorno requeridas (backend/.env)

| Variable | Dónde obtenerla |
|----------|----------------|
| `MONGODB_URI` | [MongoDB Atlas](https://www.mongodb.com/atlas) |
| `META_APP_ID` | [Meta for Developers](https://developers.facebook.com/) |
| `META_APP_SECRET` | Meta for Developers |
| `META_VERIFY_TOKEN` | Cualquier string seguro (tú lo defines) |
| `META_PAGE_ACCESS_TOKEN` | Meta for Developers → Tokens |
| `META_INSTAGRAM_ACCOUNT_ID` | Instagram Basic Display API |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/) |
| `OPENAI_API_KEY` | [OpenAI Platform](https://platform.openai.com/) |
| `CLOUDINARY_CLOUD_NAME` | [Cloudinary](https://cloudinary.com/) |
| `CLOUDINARY_API_KEY` | Cloudinary |
| `CLOUDINARY_API_SECRET` | Cloudinary |

---

## 📡 Configuración de Webhooks en Meta

1. Ir a [developers.facebook.com](https://developers.facebook.com/)
2. Crear app de tipo **Business**
3. Agregar productos: **Instagram** y **Messenger**
4. En Webhooks configurar:
   - **URL**: `https://tu-backend.onrender.com/api/webhook`
   - **Verify Token**: el mismo valor que `META_VERIFY_TOKEN` en tu `.env`
5. Suscribirse a: `messages`, `messaging_postbacks`, `comments`, `mentions`

---

## 🌐 Deploy

### Backend → Render.com (gratis)
1. Crear cuenta en [render.com](https://render.com)
2. New → Web Service → conectar repo GitHub
3. Build command: `npm install`
4. Start command: `npm start`
5. Agregar variables de entorno

### Frontend → Vercel (gratis)
1. Crear cuenta en [vercel.com](https://vercel.com)
2. Import proyecto → `frontend/`
3. Agregar variable: `VITE_API_URL=https://tu-backend.onrender.com`

### Mantener backend activo → UptimeRobot (gratis)
1. Crear cuenta en [uptimerobot.com](https://uptimerobot.com)
2. New Monitor → HTTP(s)
3. URL: `https://tu-backend.onrender.com/health`
4. Intervalo: cada 5 minutos

---

## 🤖 Funcionalidades

- ✅ Respuesta automática a comentarios de Instagram con IA
- ✅ Respuesta automática a comentarios de Facebook con IA
- ✅ DMs inteligentes en Instagram con memoria de conversación
- ✅ DMs inteligentes en Facebook/Messenger con memoria de conversación
- ✅ Detección automática de intención de catálogo
- ✅ Envío de catálogo de productos por DM
- ✅ Gestión de catálogo con imágenes (Cloudinary)
- ✅ Selector de modelo IA: Gemini o GPT-4o mini
- ✅ System prompt configurable desde el dashboard
- ✅ Modo manual / automático por toggle
- 🔮 WhatsApp Business API (futuro)
