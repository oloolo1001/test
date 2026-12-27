import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { createClient } from '@supabase/supabase-js';
import {
  BUILDING_TYPES,
  WORLD,
  buildingCost,
  incomePerHour,
  isValidParcelCoord,
  normalizeInput,
  parcelCenter,
  parcelPrice,
  spawnForUser
} from '../shared/world.js';
import {
  ValidationError,
  asyncHandler,
  normalizeUsername,
  usernameToEmail,
  validatePassword
} from './validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de entorno ${name}. Copia .env.example a .env y configúrala.`);
  return value;
}

const config = {
  port: Number(process.env.PORT) || 3001,
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  cookieSecure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  worldSeed: process.env.WORLD_SEED || 'terra-tycoon-2026',
  supabaseUrl: requiredEnv('SUPABASE_URL'),
  supabaseAnonKey: requiredEnv('SUPABASE_ANON_KEY'),
  supabaseServiceRoleKey: requiredEnv('SUPABASE_SERVICE_ROLE_KEY')
};

const admin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

function makeAuthClient() {
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

function getBearer(request) {
  const authorization = request.headers.authorization || '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : null;
}

async function getUser(token) {
  if (!token) throw new ValidationError('Sesión no válida', 401);
  const { data, error } = await makeAuthClient().auth.getUser(token);
  if (error || !data.user) throw new ValidationError('Sesión no válida', 401);
  return data.user;
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function refreshCookie(token, maxAge = 2_592_000) {
  const parts = [
    `terra_refresh=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/api/auth',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

function setRefreshCookie(response, token) {
  if (token) response.append('Set-Cookie', refreshCookie(token));
}

function clearRefreshCookie(response) {
  response.append('Set-Cookie', refreshCookie('', 0));
}

async function loadPlayerState(userId) {
  const [profileResult, parcelsResult, buildingsResult] = await Promise.all([
    admin.from('profiles').select('id,username,gold,last_income_at').eq('id', userId).maybeSingle(),
    admin.from('parcels').select('id,x,z,owner_id').eq('owner_id', userId),
    admin.from('buildings').select('parcel_id,kind,level,owner_id').eq('owner_id', userId)
  ]);
  const profile = unwrap(profileResult);
  if (!profile) throw new ValidationError('Perfil no encontrado', 404);
  return {
    profile,
    parcels: unwrap(parcelsResult) || [],
    buildings: unwrap(buildingsResult) || []
  };
}

async function loadWorldParcels() {
  const [parcelsResult, profilesResult, buildingsResult] = await Promise.all([
    admin.from('parcels').select('id,x,z,owner_id').range(0, 4999),
    admin.from('profiles').select('id,username'),
    admin.from('buildings').select('parcel_id,kind,level,owner_id').range(0, 4999)
  ]);
  const parcels = unwrap(parcelsResult) || [];
  const profiles = unwrap(profilesResult) || [];
  const buildings = unwrap(buildingsResult) || [];
  const names = new Map(profiles.map(profile => [profile.id, profile.username]));
  const buildingByParcel = new Map(buildings.map(building => [building.parcel_id, building]));
  return parcels.map(parcel => ({
    id: parcel.id,
    x: parcel.x,
    z: parcel.z,
    ownerId: parcel.owner_id,
    username: names.get(parcel.owner_id) || 'jugador',
    building: buildingByParcel.get(parcel.id) || null
  }));
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  const origin = request.headers.origin;
  if (origin && origin !== config.clientOrigin && request.path.startsWith('/api')) {
    return response.status(403).json({ error: 'Origen no permitido' });
  }
  if (origin === config.clientOrigin) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Vary', 'Origin');
  }
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    return response.sendStatus(204);
  }
  next();
});

app.get('/api/config', (request, response) => {
  response.json({
    worldSeed: config.worldSeed,
    parcelSize: WORLD.PARCEL_SIZE,
    chunkSize: WORLD.CHUNK_SIZE,
    buildingTypes: BUILDING_TYPES
  });
});

app.post('/api/auth/register', asyncHandler(async (request, response) => {
  const username = normalizeUsername(request.body?.username);
  const password = validatePassword(request.body?.password);
  const existing = unwrap(await admin.from('profiles').select('id').eq('username', username).maybeSingle());
  if (existing) throw new ValidationError('Ese usuario ya existe', 409);

  const { error } = await admin.auth.admin.createUser({
    email: usernameToEmail(username),
    password,
    email_confirm: true,
    user_metadata: { username }
  });
  if (error) {
    console.warn('Registro rechazado:', error.message);
    throw new ValidationError('No se pudo crear la cuenta');
  }
  response.status(201).json({ ok: true });
}));

app.post('/api/auth/login', asyncHandler(async (request, response) => {
  const username = normalizeUsername(request.body?.username);
  const password = validatePassword(request.body?.password);
  const { data, error } = await makeAuthClient().auth.signInWithPassword({
    email: usernameToEmail(username),
    password
  });
  if (error || !data.session) throw new ValidationError('Usuario o contraseña incorrectos', 401);
  setRefreshCookie(response, data.session.refresh_token);
  const state = await loadPlayerState(data.user.id);
  response.json({
    accessToken: data.session.access_token,
    expiresIn: data.session.expires_in,
    profile: state.profile
  });
}));

app.post('/api/auth/refresh', asyncHandler(async (request, response) => {
  const refreshToken = parseCookies(request.headers.cookie).terra_refresh;
  if (!refreshToken) throw new ValidationError('Sesión no válida', 401);
  const { data, error } = await makeAuthClient().auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session) {
    clearRefreshCookie(response);
    throw new ValidationError('Sesión no válida', 401);
  }
  setRefreshCookie(response, data.session.refresh_token);
  response.json({ accessToken: data.session.access_token, expiresIn: data.session.expires_in });
}));

app.post('/api/auth/logout', asyncHandler(async (request, response) => {
  const token = getBearer(request);
  if (token) {
    try {
      await admin.auth.admin.signOut(token);
    } catch {
      // La cookie se elimina aunque el token ya haya caducado.
    }
  }
  clearRefreshCookie(response);
  response.status(204).end();
}));

const requireAuth = asyncHandler(async (request, response, next) => {
  request.user = await getUser(getBearer(request));
  next();
});

app.get('/api/state', requireAuth, asyncHandler(async (request, response) => {
  response.json(await loadPlayerState(request.user.id));
}));

if (process.env.NODE_ENV === 'production') {
  const dist = path.join(root, 'dist');
  app.use(express.static(dist));
  app.get('*', (request, response, next) => {
    if (request.path.startsWith('/api') || request.path === '/ws') return next();
    response.sendFile(path.join(dist, 'index.html'), error => {
      if (error) next(error);
    });
  });
}

app.use((error, request, response, next) => {
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  response.status(status).json({
    error: status >= 500 ? 'Error interno' : error.message
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const players = new Map();

function send(socket, type, payload = {}) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type, ...payload }));
  }
}

function broadcast(type, payload = {}) {
  for (const player of players.values()) {
    for (const socket of player.sockets) send(socket, type, payload);
  }
}

function snapshot() {
  return {
    serverTime: Date.now(),
    players: [...players.values()].map(player => ({
      id: player.id,
      username: player.username,
      x: player.position.x,
      z: player.position.z,
      heading: player.heading
    }))
  };
}

function sendPrivateState(player) {
  const payload = { gold: player.gold, incomePerHour: incomePerHour(player.buildings) };
  for (const socket of player.sockets) send(socket, 'privateState', payload);
}

async function collectIncome(player) {
  const { data, error } = await admin.rpc('collect_income', {
    p_player: player.id,
    p_now: new Date().toISOString()
  });
  if (error) throw error;
  if (data && Number.isFinite(Number(data.gold))) player.gold = Number(data.gold);
  sendPrivateState(player);
}

function publicActionError(error) {
  const code = error?.message || '';
  const messages = {
    insufficient_gold: 'No tienes oro suficiente',
    parcel_owned: 'La parcela ya tiene dueño',
    not_owner: 'No eres el propietario de esa parcela',
    max_level: 'El edificio ya está en el nivel máximo',
    invalid_price: 'Precio no válido'
  };
  if (messages[code]) return messages[code];
  return error instanceof ValidationError ? error.message : 'No se pudo completar la acción';
}

async function authenticateSocket(socket, token) {
  const user = await getUser(token);
  const state = await loadPlayerState(user.id);
  let player = players.get(user.id);
  if (!player) {
    player = {
      id: user.id,
      username: state.profile.username,
      gold: Number(state.profile.gold),
      position: spawnForUser(user.id),
      input: { x: 0, z: 0 },
      heading: 0,
      sockets: new Set(),
      parcels: state.parcels,
      buildings: state.buildings
    };
    players.set(user.id, player);
  }
  player.sockets.add(socket);
  socket.userId = user.id;
  socket.isAuthenticated = true;
  clearTimeout(socket.authTimer);
  const parcels = await loadWorldParcels();
  send(socket, 'welcome', {
    playerId: user.id,
    profile: { ...state.profile, gold: player.gold },
    world: {
      seed: config.worldSeed,
      parcelSize: WORLD.PARCEL_SIZE,
      chunkSize: WORLD.CHUNK_SIZE
    },
    parcels,
    snapshot: snapshot()
  });
  sendPrivateState(player);
}

async function refreshParcel(player, x, z) {
  const parcels = await loadWorldParcels();
  const parcel = parcels.find(item => item.x === x && item.z === z);
  if (parcel) broadcast('parcelUpdated', { parcel });
}

async function handleMessage(socket, raw) {
  const message = JSON.parse(raw.toString());
  if (!message || typeof message.type !== 'string') throw new ValidationError('Mensaje no válido');

  if (!socket.isAuthenticated) {
    if (message.type !== 'auth' || typeof message.token !== 'string') {
      throw new ValidationError('Autenticación requerida', 401);
    }
    await authenticateSocket(socket, message.token);
    return;
  }

  const player = players.get(socket.userId);
  if (!player) {
    socket.close(4001, 'Sesión de juego no disponible');
    return;
  }

  if (message.type === 'input') {
    player.input = normalizeInput(message.dir);
    if (Math.hypot(player.input.x, player.input.z) > 0) {
      player.heading = Math.atan2(player.input.x, player.input.z);
    }
    return;
  }

  if (message.type === 'collectIncome') {
    await collectIncome(player);
    return;
  }

  if (message.type === 'buyParcel' || message.type === 'build') {
    const { x, z } = message;
    if (!isValidParcelCoord(x) || !isValidParcelCoord(z)) {
      throw new ValidationError('Parcela no válida');
    }
    const center = parcelCenter(x, z);
    const distance = Math.hypot(center.x - player.position.x, center.z - player.position.z);
    if (distance > WORLD.MAX_ACTION_DISTANCE) {
      throw new ValidationError('Estás demasiado lejos de la parcela');
    }

    if (message.type === 'buyParcel') {
      const price = parcelPrice(config.worldSeed, x, z);
      const { data, error } = await admin.rpc('purchase_parcel', {
        p_player: player.id,
        p_x: x,
        p_z: z,
        p_price: price
      });
      if (error) throw error;
      player.gold = Number(data.gold);
      const state = await loadPlayerState(player.id);
      player.parcels = state.parcels;
      player.buildings = state.buildings;
      await refreshParcel(player, x, z);
      sendPrivateState(player);
      return;
    }

    const kind = message.kind;
    if (!BUILDING_TYPES[kind]) throw new ValidationError('Tipo de edificio no válido');
    const parcel = player.parcels.find(item => item.x === x && item.z === z);
    if (!parcel) throw new ValidationError('not_owner');
    const existing = player.buildings.find(building => building.parcel_id === parcel.id);
    const currentLevel = Number(existing?.level) || 0;
    if (currentLevel >= WORLD.MAX_BUILD_LEVEL) throw new ValidationError('max_level');
    const price = buildingCost(kind, currentLevel);
    const { data, error } = await admin.rpc('construct_building', {
      p_player: player.id,
      p_x: x,
      p_z: z,
      p_kind: kind,
      p_price: price
    });
    if (error) throw error;
    player.gold = Number(data.gold);
    const state = await loadPlayerState(player.id);
    player.parcels = state.parcels;
    player.buildings = state.buildings;
    await refreshParcel(player, x, z);
    sendPrivateState(player);
  }
}

wss.on('connection', socket => {
  socket.isAlive = true;
  socket.isAuthenticated = false;
  socket.authTimer = setTimeout(() => socket.close(4001, 'Tiempo de autenticación agotado'), 10_000);
  socket.on('pong', () => { socket.isAlive = true; });
  socket.on('message', raw => {
    handleMessage(socket, raw).catch(error => {
      if (socket.isAuthenticated) {
        send(socket, 'actionError', { message: publicActionError(error) });
      } else {
        socket.close(4003, 'No autorizado');
      }
    });
  });
  socket.on('close', () => {
    clearTimeout(socket.authTimer);
    const player = players.get(socket.userId);
    if (!player) return;
    player.sockets.delete(socket);
    if (player.sockets.size === 0) players.delete(player.id);
  });
});

let lastTick = Date.now();
const movementTimer = setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000));
  lastTick = now;
  for (const player of players.values()) {
    player.position.x = Math.max(-WORLD.WORLD_LIMIT, Math.min(WORLD.WORLD_LIMIT,
      player.position.x + player.input.x * WORLD.MOVE_SPEED * dt));
    player.position.z = Math.max(-WORLD.WORLD_LIMIT, Math.min(WORLD.WORLD_LIMIT,
      player.position.z + player.input.z * WORLD.MOVE_SPEED * dt));
  }
}, 50);

const snapshotTimer = setInterval(() => broadcast('snapshot', snapshot()), 100);
const incomeTimer = setInterval(() => {
  for (const player of players.values()) {
    collectIncome(player).catch(error => console.warn('No se pudieron calcular ingresos:', error.message));
  }
}, 60_000);
const heartbeatTimer = setInterval(() => {
  for (const socket of wss.clients) {
    if (socket.isAlive === false) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30_000);

server.listen(config.port, () => {
  console.log(`Terra Tycoon escuchando en el puerto ${config.port}`);
});

function shutdown() {
  clearInterval(movementTimer);
  clearInterval(snapshotTimer);
  clearInterval(incomeTimer);
  clearInterval(heartbeatTimer);
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
