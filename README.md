# Terra Tycoon 3D

Base inicial de un juego 3D online con mundo procedural compartido, cuentas dentro del propio juego, multijugador en tiempo real, parcelas, edificios e ingresos pasivos.

Este repositorio contiene código, no credenciales ni un despliegue ya realizado. Para jugarlo en internet hay que configurar Supabase y publicar el servidor detrás de HTTPS/WSS.

## Incluye

- Cliente 3D con Three.js y modelos low-poly originales generados por código.
- Chunks proceduralmente generados alrededor de cada jugador con una semilla común.
- Servidor Node.js autoritativo para movimiento, compras, construcción e ingresos.
- Multijugador por WebSockets, sin bots ni turnos.
- Registro e inicio de sesión con usuario y contraseña mediante Supabase Auth.
- Token de actualización en cookie `HttpOnly`; el navegador no recibe la clave `service_role`.
- Tablas y funciones Postgres transaccionales para evitar compras duplicadas y condiciones de carrera.
- RLS activado y sin políticas para `anon`/`authenticated`: el navegador no accede directamente a las tablas.

## Requisitos

- Node.js 20 o superior.
- Un proyecto de Supabase.
- Un dominio con HTTPS y WSS para producción.

## Puesta en marcha

1. Instala las dependencias:

   ```bash
   npm install
   ```

2. En Supabase, abre **SQL Editor** y ejecuta completo `supabase/schema.sql` como `postgres`.

3. Copia la configuración de ejemplo:

   ```bash
   cp .env.example .env
   ```

4. Completa `.env`:

   | Variable | Uso |
   | --- | --- |
   | `SUPABASE_URL` | URL del proyecto Supabase. |
   | `SUPABASE_ANON_KEY` | Clave anónima usada solo en el servidor para Auth. |
   | `SUPABASE_SERVICE_ROLE_KEY` | Clave privada del servidor. Nunca uses un prefijo `VITE_` ni la envíes al navegador. |
   | `WORLD_SEED` | Semilla pública del mundo compartido. Debe ser idéntica para todos los jugadores. |
   | `CLIENT_ORIGIN` | Origen exacto permitido, por ejemplo `http://localhost:5173`. |
   | `COOKIE_SECURE` | `true` en producción con HTTPS. |
   | `PORT` | Puerto del servidor, `3001` por defecto. |

5. Inicia cliente y servidor:

   ```bash
   npm run dev
   ```

6. Abre `http://localhost:5173`, crea una cuenta y entra con el mismo usuario y contraseña.

## Cuentas con nombre de usuario

El servidor normaliza el nombre de usuario y lo convierte en un correo sintético del dominio reservado `players.terra-tycoon.invalid`. Supabase Auth gestiona la contraseña; la base de datos del juego no guarda contraseñas. Las cuentas se crean confirmadas mediante la API de administrador, por lo que no se envían correos de verificación.

No cambies este dominio sin planificar una migración de las cuentas existentes.

## Controles

- **WASD** o **flechas**: mover el personaje.
- **Arrastrar**: girar la cámara.
- **Clic en el terreno**: seleccionar una parcela.
- Botones del panel: comprar, construir o mejorar y recolectar ingresos.

## Compilación y pruebas

```bash
node --test shared/*.test.js server/*.test.js
npm run check
npm run build
```

Para servir cliente y servidor juntos en producción:

```bash
NODE_ENV=production COOKIE_SECURE=true CLIENT_ORIGIN=https://tu-dominio.example npm start
```

Ejecuta `npm run build` antes. En producción utiliza HTTPS/WSS, un reverse proxy, límites de velocidad de Supabase Auth, monitorización de errores, copias de seguridad y pruebas de carga.

## Estructura

```text
src/             Cliente 3D, interfaz y red
server/          API, Auth, WebSockets y reglas autoritativas
shared/          Mundo procedural y reglas compartidas
supabase/        Esquema, RLS, trigger y funciones transaccionales
```

## Límites de esta base

- No se ha creado ni configurado un proyecto Supabase desde este repositorio.
- La presencia y la posición están en memoria; al desconectarse el último socket, la posición vuelve al punto de aparición al reconectar.
- La carga inicial de parcelas está limitada a 5.000 registros. Antes de crecer, añade paginación y actualizaciones incrementales.
- Faltan pruebas de carga, observabilidad, moderación, anti-trampas avanzada y endurecido completo para producción.
- El despliegue público requiere autorización y configuración separada; no está incluido en este código.
