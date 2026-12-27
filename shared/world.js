export const WORLD = Object.freeze({
  PARCEL_SIZE: 16,
  CHUNK_SIZE: 32,
  WORLD_LIMIT: 1_000_000,
  MAX_PARCEL_COORD: 100_000,
  START_GOLD: 1_500,
  MOVE_SPEED: 8,
  MAX_ACTION_DISTANCE: 48,
  MAX_BUILD_LEVEL: 5,
  INCOME_CAP_SECONDS: 43_200
});

export const BUILDING_TYPES = Object.freeze({
  house: Object.freeze({ label: 'Casa', baseCost: 300, incomePerHour: 20, color: 0xd9884a }),
  farm: Object.freeze({ label: 'Granja', baseCost: 450, incomePerHour: 35, color: 0x7fb069 }),
  tower: Object.freeze({ label: 'Torre', baseCost: 700, incomePerHour: 55, color: 0x8ecae6 })
});

export function hashSeed(value) {
  const text = String(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function hash2D(seed, x, z) {
  const numericSeed = typeof seed === 'number' ? seed : hashSeed(seed);
  let hash = numericSeed ^ Math.imul(x | 0, 0x1f123bb5) ^ Math.imul(z | 0, 0x5f356495);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39);
  hash ^= hash >>> 15;
  return (hash >>> 0) / 4294967295;
}

function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

function smooth(amount) {
  return amount * amount * (3 - 2 * amount);
}

function valueNoise(seed, x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = smooth(x - x0);
  const tz = smooth(z - z0);
  const a = hash2D(seed, x0, z0);
  const b = hash2D(seed, x0 + 1, z0);
  const c = hash2D(seed, x0, z0 + 1);
  const d = hash2D(seed, x0 + 1, z0 + 1);
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
}

export function terrainHeight(seed, x, z) {
  const numericSeed = typeof seed === 'number' ? seed : hashSeed(seed);
  const broad = valueNoise(numericSeed, x * 0.025, z * 0.025) * 2 - 1;
  const detail = valueNoise(numericSeed + 1013, x * 0.08, z * 0.08) * 2 - 1;
  return broad * 3 + detail * 0.8;
}

export function parcelKey(x, z) {
  return `${x},${z}`;
}

export function parcelFromPosition(x, z) {
  return {
    x: Math.floor(x / WORLD.PARCEL_SIZE),
    z: Math.floor(z / WORLD.PARCEL_SIZE)
  };
}

export function parcelCenter(x, z) {
  return {
    x: (x + 0.5) * WORLD.PARCEL_SIZE,
    z: (z + 0.5) * WORLD.PARCEL_SIZE
  };
}

export function isValidParcelCoord(value) {
  return Number.isInteger(value) && Math.abs(value) <= WORLD.MAX_PARCEL_COORD;
}

export function parcelPrice(seed, x, z) {
  const distanceCost = Math.min(500, Math.floor((Math.abs(x) + Math.abs(z)) * 1.5));
  return 100 + Math.floor(hash2D(seed, x, z) * 100) + distanceCost;
}

export function buildingCost(kind, currentLevel = 0) {
  const definition = BUILDING_TYPES[kind];
  if (!definition) throw new Error('Tipo de edificio no válido');
  const level = Math.max(0, Math.min(WORLD.MAX_BUILD_LEVEL - 1, Number(currentLevel) || 0));
  return Math.round(definition.baseCost * (level + 1));
}

export function incomePerHour(buildings) {
  return buildings.reduce((total, building) => {
    const definition = BUILDING_TYPES[building.kind];
    if (!definition) return total;
    const level = Math.max(1, Math.min(WORLD.MAX_BUILD_LEVEL, Number(building.level) || 1));
    return total + definition.incomePerHour * level;
  }, 0);
}

export function normalizeInput(value) {
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.z)) {
    return { x: 0, z: 0 };
  }
  const length = Math.hypot(value.x, value.z);
  if (length < 0.01) return { x: 0, z: 0 };
  const scale = Math.min(1, length) / length;
  return { x: value.x * scale, z: value.z * scale };
}

export function spawnForUser(userId) {
  const hash = hashSeed(userId);
  const angle = (hash % 360) * (Math.PI / 180);
  const radius = 4 + (hash % 8);
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
}
