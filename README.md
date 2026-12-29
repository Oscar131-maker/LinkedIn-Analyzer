# LinkedIn Analyzer

Herramienta de uso personal para recopilar y analizar **contenido público de
LinkedIn** (posts, artículos, documentos, videos) de perfiles y páginas de
empresa, con sus métricas públicas: reacciones, comentarios y reposts.

Adaptado del proyecto *Instagram Analyzer* con el mismo stack y funciones
genéricas (notas, categorías, logs de costes, OCR, transcripción, clips).

## Stack

- **Backend** — FastAPI + SQLite + Apify (`backend/`)
- **Frontend** — React + TypeScript + Vite + Tailwind + Recharts (`frontend/`)

## Requisitos

- Python 3.11+ y Node 18+
- Token de Apify (`APIFY_API_TOKEN`) — necesario para scrapear
- Clave de OpenAI (`OPENAI_API_KEY`) — solo si se usan transcripciones
- `ffmpeg` en el PATH — solo para extracción de audio y clips de video

## Configuración

1. Copia `backend/.env.example` a `backend/.env` y rellena `APIFY_API_TOKEN`
   (y `OPENAI_API_KEY` si quieres transcripciones).
2. El actor de Apify por defecto es `apimaestro/linkedin-profile-posts`;
   cámbialo con `LINKEDIN_ACTOR_ID` si usas otro. **El contrato de
   entrada/salida del actor no está verificado** — comprueba que el actor
   acepta `{ username, profile_url, total_posts }` y devuelve posts con
   `urn`, `text`, `stats`, `posted_at`, etc.

## Arranque local

Backend (http://localhost:8000):

```powershell
.\start-backend.ps1
```

Frontend (http://localhost:5173, proxy `/api` → :8000):

```powershell
.\start-frontend.ps1
```

## Tests

```powershell
cd backend;  python -m pytest tests          # backend
cd frontend; npm install; npm test           # vitest
cd frontend; npm run build                   # tsc + vite build
```

## Funciones

- Scrapeo de posts de perfiles `/in/` y páginas `/company/` de LinkedIn
- Descarga de media (imágenes, carruseles, documentos, videos)
- Reacciones, comentarios y reposts con filtros y comparativa vs promedio
- Reporte estadístico por formato, hora, categoría, duración y texto
- Transcripción (OpenAI), OCR (RapidOCR), detección de clips (ffmpeg)
- Notas y categorías por post, registro de costes de API por job
- Recuperación de jobs interrumpidos desde el dataset de Apify

## Almacenamiento

- Metadatos: `data/app.db` (SQLite)
- Media: `data/media/` (local) o Google Drive con `MEDIA_BACKEND=drive`
