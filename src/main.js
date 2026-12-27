import './style.css';
import { api, connectGame, sendGame } from './network.js';
import { WorldEngine } from './engine.js';
import {
  BUILDING_TYPES,
  WORLD,
  buildingCost,
  parcelKey,
  parcelPrice
} from '../shared/world.js';

const byId = id => document.getElementById(id);
const auth = byId('auth');
const authForm = byId('auth-form');
const authMessage = byId('auth-message');
const hud = byId('hud');
const usernameInput = byId('username');
const passwordInput = byId('password');
const loginButton = authForm.querySelector('button[type="submit"]');
const registerButton = byId('register');
const buildButtons = [...document.querySelectorAll('[data-build]')];

let accessToken = null;
let socket = null;
let engine = null;
let worldConfig = null;
let profile = null;
let localPlayerId = null;
let selectedParcel = null;
let parcels = new Map();
let reconnectTimer = null;
let toastTimer = null;
let intentionallyClosed = false;

function setConnection(text) {
  byId('connection').textContent = text;
}

function toast(message) {
  const element = byId('toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 3500);
}

function updateGold(value) {
  const gold = Number(value) || 0;
  byId('gold').textContent = gold.toLocaleString('es-ES');
}

function updateParcelPanel() {
  const buyButton = byId('buy');
  if (!selectedParcel || !worldConfig) {
    byId('parcel-title').textContent = 'Selecciona una parcela';
    byId('parcel-detail').textContent = 'Haz clic en el terreno para ver su precio.';
    buyButton.disabled = true;
    buyButton.textContent = 'Comprar parcela';
    for (const button of buildButtons) button.disabled = true;
    return;
  }

  const { x, z } = selectedParcel;
  const parcel = parcels.get(parcelKey(x, z));
  if (!parcel) {
    const price = parcelPrice(worldConfig.worldSeed, x, z);
    byId('parcel-title').textContent = `Parcela libre (${x}, ${z})`;
    byId('parcel-detail').textContent = `Precio: ${price.toLocaleString('es-ES')} oro`;
    buyButton.textContent = `Comprar por ${price.toLocaleString('es-ES')} oro`;
    buyButton.disabled = false;
    for (const button of buildButtons) button.disabled = true;
    return;
  }

  const building = parcel.building;
  const ownsParcel = parcel.ownerId === localPlayerId;
  const currentLevel = Number(building?.level) || 0;
  byId('parcel-title').textContent = `Parcela de ${parcel.username}`;
  byId('parcel-detail').textContent = building
    ? `${BUILDING_TYPES[building.kind]?.label || building.kind} · nivel ${currentLevel}`
    : 'Terreno sin edificio';
  buyButton.textContent = 'Parcela comprada';
  buyButton.disabled = true;

  for (const button of buildButtons) {
    const kind = button.dataset.build;
    const definition = BUILDING_TYPES[kind];
    const cost = buildingCost(kind, currentLevel);
    button.textContent = `${definition.label} · ${cost}`;
    button.disabled = !ownsParcel || currentLevel >= WORLD.MAX_BUILD_LEVEL;
  }
}

function handleMessage(message) {
  if (message.type === 'welcome') {
    localPlayerId = message.playerId;
    profile = message.profile;
    worldConfig = { ...worldConfig, ...message.world };
    parcels = new Map(message.parcels.map(parcel => [parcelKey(parcel.x, parcel.z), parcel]));
    const ownSnapshot = message.snapshot.players.find(player => player.id === localPlayerId) || { x: 0, z: 0 };
    engine.setLocalPlayer(localPlayerId, ownSnapshot);
    engine.setParcels(message.parcels);
    engine.updateSnapshot(message.snapshot);
    byId('players').textContent = message.snapshot.players.length;
    updateGold(profile.gold);
    updateParcelPanel();
    auth.hidden = true;
    hud.hidden = false;
    setConnection('En línea');
    return;
  }

  if (message.type === 'snapshot') {
    engine?.updateSnapshot(message);
    byId('players').textContent = message.players.length;
    return;
  }

  if (message.type === 'privateState') {
    profile = { ...profile, gold: message.gold };
    updateGold(message.gold);
    byId('gold').title = `Ingresos: ${message.incomePerHour}/hora`;
    return;
  }

  if (message.type === 'parcelUpdated') {
    const parcel = message.parcel;
    parcels.set(parcelKey(parcel.x, parcel.z), parcel);
    engine?.upsertParcel(parcel);
    updateParcelPanel();
    return;
  }

  if (message.type === 'actionError') {
    toast(message.message);
  }
}

function scheduleReconnect() {
  if (intentionallyClosed || reconnectTimer) return;
  setConnection('Reconectando');
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    try {
      const session = await api.refresh();
      accessToken = session.accessToken;
      connect();
    } catch {
      intentionallyClosed = true;
      showAuth('La sesión ha caducado. Vuelve a entrar.');
    }
  }, 2000);
}

