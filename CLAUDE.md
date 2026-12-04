# CLAUDE.md

@AGENTS.md

App personal de Facu ("Second Brain"): **Hábitos**, **Journal**, **Gastos**, **Plan semanal**, **Notas** e **Inicio** (`/`), que junta todo en un tablero, más las **Herramientas** del menú lateral (Revisión semanal, Análisis, Salud, Resumen, Enfoque, Rueda de la vida, Valores, Avisos, Datos, Historial). Reemplaza a HabitNow, My Diary, su app de gastos y Notion. La interfaz va en español de Uruguay y tiene que andar bien en el celular.

**El detalle de cada función (qué pidió Facu, cuándo, por qué y en qué archivo está) vive en `docs/historia.md`.** No se carga solo: antes de tocar algo, buscá ahí con grep el nombre de la pantalla, la función o el `AppSetting`. Al terminar un cambio, anotalo en su sección de `docs/historia.md`; acá solo van las reglas que valen siempre.

## Comandos

```bash
npx prisma dev --name sb-local --detach   # Postgres local (PGlite)
npm run dev                               # :3000
npx tsc --noEmit && npx eslint src && npm test   # Vitest, tests/*.test.ts, <2 s
node --env-file=.env scripts/seed-demo.ts         # + seed-journal-demo.ts, seed-gastos-demo.ts (solo local)
```

- Migraciones a mano (PGlite no tiene base sombra): `mkdir prisma/migrations/<fecha>_<nombre>`, `npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script > .../migration.sql`, `npx prisma migrate deploy`. Frenar `npm run dev` antes de `prisma generate` (en Windows bloquea el motor). **Nunca `prisma db push`.**
- Si la base local aparece vacía ("table … does not exist"): `npx prisma migrate deploy` y los tres seeds.
- PGlite es una sola sesión: `DATABASE_URL` lleva `connection_limit=1`. `LOCAL_SIN_LOGIN` en `.env` entra sin contraseña (solo local).
- **Antes de subir** (hook `.githooks/pre-push`): tsc, eslint y `scripts/chequeo-visual.mjs` (todas las pantallas en 360/390/1024/1440, claro y oscuro; frena por desborde, errores de consola o contraste < 4,5:1). Necesita `npm run dev` corriendo; sin servidor avisa y deja subir.
- Para correr código con `server-only` desde un script: `JITI_ALIAS={"server-only":"<archivo vacío>"} node node_modules/jiti/lib/jiti-cli.mjs script.ts`.

## Producción

- https://second-brain-ochre-phi.vercel.app (Vercel, `gru1`), repo privado `facundolapente-blip/second-brain`, base Neon `second-brain` (sa-east-1). Secretos en `.env.production.local` (fuera de git); contra producción: `set -a; . ./.env.production.local; set +a` y `DATABASE_URL="$DIRECT_URL"` para scripts. Lo que no está ahí (p. ej. `BLOB_READ_WRITE_TOKEN`) sale de `npx vercel env pull <archivo temporal> --environment=production`; borrarlo después.
- **Cada push a `main` despliega solo** y aplica las migraciones. **Juntar cambios y subir pocas veces por día**: el plan gratis tiene 10 GB de "Function Storage" y cada deploy ocupa ~2,85 GB. Si se llena: `npx vercel rm <deploy viejo>` (nunca el de producción).
- Prisma sin motor de Rust (`engineType = "client"`, adaptador de node-postgres): todo cliente se crea con `nuevoPrisma()` de `src/lib/prisma-conexion.ts`; `new PrismaClient()` sin adaptador falla.
- Crons de Vercel (solo diarios en Hobby): 18 a `/api/cron/avisos` (uno por hora; también sincronizan reloj y Google Calendar) y `/api/cron/respaldo` (respaldo diario en Vercel Blob).

## Stack y reglas de código

Next.js 16 (App Router, páginas `force-dynamic` + `revalidatePath`; **leer `node_modules/next/dist/docs/` antes de usar APIs de Next**), React 19, Prisma 6 + Postgres, Tailwind v4, Better Auth (lista blanca `ALLOWED_EMAILS`), íconos Phosphor (no lucide).

