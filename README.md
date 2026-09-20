# Portfolio App — Despliegue en Netlify + Neon

> **v0.1.16** · Cifrado E2E + Passkeys (Face ID / Touch ID) + gestión de activos + evolución del valor de mercado

## Resumen
- **Frontend**: PWA en `public/` (HTML + JS modular).
- **Backend**: Netlify Functions (`login`, `data-get`, `data-save`, `passkey-*`).
- **BD**: Neon Postgres vía la integración de Netlify.
- **Auth**:
  - Contraseña única hasheada con bcrypt + JWT con expiración 1h.
  - Passkeys WebAuthn opcionales (Face ID / Touch ID) con extensión PRF.
- **Cifrado**: AES-GCM 256 end-to-end. El servidor sólo ve ciphertext; la clave
  se deriva en el navegador con PBKDF2-SHA256 (600k iteraciones) a partir de la
  contraseña, o bien del output PRF del passkey.

## Cómo funciona el cifrado E2E

```
            ┌─────────────────────────────┐
            │  En tu navegador / iPhone   │
            ├─────────────────────────────┤
   password │  PBKDF2 → KEK_pw            │
            │  AES-GCM unwrap → DEK       │ ◄── envuelta con la KEK
   passkey  │  WebAuthn PRF → KEK_pk      │
            │  AES-GCM unwrap → DEK       │
            │                             │
            │  DEK ⇄ txs/prices (claro)   │
            └─────────────┬───────────────┘
                          │ ciphertext + IV
                          ▼
            ┌─────────────────────────────┐
            │  Netlify Functions          │
            │  + Neon Postgres            │ ← sólo bytes opacos
            └─────────────────────────────┘
```

- El **DEK** (data-encryption-key) es una clave AES-GCM aleatoria generada en
  el navegador la primera vez que se activa el cifrado.
- El **DEK** se envuelve con dos KEKs distintas:
  - `wrapped_dek_pw` — KEK derivada de la contraseña (PBKDF2 + salt aleatoria).
  - `wrapped_dek_pk` — una por cada passkey registrada, usando la extensión PRF
    de WebAuthn como fuente de entropía determinista.
- Cualquiera de las dos vías recupera el mismo DEK y descifra los datos.
- **Si pierdes la contraseña Y todas las passkeys, los datos son irrecuperables.**

## Despliegue paso a paso

### 1. Subir el repo a GitHub
```bash
git init
git add .
git commit -m "Initial commit"
gh repo create portfolio-app --private --source=. --push
```

### 2. Conectar a Netlify
- En Netlify dashboard → **Add new site** → **Import from Git** → elige el repo.
- Build settings se autodetectan desde `netlify.toml`. Deploy.

### 3. Provisionar Neon Database
- Site de Netlify → **Extensions** → busca **Neon** → **Install**.
- Tras instalar, te crea un proyecto Neon vinculado y añade `NETLIFY_DATABASE_URL`.
- Abre el dashboard de Neon → tu proyecto → **SQL Editor**.
- Pega el contenido de `schema.sql` y ejecuta. Verás el mensaje *"Schema v0.1.0 creado/actualizado correctamente"*.

> **Si vienes de v0.0.x**: el script `schema.sql` es idempotente. Las columnas
> y tablas nuevas se añaden sin tocar los datos existentes. Tras la primera
> login, el cliente ejecutará el bootstrap del cifrado automáticamente.

### 4. Generar tu contraseña
```bash
npm install
npm run hash-password
```
Introduce tu contraseña. Te devuelve un hash bcrypt — cópialo entero.

### 5. Configurar variables de entorno en Netlify
**Site settings → Environment variables** → añadir:

| Variable | Valor |
|---|---|
| `APP_PASSWORD_HASH` | Hash bcrypt generado en el paso 4 |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `WEBAUTHN_RP_ID` *(opcional)* | Dominio sin esquema (ej. `securefolio.danidev.eu`). Si no se define se deriva del `Origin` de cada request. |
| `WEBAUTHN_ORIGIN` *(opcional)* | Origin completo (ej. `https://securefolio.danidev.eu`). En producción es recomendable fijarlo. |

