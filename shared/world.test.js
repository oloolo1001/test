import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILDING_TYPES,
  buildingCost,
  incomePerHour,
  normalizeInput,
  parcelCenter,
  parcelFromPosition,
  parcelPrice,
  spawnForUser,
  terrainHeight
} from './world.js';

test('el terreno es determinista para la misma semilla', () => {
  assert.equal(terrainHeight('terra', 10, -4), terrainHeight('terra', 10, -4));
  assert.notEqual(terrainHeight('terra', 10, -4), terrainHeight('otra', 10, -4));
});

test('las coordenadas de parcela son estables', () => {
  assert.deepEqual(parcelFromPosition(0, 0), { x: 0, z: 0 });
  assert.deepEqual(parcelFromPosition(-1, 17), { x: -1, z: 1 });
  assert.deepEqual(parcelCenter(0, 0), { x: 8, z: 8 });
});

test('la entrada inválida se detiene y la diagonal no supera velocidad máxima', () => {
  assert.deepEqual(normalizeInput({ x: Number.NaN, z: 2 }), { x: 0, z: 0 });
  const input = normalizeInput({ x: 4, z: 3 });
  assert.equal(Math.hypot(input.x, input.z), 1);
});

test('los precios y las mejoras son positivos y crecientes', () => {
  assert.ok(parcelPrice('terra', 2, 3) > 0);
  assert.ok(buildingCost('house', 1) > buildingCost('house', 0));
  assert.throws(() => buildingCost('unknown', 0));
});

test('los ingresos suman tipo y nivel', () => {
  const income = incomePerHour([
    { kind: 'house', level: 2 },
    { kind: 'farm', level: 1 },
    { kind: 'invalid', level: 99 }
  ]);
  assert.equal(income, BUILDING_TYPES.house.incomePerHour * 2 + BUILDING_TYPES.farm.incomePerHour);
});

test('cada jugador recibe una aparición determinista', () => {
  assert.deepEqual(spawnForUser('user-1'), spawnForUser('user-1'));
});