function connect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  intentionallyClosed = false;
  setConnection('Conectando');
  const nextSocket = connectGame(accessToken, {
    onMessage: message => {
      if (socket === nextSocket) handleMessage(message);
    },
    onClose: () => {
      if (socket === nextSocket) scheduleReconnect();
    },
    onError: () => {
      if (socket === nextSocket) setConnection('Error de conexión');
    }
  });
  socket = nextSocket;
}

async function startSession(token) {
  accessToken = token;
  const [config, state] = await Promise.all([api.config(), api.state(token)]);
  worldConfig = config;
  profile = state.profile;
  intentionallyClosed = true;
  if (socket) {
    socket.close();
    socket = null;
  }
  if (engine) engine.dispose();
  engine = new WorldEngine(byId('game'), {
    seed: config.worldSeed,
    onInput: dir => sendGame(socket, 'input', { dir }),
    onSelectParcel: parcel => {
      selectedParcel = parcel;
      updateParcelPanel();
    }
  });
  connect();
}

function showAuth(message = '') {
  auth.hidden = false;
  hud.hidden = true;
  authMessage.textContent = message;
  setConnection('Desconectado');
}

async function withAuthAction(action) {
  authMessage.textContent = '';
  loginButton.disabled = true;
  registerButton.disabled = true;
  try {
    await action();
  } catch (error) {
    authMessage.textContent = error.message;
  } finally {
    loginButton.disabled = false;
    registerButton.disabled = false;
  }
}

authForm.addEventListener('submit', event => {
  event.preventDefault();
  const username = usernameInput.value;
  const password = passwordInput.value;
  withAuthAction(async () => {
    const session = await api.login(username, password);
    await startSession(session.accessToken);
  });
});

registerButton.addEventListener('click', () => {
  const username = usernameInput.value;
  const password = passwordInput.value;
  withAuthAction(async () => {
    await api.register(username, password);
    const session = await api.login(username, password);
    await startSession(session.accessToken);
  });
});

byId('buy').addEventListener('click', () => {
  if (selectedParcel) sendGame(socket, 'buyParcel', selectedParcel);
});

for (const button of buildButtons) {
  button.addEventListener('click', () => {
    if (selectedParcel) {
      sendGame(socket, 'build', { ...selectedParcel, kind: button.dataset.build });
    }
  });
}

byId('collect').addEventListener('click', () => sendGame(socket, 'collectIncome'));
byId('logout').addEventListener('click', () => {
  intentionallyClosed = true;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (socket) socket.close();
  api.logout(accessToken).catch(() => {});
  accessToken = null;
  socket = null;
  if (engine) engine.dispose();
  engine = null;
  parcels = new Map();
  selectedParcel = null;
  showAuth();
});

window.addEventListener('beforeunload', () => {
  intentionallyClosed = true;
  if (socket) socket.close();
  if (engine) engine.dispose();
});

(async function bootstrap() {
  try {
    const session = await api.refresh();
    await startSession(session.accessToken);
  } catch {
    showAuth();
  }
})();
