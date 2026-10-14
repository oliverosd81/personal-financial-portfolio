# Changelog

Formato basado on [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y versionado [SemVer](https://semver.org/lang/es/).

## [0.1.18] — 2026-10-14

### Añadido
- **Pantalla de Archivo**: nueva vista para activos con saldo 0 que permite revisar la rentabilidad final y el coste histórico sin ensuciar el dashboard principal.

### Cambiado
- **Filtro de Dashboard**: ahora solo muestra activos donde el capital invertido es mayor que cero (`invested > 0`), ocultando los activos cerrados.

## [0.1.17] — 2026-09-20

### Corregido
- **Gestión de passkeys**: los errores al cargar la lista ya no se convierten
  silenciosamente en una lista vacía; el modal muestra el motivo recibido del
  servidor.
- **Compatibilidad con SimpleWebAuthn v14**: corregida la estructura de
  credenciales usada al registrar y autenticar passkeys. La versión actual
  devuelve la credencial dentro de `registrationInfo.credential` y requiere
  `credential` en las verificaciones de login.

## [0.1.16] — 2026-09-20

### Corregido
- **Borrado de passkeys en el modal**: se resolvió la discrepancia de nombres de
  propiedades (`credentialId` vs `credential_id`, `createdAt`, `lastUsedAt`),
  que provocaba que el botón de eliminación enviase un ID `undefined`,
  haciendo que el backend no borrase ninguna fila mientras la UI reportaba éxito.
- **Validación en endpoint de borrado** (`passkey-delete.js`): valida que
  `credentialId` sea una cadena no vacía y distinta de `"undefined"`, y
  utiliza `RETURNING credential_id` para confirmar que se eliminó realmente la fila.
- **Autenticación con múltiples passkeys**: se eliminó la propiedad no estándar
  `evalByCredential` que provocaba fallos de sintaxis o incompatibilidad en Safari/Chrome.
  Ahora todas las passkeys del usuario reutilizan la misma sal PRF determinista al
  registrarse, permitiendo que la evaluación estándar `prf.eval.first` funcione
  sin importar qué dispositivo o passkey seleccione el usuario.
- **Orden de selección de passkey** (`passkey-login-start.js`): las credenciales
  se ordenan por `last_used_at DESC`, priorizando el dispositivo usado más recientemente.

## [0.1.15] — 2026-09-20

### Añadido
- **Modal de gestión de passkeys** (menú lateral → «Passkey»): sustituye el
  botón de registro directo por un modal completo al estilo del de Activos.
  - **Lista** de passkeys registradas con nombre, fecha de creación y último uso.
  - **Registrar** nueva passkey desde el modal (mismo flujo WebAuthn + PRF).
  - **Eliminar** passkeys individualmente con confirmación.
- **Soporte multi-passkey mejorado** en el login: se envía `evalByCredential`
  con el salt PRF de cada credencial para que el navegador use el salt correcto
  independientemente de la passkey seleccionada por el usuario.

### Cambiado
- **`_webauthn.js` / `getRp()`**: acepta `clientDataJsonOrigin` y devuelve
  arrays `expectedOrigins` y `expectedRPIDs` con los dominios canónicos de la
  app. Las verificaciones de registro y login usan esos arrays en lugar de un
  solo valor, eliminando fallos por discrepancia de origin en PWA / redirecciones.
- **`passkey-register-start.js`**: `excludeCredentials: []` para permitir
  re-registrar Face ID en el mismo dispositivo sin `InvalidStateError`.
- **`passkey-register-finish.js`**: `ON CONFLICT (credential_id) DO UPDATE` para
  que re-registrar una passkey actualice la clave pública, salt PRF y DEK
  envuelto sin error de duplicado. Chequeo PRF más flexible (acepta
  `prf.results` además de `prf.enabled`).
- **`passkey-login-finish.js`**: fija `counter: 0` en la verificación para
  evitar bloqueos por passkeys sincronizadas (iCloud Keychain / Google Password
  Manager) donde el contador no se propaga entre dispositivos. Mensajes de error
  más descriptivos.

## [0.1.14] — 2026-08-30

### Añadido
- **Operaciones de Conversión / Swap entre activos** (ej. Tether Gold a ETH, BNB a ETH):
  - Nuevo selector en la pestaña **Operar**: `Aportación`, `Retiro` y `Conversión`.
  - Permite elegir activo origen y activo destino, indicar unidades entregadas y recibidas, valoración de la operación (EUR/USD) y comisión.
  - **Cálculo FIFO y plusvalía/minusvalía realizada** (criterio fiscal en España): consume lotes del activo origen calculando la ganancia o pérdida patrimonial generada y da de alta un nuevo lote en el activo destino con el coste de adquisición imputado.
  - **Preview dinámico** de la permuta con unidades, coste FIFO, P&L realizada y ratio efectivo de cambio.
  - Estimación sugerida de valoración por cotización de mercado en vivo.
  - Soporte completo en el **Historial de movimientos** (badge `CONVERSIÓN`, filtro por tipo `Conversiones`, búsqueda por cualquiera de los activos involucrados y confirmación de borrado protegida).
  - Integración en el **Dashboard** (posiciones, donut, evolución mensual), **Comisiones** y **Gráfico mensual ampliado**.
  - Protección de borrado en la gestión de activos si un activo participa en alguna conversión.

## [0.1.13] — 2026-06-10

### Añadido
- **Línea de valor de mercado en el gráfico de evolución ampliado**: además del
  coste base, el gráfico de tipo *Línea* muestra ahora la evolución del valor
  del portfolio mes a mes (unidades en cartera al cierre de cada mes × cierre
  mensual del activo). El coste base pasa a verse punteado debajo cuando hay
  datos de valor, y el tooltip añade **Valor** y **P&L latente** por mes.
- **Precios históricos mensuales** (`public/js/hist-prices.js`):
  - Cripto: CoinGecko `market_chart` (hasta 365 días atrás en el plan gratuito).
  - Bolsa/ETF: Yahoo Finance vía la Netlify Function (`history=monthly`,
    rango 5 años), con conversión USD→EUR por mes (Frankfurter) si hiciera falta.
  - Los cierres de meses pasados son inmutables: se **cachean en el blob
    cifrado** (`histPrices`) y solo se consultan los meses que falten (máximo
    un intento por activo y sesión). El mes en curso usa el precio en vivo.
  - Los meses sin precio disponible (p.ej. cripto de hace más de un año) se
    omiten de la línea de valor sin romper el resto del gráfico.
- El pie del modal muestra también el **Valor** actual de los activos visibles.

### Cambiado
- `yahoo-quote.js` acepta `?history=monthly` y devuelve cierres mensuales
  (`{ currency, points: [{ month, close }] }`) con cache de 1 hora.

## [0.1.12] — 2026-06-02

### Añadido
- **Filtros y orden en el Historial de movimientos** (mismo estilo de panel que
  el de Activos del Dashboard, con botón de filtro y badge de filtros activos):
  - **Orden por fecha**: más reciente / más antiguo (descendente / ascendente).
  - **Tipo**: todos / aportaciones / retiros.
  - **Activo**: todos o uno concreto (chips generados desde los activos
    existentes).
  - **Periodo**: selects en cascada **Año → Mes → Día**. El mes sólo se habilita
    tras elegir un año, y el día tras elegir un mes (así "junio" siempre es
    "junio de ese año"); al volver a "Año = Todos" se limpian mes y día.
  - El contador muestra "N de TOTAL" cuando hay filtros activos, y se ofrece
    "Restablecer filtros" si ningún movimiento coincide. El cálculo FIFO/P&L
    sigue usando el histórico completo (los filtros sólo afectan a la vista).
  - La selección se persiste en `localStorage`.

## [0.1.11] — 2026-06-02

### Cambiado
- **Eliminar un movimiento del Historial ahora exige confirmación por escritura**
  (estilo "teclea el nombre del repo" de GitHub): se abre un modal que muestra
  los datos del movimiento y pide escribir su **fecha exacta** (`AAAA-MM-DD`)
  para habilitar el botón **Eliminar**. Sustituye al `confirm()` nativo, que
  permitía borrados accidentales de un solo clic — algo sensible porque borrar
  un movimiento recalcula el coste base FIFO y el P&L.

### Corregido
- En **modo claro**, el texto del botón **"Cancelar"** de los modales se veía
  blanco sobre fondo claro (invisible): la regla que pone texto blanco en los
  `.btn` rellenos también afectaba a `.btn-secondary`. Se restaura el texto
  oscuro para los secundarios dentro de los modales, sin tocar el botón de
  passkey del login (que va sobre fondo oscuro).

## [0.1.10] — 2026-06-02

### Cambiado
- **La pestaña "Precios" se movió al menú lateral** como **"Editar precios"**
  (ajuste manual de precios), liberando espacio en la barra de pestañas, que
  queda con Dashboard · Operar · Comisiones · Historial.
- **Menú lateral reordenado**: 1) Actualizar precios · 2) Editar precios ·
  3) Activos · 4) Passkey · 5) Modo oscuro · 6) Cerrar sesión.