- **Días**: strings `YYYY-MM-DD` en zona `America/Montevideo` (`src/lib/dates.ts`); nunca hora local. Horas siempre en 24 h (`hourCycle: "h23"`).
- **Plata**: en el código, centavos enteros (`toCents`, `parseAmount` en `finance-logic.ts`); nunca floats de pesos. **Los saldos de las cuentas son intocables**: ningún arreglo o migración puede cambiar el saldo final de una cuenta.
- **Acciones desde el cliente**: `useSafeTransition`, `safeForm(...)` o `quiet(promesa)` (`components/safe-action.ts`), nunca `useTransition` a secas. Cada server action empieza con `exigirSesion()`.
- **Sin conexión**: toda acción que se llama desde una pantalla sale de `@/lib/offline/<módulo>` (envuelta con `queueable`). Lo que crea o suma va con `{ once: true }` (pasa por `runOnce`); lo que se pisa (tildes, autoguardado) con `key`.
- **Borrar**: siempre `trashAndDelete(kind, id)` (papelera de 30 días) y el aviso "Deshacer" (`notifyDeleted`). Nunca `window.confirm`: `ConfirmButton`.
- Lógica pura en `src/lib/*-logic.ts` con pruebas en `tests/`; consultas en `src/lib/<módulo>.ts`; acciones en `src/lib/<módulo>-actions.ts`. Un bug sin arreglar va como `it.fails`.
- Configuraciones sueltas en `AppSetting` (clave → JSON). Los secretos (`reloj_intervals`, `google_calendar_token`) quedan fuera de los respaldos (`SECRET_SETTINGS`).
- App de una sola persona: los datos no llevan `userId`. `src/proxy.ts` valida la sesión contra la base en cada página y API.

## Diseño (reglas de Facu)

- **Todo diseño, maqueta u opción que se le muestre se arma dentro de la app** (pantalla de prueba local que no se sube) con las piezas reales, y se le pasan capturas reales de celular y compu, en claro y oscuro. Nunca widgets del chat ni páginas sueltas. Cuando pide diseños, mostrarlos antes de programar.
- Toda sección es `TintedCard` y las cifras de resumen `StatTile` (`components/tinted-card.tsx`): banda teñida con el color del módulo (`data-module` en su layout; `tone` solo en Inicio y en Revisión/Resumen/Análisis), barra fina, nunca anillos. El CSS de `.tcard-*` no tiene capa: para pisarlo con Tailwind hace falta `!`.
- Tipografía Geist (números y rótulos en Geist Mono); sin serif ni itálicas. Colores solo con tokens de `globals.css`; claro y oscuro siempre. Campos de texto a 16 px en el celular.
- **Nada se mueve solo** (ni reordenarse ni entrar al cargar); lo que mueve el dedo sí. Animaciones con las utilidades de `globals.css` y `components/motion.ts`, y con movimiento reducido solo fundidos.
- Celular: sin botones flotantes (el "+" va en la barra de abajo), hojas que se cierran arrastrando, mantener apretado abre el mismo menú que el clic derecho de la compu (`showContextMenu`, `useHoldMenu`). Un deslizar es un atajo: la acción también tiene que estar en un menú o en la hoja.
- Gráficos: un solo eje, leyenda con 2+ series, tooltip con puntero y teclado, siempre "Ver como tabla"; barras y rótulos con las mismas columnas fijas.
- En pantalla no se dice "sapo" (es "Tarea prioritaria") ni "escalera" (es "paso").

## Cómo trabajar con Facu

- Responder siempre en español rioplatense, sin tecnicismos.
- Subir a `main` y aplicar cambios de datos en producción sin preguntar, salvo lo destructivo. No esperar el deploy: subir y avisar.
- Textos que van hacia afuera (perfil de WhatsApp, mensajes) se le muestran antes de publicarlos.
- Nunca poner contraseñas, claves ni tokens en campos; si hace falta, lo hace él.