⚠️ Tras añadirlas, **redeploy** (Deploys → Trigger deploy → Deploy site).

### 6. Primer login
- Abre la URL en Safari iPhone.
- Introduce la contraseña → la app:
  1. Activa el cifrado E2E automáticamente (genera DEK + salt, envuelve con KEK derivada del password).
  2. Hace bootstrap del servidor: `schema_version` pasa de 0 a 1, los datos en claro se reemplazan por ciphertext.
- Desde el **menú lateral** puedes **Registrar Face ID / Touch ID** para los próximos accesos.

### 7. Instalar como app en iPhone
- Abre la URL en **Safari**.
- **Compartir** → **Añadir a pantalla de inicio**.

## Gestionar activos (tickers / símbolos)

Desde el **menú lateral → "Activos"** puedes añadir o eliminar los tickers con
los que operas:

- **Añadir**: indica símbolo (ej. `SOL`), nombre, plataforma y la fuente de
  precio — **CoinGecko** (cripto, usando su `id`, ej. `solana`), **Yahoo
  Finance** (acciones/ETF, usando el símbolo, ej. `MWRD.PA`) o **manual** (sin
  API; el precio se introduce a mano en la pestaña *Precios*).
- **Eliminar**: sólo es posible si el activo **no tiene movimientos** asociados;
  si los tiene, primero hay que borrarlos desde el *Historial*.

> 🔒 **Medida de seguridad:** antes de **guardar** un alta o una baja en la base
> de datos se pide la **contraseña de la app** en un cuadro de diálogo, que se
> reverifica server-side (`/api/verify-password`). La lista de activos viaja
> **cifrada E2E** junto al resto de tus datos: el servidor nunca la ve en claro.

## Gráfico de evolución mensual

El gráfico ampliado (tocar la tarjeta *evolución mensual* del dashboard) pinta
dos series:

- **Coste base** (punteado): aportaciones netas acumuladas vía FIFO.
- **Valor de mercado** (línea de acento): unidades en cartera al cierre de cada
  mes × cierre mensual del activo. El mes en curso usa el precio en vivo.

Los cierres mensuales se obtienen de **CoinGecko** (cripto; el plan gratuito
limita a los últimos 365 días) y de **Yahoo Finance** (bolsa/ETF, hasta 5 años,
vía `/api/yahoo-quote?history=monthly`). Como los meses cerrados no cambian, se
cachean **cifrados E2E** en el blob (`histPrices`) y solo se piden los que
falten. Los meses sin precio disponible se omiten de la línea de valor.

## Cambiar la contraseña

⚠️ Cuidado: cambiar `APP_PASSWORD_HASH` sin más **invalida la KEK_pw**, así que
el wrapped_dek_pw existente deja de poder descifrarse con la nueva contraseña.
Procedimiento seguro:

1. **Si tienes passkey registrada**: cambia el hash, redeploya, entra con
   passkey (que sigue funcionando porque tiene su propio wrapped DEK). Una vez
   dentro, abre la consola del navegador y ejecuta `bootstrapEncryption(nuevaContraseña, null)` — actualizará el wrapped_dek_pw para la nueva contraseña.
2. **Si NO tienes passkey**: la única opción segura es exportar los datos
   antes (manualmente desde el SQL Editor de Neon ya no se puede — están
   cifrados), o aceptar la pérdida. Por eso **registra al menos una passkey en cuanto puedas.**

> Mejora futura prevista: UI dedicada "cambiar contraseña" que re-envuelva el
> DEK con la nueva KEK_pw sin necesidad de consola.

## Estructura