- La navegación entre vistas se centraliza en un helper `showView()`; las vistas
  accesibles sólo desde el menú (como "Editar precios") no resaltan ningún tab.
- El título interno de la vista pasa de "actualizar precios" a "editar precios"
  para no confundirse con la acción "Actualizar precios" del menú.

## [0.1.9] — 2026-06-02

### Corregido
- **Los botones de pestañas (Dashboard/Operar/Precios…) y el filtro dejaban de
  responder tras abrir y cerrar el gráfico de evolución ampliado** (se podía
  seguir haciendo scroll pero no clicar). Causa: el SVG del modal contiene un
  `<rect class="chart-touch-zone" pointer-events="all">` para detectar el
  arrastre del tooltip; al ser un hijo que reactiva `pointer-events`, seguía
  siendo *clicable* aunque el modal cerrado tuviera `pointer-events: none`. Como
  el modal ocupa toda la pantalla (`inset: 0`) con `opacity: 0`, ese rectángulo
  invisible capturaba los clics de la pantalla principal. Ahora el SVG se vacía
  al cerrar el modal (+ regla CSS de seguridad que anula `pointer-events` en sus
  descendientes mientras está cerrado).
- **Algunos botones podían dejar de responder tras un rato de uso.** Dos causas
  adicionales que también se endurecen:
  1. `initApp()` se re-ejecuta al volver a iniciar sesión sin recargar la página
     (p.ej. cuando el token JWT caduca a la hora y un guardado/refresh recibe
     401). Volvía a registrar todos los listeners, `visibilitychange` y un
     `setInterval`. Los *toggles* acababan con handlers duplicados: el botón de
     menú se abría y se cerraba en el mismo tap. Ahora los listeners sobre
     elementos estáticos se enlazan **una sola vez**.
  2. El indicador de sincronización (fijo arriba-derecha, **solapado con el
     botón de menú**) no tenía `pointer-events: none` y su estado de **error**
     no se auto-ocultaba. Como en cada guardado aparece el chip "Guardando…",
     en conexiones lentas quedaba visible sobre el botón interceptando los
     toques tras unos minutos de uso. Ahora no captura toques y los estados
     terminales (`ok`/`error`) se auto-ocultan.
