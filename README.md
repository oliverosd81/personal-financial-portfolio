# Portfolio App — Despliegue en Netlify + Neon

## Resumen
- **Frontend**: PWA en `public/` (1 archivo HTML autocontenido).
- **Backend**: 3 Netlify Functions (`login`, `data-get`, `data-save`).
- **BD**: Neon Postgres provisionada vía la integración de Netlify.
- **Auth**: contraseña única hasheada con bcrypt + JWT con expiración 1h.

## Despliegue paso a paso

### 1. Subir el repo a GitHub
```bash
cd portfolio-app
git init
git add .
git commit -m "Initial commit"
gh repo create portfolio-app --private --source=. --push
```

### 2. Conectar a Netlify
- En Netlify dashboard → **Add new site** → **Import from Git** → elige el repo.
- Build settings se autodetectan desde `netlify.toml`. Deploy.

### 3. Provisionar Neon Database
- En tu site de Netlify → **Extensions** → busca **Neon** → **Install**.
- Tras instalar, te crea un proyecto Neon vinculado y añade la variable de entorno `NETLIFY_DATABASE_URL` automáticamente.
- Abre el dashboard de Neon → tu proyecto → **SQL Editor**.
- Pega el contenido de `schema.sql` y ejecuta. Verás el mensaje "Schema creado correctamente".

### 4. Generar tu contraseña
En tu máquina local:
```bash
npm install
npm run hash-password
```
Introduce tu contraseña. Te devuelve un hash bcrypt — cópialo entero.

### 5. Configurar variables de entorno en Netlify
**Site settings → Environment variables** → añadir:

| Variable | Valor |
|---|---|
| `APP_PASSWORD_HASH` | El hash que generaste en el paso 4 |
| `JWT_SECRET` | Generado con `openssl rand -hex 32` (string aleatoria larga) |

⚠️ **Importante**: tras añadirlas, vuelve a desplegar (**Deploys → Trigger deploy → Deploy site**) para que las funciones las recojan.

### 6. Probar
- Abre la URL de tu site (`tu-site.netlify.app`).
- Aparece la pantalla de login → introduce la contraseña.
- Si tenías datos en localStorage de la versión anterior, te preguntará si quieres migrarlos.

### 7. Instalar como app en iPhone
- Abre la URL en **Safari** del iPhone.
- Botón **Compartir** → **Añadir a pantalla de inicio**.

## Coste estimado
- Netlify Free tier: 100GB ancho de banda + 125k invocaciones de funciones/mes → sobra de largo.
- Neon Free tier: 0.5 GB storage + autosuspend tras inactividad → más que suficiente para esta app (transacciones JSON ocupan KBs).
- **Total: 0 €/mes** en uso normal.

## Estructura

```
portfolio-app/
├── public/
│   └── index.html               # La PWA completa
├── netlify/
│   └── functions/
│       ├── _auth.js             # Helper compartido JWT
│       ├── login.js             # POST /api/login
│       ├── data-get.js          # GET /api/data-get
│       └── data-save.js         # POST /api/data-save
├── scripts/
│   └── hash-password.js         # Generador de hash bcrypt
├── schema.sql                   # Schema Neon
├── netlify.toml                 # Config Netlify
├── package.json
└── README.md
```

## Seguridad
- ✅ Password nunca viaja sin TLS (Netlify HTTPS por defecto).
- ✅ Password almacenada solo como hash bcrypt (cost 12).
- ✅ Rate limiting: 5 intentos fallidos/10min por IP → 429.
- ✅ JWT firmado con `JWT_SECRET`, expira en 1h.
- ✅ `sessionStorage` (no `localStorage`) para el token → se borra al cerrar Safari.
- ✅ Sanitización de payloads en `data-save` (límite 500KB, máx 5000 txs).
- ✅ Auditoría de logins en tabla `login_attempts`.

## Cambiar la contraseña
1. Volver a ejecutar `npm run hash-password` localmente.
2. Actualizar la variable `APP_PASSWORD_HASH` en Netlify.
3. Redeploy.

## Troubleshooting

**"Server misconfigured"** → te falta `JWT_SECRET` o `APP_PASSWORD_HASH`. Revisa env vars y haz redeploy.

**El login falla pero la contraseña es correcta** → asegúrate de no haber copiado espacios extra al pegar el hash. Empieza por `$2a$12$` o `$2b$12$`.

**No carga datos** → comprueba que ejecutaste `schema.sql` en Neon.

**Rate limit** → si te bloqueaste, ve al SQL Editor de Neon y ejecuta:
```sql
DELETE FROM login_attempts WHERE success = false AND created_at > now() - interval '10 minutes';
```