```
portfolio-app/
├── public/
│   ├── index.html
│   ├── styles.css
│   └── js/
│       ├── app.js           # Bootstrap + flujos de login (password + passkey)
│       ├── crypto.js        # PBKDF2 / AES-GCM / wrap-unwrap
│       ├── passkeys.js      # WebAuthn + extensión PRF
│       ├── state.js         # Estado global + DEK en memoria/sessionStorage
│       ├── sync.js          # Cifrado de payload + debounced save
│       ├── assets.js        # Alta/baja de tickers + gate de contraseña
│       └── ...
├── netlify/functions/
│   ├── _auth.js
│   ├── _webauthn.js
│   ├── login.js
│   ├── verify-password.js  # reverificación de contraseña (operaciones sensibles)
│   ├── data-get.js
│   ├── data-save.js
│   ├── passkey-register-start.js
│   ├── passkey-register-finish.js
│   ├── passkey-login-start.js
│   ├── passkey-login-finish.js
│   ├── passkey-list.js
│   └── passkey-delete.js
├── scripts/hash-password.js
├── schema.sql
├── netlify.toml
├── package.json
└── README.md
```

## Seguridad
- Datos cifrados E2E (AES-GCM 256). El servidor nunca ve transacciones en claro.
- Clave derivada con PBKDF2-SHA256, 600.000 iteraciones (OWASP 2023).
- Passkeys WebAuthn con `userVerification: required` y `residentKey: required`.
- Verificación server-side completa de attestation + assertion vía `@simplewebauthn/server`.
- Contadores anti-replay actualizados en cada login con passkey.
- Retos WebAuthn de un único uso, TTL 5 min, persistidos en `webauthn_challenges`.
- Rate limiting: 5 intentos fallidos / 10 min por IP → 429 (sólo password; passkey usa userVerification del autenticador).
- JWT firmado con `JWT_SECRET`, expira en 1h.
- `sessionStorage` (token + DEK) — se borra al cerrar Safari/PWA.
- Sanitización de payloads en `data-save` (límite 800KB).
- Auditoría de logins en `login_attempts` con método (`password` / `passkey` / `reauth`).
- Reverificación de contraseña (`/api/verify-password`) para alta/baja de activos:
  exige JWT válido + bcrypt, mismo rate-limit que el login, y responde `403` (no
  `401`) ante contraseña incorrecta para no cerrar la sesión activa.

## Troubleshooting

**"Server misconfigured"** → falta `JWT_SECRET` o `APP_PASSWORD_HASH`. Revisa env vars y haz redeploy.

**"No se pudo descifrar (¿contraseña cambiada?)"** → has cambiado `APP_PASSWORD_HASH` sin re-envolver el DEK. Entra con passkey si la tienes (sección *Cambiar la contraseña*).

**"Este autenticador no soporta la extensión PRF"** → necesitas iOS 18+ / Safari 18+ / Chrome 132+ con autenticador interno. En iOS 17 la extensión PRF aún no estaba disponible.

**Rate limit** → si te bloqueaste, en el SQL Editor de Neon:
```sql
DELETE FROM login_attempts WHERE success = false AND created_at > now() - interval '10 minutes';
```

**Borrar todas las passkeys (pánico)** → SQL Editor:
```sql
DELETE FROM passkeys;
```
La próxima vez tendrás que entrar con contraseña y volver a registrarlas.

**Reset total del cifrado (vuelve a empezar — destruye datos)** → SQL Editor:
```sql
UPDATE portfolio_data SET
  kdf_salt = NULL, kdf_iterations = NULL, wrapped_dek_pw = NULL,
  enc_iv = NULL, enc_ciphertext = NULL, schema_version = 0,
  txs = '[]'::jsonb, prices = '{}'::jsonb,
  price_meta = '{}'::jsonb, fx_cache = '{}'::jsonb
WHERE id = 'main';
DELETE FROM passkeys;
```

## Coste estimado
- Netlify Free: 100GB ancho de banda + 125k invocaciones/mes.
- Neon Free: 0.5 GB + autosuspend.
- **Total: 0 €/mes** en uso normal.