- **Endurecimiento defensivo:** el menú lateral cerrado lleva
  `pointer-events: none` para no interceptar toques durante la transición de
  cierre. Elimina toda una clase de fallos por overlays invisibles.

## [0.1.8] — 2026-06-02

### Añadido
- **Gestión de activos (tickers/símbolos)** desde el menú lateral → **"Activos"**.
  - Alta de nuevos activos indicando símbolo, nombre, plataforma y fuente de
    precio (**CoinGecko**, **Yahoo Finance** o **manual**). A los tickers nuevos
    se les asigna automáticamente un color de la paleta para gráficos e iconos.
  - Baja de activos existentes. **No se permite eliminar** un activo con
    movimientos registrados (protege la integridad del histórico y los cálculos
    FIFO); primero hay que borrar esos movimientos desde el Historial.
- **Reverificación de contraseña para operaciones sensibles.** Antes de
  **persistir** un alta o una baja de activo se pide la contraseña de la app en
  un cuadro de diálogo y se valida server-side en el nuevo endpoint
  `POST /api/verify-password` (bcrypt contra `APP_PASSWORD_HASH`, autenticado con
  JWT y con el mismo rate-limit que el login: 5 fallos / 10 min por IP).
- La lista de activos se persiste **cifrada E2E** como un campo `assets` más
  dentro del blob (`enc_ciphertext`). El servidor sigue sin ver datos en claro y
  **no hubo cambios de esquema** en la base de datos.

### Cambiado
- El `<select>` de activos del formulario "Operar", el editor de precios, el
  dashboard, el historial, las comisiones y el gráfico ampliado ahora se
  construyen dinámicamente desde el mapa `ASSETS` en memoria, ya no desde una
  lista fija en el HTML.
- `constants.js` separa `DEFAULT_ASSETS` (activos de fábrica) del mapa mutable
  `ASSETS`; `setAssets()` lo reescribe in-place al hidratar y siembra los
  defaults si el guardado llega vacío (compatibilidad con cuentas previas).
- `login_attempts.method` admite el valor `reauth` para auditar las
  reverificaciones de contraseña.

### Corregido
- El **gráfico ampliado** ("evolución detallada") no incluía los tickers
  añadidos durante la sesión hasta cerrar y volver a iniciar: los chips de
  activos sólo se generaban una vez en el setup. Ahora se reconstruyen en cada
  apertura del modal (los nuevos entran visibles por defecto y los eliminados se
  purgan del estado).

### Seguridad
- `verify-password` responde **403** (no 401) ante contraseña incorrecta, para
  que un fallo de reverificación **no** cierre la sesión activa; el 401 queda
  reservado a JWT ausente/expirado.

## [0.1.7] — 2026-05-29

### Seguridad
- **`jwt.verify` con lista explícita de algoritmos** (`{ algorithms: ['HS256'] }`)
  en `_auth.js`. Previene *algorithm-confusion attacks*
  (CVE-2022-23529 / 23540 / 23541) ante un futuro cambio accidental de
  `JWT_SECRET` a una clave asimétrica (RSA/EC), donde un atacante podría
  forzar `alg: HS256` usando la clave pública como secreto HMAC.
- **`jwt.sign` con `algorithm: 'HS256'` explícito** en `login.js` y
  `passkey-login-finish.js`. Hoy coincide con el default de la librería,
  pero fijarlo blinda contra cambios futuros del default. Resuelve M-01
  del informe de auditoría (`SECURITY_AUDIT.md`).

## [0.1.6] — 2026-05-28

### Cambiado
- **Cloudflare Web Analytics** migrado de auto-inject a **snippet manual**.
  El RUM en el dashboard de CF se configuró como "Habilitar con la instalación
  del snippet JS"; el `<script defer src="...beacon.min.js" data-cf-beacon>`
  se incrusta directamente en `index.html` antes de `</body>`.
- La CSP elimina el hash SHA-256 (`sha256-+041uo...`) que toleraba el loader
  inline en v0.1.5. `script-src` queda como `'self' https://static.cloudflareinsights.com`
  sin hashes — más mantenible y a prueba de rotación de snippets por parte de CF.

## [0.1.5] — 2026-05-28

### Corregido
- La CSP de v0.1.4 bloqueaba el beacon de **Cloudflare Web Analytics** (proxy
  CF activo). Se añade `https://static.cloudflareinsights.com` y el hash
  SHA-256 del loader inline a `script-src`, y `https://cloudflareinsights.com`
  a `connect-src`. La defensa H-01 se mantiene (sin `'unsafe-inline'`).
- Si CF actualiza su snippet inline, el hash dejará de coincidir; el navegador
  mostrará el nuevo hash en consola y bastará con sustituirlo en `netlify.toml`.

## [0.1.4] — 2026-05-28

### Seguridad
- **Content-Security-Policy** estricta en todas las rutas: `default-src 'self'`,
  `script-src 'self'` (sin `'unsafe-inline'`), `object-src 'none'`,
  `frame-ancestors 'none'`, `connect-src` acotado a las APIs de mercado
  consumidas desde el navegador (CoinGecko, Frankfurter). Cualquier XSS pierde
  el vector de exfiltración del JWT y el DEK desde `sessionStorage`.
- **Strict-Transport-Security**: `max-age=31536000` (1 año). Previene downgrade
  a HTTP en MITM. `includeSubDomains` queda pendiente hasta confirmar que todos
  los subdominios de `danidev.eu` están sobre HTTPS.
- **Permissions-Policy** ampliada: añadidos `payment`, `usb`, `magnetometer`,
  `accelerometer`, `gyroscope`, `interest-cohort`, `browsing-topics`.

### Cambiado
- Eliminados los seis `onclick="..."` inline del `index.html`; los botones de
  acción se enlazan por `id` mediante `addEventListener` en `app.js`. Requisito
  para servir bajo CSP sin `'unsafe-inline'` en `script-src`.

## [0.1.3] — 2026-05-25

### Añadido
- Botón **"Cerrar sesión"** en el menú lateral: limpia el token de sesión, el DEK
  en memoria y en `sessionStorage`, para el auto-refresh y vuelve a la pantalla
  de login.

## [0.1.2] — 2026-05-25

### Corregido
- Bug crítico en passkeys: `@simplewebauthn/server` v10 expone `credentialID`
  como `Base64URLString` (string), no como `Buffer`. El código previo aplicaba
  una segunda codificación sobre la string, generando un ID corrupto que iOS
  no podía emparejar con iCloud Keychain. Resultado: Safari mostraba el flujo
  cross-device QR en lugar de Face ID.
  - Las passkeys creadas antes de este fix son inservibles: hay que borrarlas
    (`DELETE FROM passkeys;`) y volver a registrar.

## [0.1.1] — 2026-05-25

### Añadido
- Endpoint público `/api/passkey-status` para que el login screen muestre el
  botón **"Entrar con Face ID"** sólo cuando hay al menos una passkey registrada.

### Cambiado
- Registro de passkey fuerza `authenticatorAttachment: 'platform'` para que iOS
  use Face ID/Touch ID locales en vez de ofrecer el flujo cross-device con QR.
- En el login WebAuthn, por defecto se anuncian `transports: ['internal']` si la
  BD no almacenó los transports al registrarse (Safari < 18 los omitía).

## [0.1.0] — 2026-05-25

### Añadido
- **Cifrado end-to-end** de los datos del portfolio: AES-GCM 256 en el navegador.
  El servidor sólo persiste ciphertext + IV; nunca ve transacciones en claro.
- Derivación de clave (KEK) desde la contraseña con PBKDF2-SHA256, 600.000
  iteraciones (OWASP 2023). La KEK envuelve un DEK aleatorio que cifra los datos.
- **Passkeys WebAuthn** (Face ID / Touch ID) opcionales, con extensión PRF para
  derivar una segunda KEK que envuelve el mismo DEK — permite recuperar acceso
  sin contraseña tras enrolar el biométrico.
- Verificación server-side completa de attestation y assertion vía
  `@simplewebauthn/server` v10.
- Bootstrap automático en primer login post-upgrade: el cliente cifra los datos
  legacy y los reemplaza sin pérdida.
- Nuevas tablas `passkeys` y `webauthn_challenges`; nuevas columnas en
  `portfolio_data` (`kdf_salt`, `kdf_iterations`, `wrapped_dek_pw`, `enc_iv`,
  `enc_ciphertext`, `schema_version`).
- UI: botón **"Entrar con Face ID / passkey"** en login; item **"Passkey"** en
  el menú lateral para registrar.

### Cambiado
- `login.js` ahora devuelve el material criptográfico (kdfSalt, wrappedDekPw,
  encIv, encCiphertext) además del JWT.
- `data-get.js` / `data-save.js` operan sobre ciphertext en vez de JSON en claro.
- `data-save.js` añade modo bootstrap para inicializar el cifrado E2E.
- `login_attempts` incluye columna `method` (`password` | `passkey`).
- Límite de payload en `data-save` subido a 800KB (ciphertext es ligeramente más
  grande que el plaintext).

### Seguridad
- `sessionStorage` aloja token + DEK exportado: se borra al cerrar Safari/PWA.
- Retos WebAuthn de un único uso, TTL 5 min, persistidos en BD.
- Contadores anti-replay actualizados en cada login con passkey.

## [0.0.3] — Pre-changelog

### Añadido
- Botón **"Actualizar precios"** en el menú lateral.
- Donut de distribución ordenado por valor.

### Corregido
- Cache busting en assets y headers `no-cache` para HTML (iOS PWA cacheaba
  versiones antiguas).

## [0.0.2] — Pre-changelog

### Añadido
- Gráfico mensual ampliable a pantalla completa con tipos (línea, área apilada,
  barras, comparativa %), filtros por rango y por activo, y tooltips.
- Menú lateral con toggle de modo claro/oscuro y versión de la app.

### Cambiado
- Precios Yahoo Finance se obtienen vía una Netlify Function propia en vez de
  allorigins (mayor fiabilidad y CORS controlado).

## [0.0.1] — Pre-changelog

### Añadido
- Versión inicial: PWA monoarchivo, login con contraseña hasheada (bcrypt) +
  JWT 1h, datos en Neon Postgres como JSON en claro.
- Panel de filtros y ordenación de activos.
- Backend: 3 Netlify Functions (`login`, `data-get`, `data-save`).
- Frontend refactorizado de un único `index.html` a módulos ES.

[0.1.17]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.16...v0.1.17
[0.1.12]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.11...v0.1.12
[0.1.11]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.10...v0.1.11
[0.1.10]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/oliverosd81/personal-financial-portfolio/compare/v0.0.3...v0.1.0
