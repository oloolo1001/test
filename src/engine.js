import * as THREE from 'three';
import {
  BUILDING_TYPES,
  WORLD,
  hash2D,
  hashSeed,
  parcelCenter,
  parcelFromPosition,
  parcelKey,
  terrainHeight
} from '../shared/world.js';

const PLAYER_COLORS = [0xe76f51, 0x2a9d8f, 0xe9c46a, 0x8ecae6, 0xb388eb, 0xf4a261];

function disposeObject(object) {
  object.traverse(child => {
    child.geometry?.dispose();
    if (child.material) {
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        material.map?.dispose();
        material.dispose();
      }
    }
  });
  object.parent?.remove(object);
}

export class WorldEngine {
  constructor(container, { seed, onInput, onSelectParcel }) {
    this.container = container;
    this.seed = seed;
    this.onInput = onInput;
    this.onSelectParcel = onSelectParcel;
    this.keys = new Set();
    this.chunks = new Map();
    this.parcelModels = new Map();
    this.playerModels = new Map();
    this.localId = null;
    this.localModel = null;
    this.localPosition = new THREE.Vector3();
    this.localHeading = 0;
    this.yaw = 0.6;
    this.pitch = 0.65;
    this.distance = 18;
    this.pointerDown = null;
    this.lastPointer = null;
    this.lastInputSent = 0;
    this.disposed = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9bc7e8);
    this.scene.fog = new THREE.Fog(0x9bc7e8, 65, 145);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500);
    this.camera.position.set(20, 20, 20);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    const hemisphere = new THREE.HemisphereLight(0xe8f4ff, 0x3c5136, 2.2);
    this.scene.add(hemisphere);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.5);
    sun.position.set(30, 50, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -60;
    sun.shadow.camera.right = 60;
    sun.shadow.camera.top = 60;
    sun.shadow.camera.bottom = -60;
    this.scene.add(sun);

    this.terrainGroup = new THREE.Group();
    this.parcelsGroup = new THREE.Group();
    this.playersGroup = new THREE.Group();
    this.scene.add(this.terrainGroup, this.parcelsGroup, this.playersGroup);
    this.raycaster = new THREE.Raycaster();

    this.bindEvents();
    this.resize();
    this.clock = new THREE.Clock();
    this.animate = this.animate.bind(this);
    this.frame = requestAnimationFrame(this.animate);
  }

  bindEvents() {
    this.onKeyDown = event => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      this.keys.add(event.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
        event.preventDefault();
      }
    };
    this.onKeyUp = event => this.keys.delete(event.code);
    this.onResize = () => this.resize();
    this.onPointerDown = event => {
      this.pointerDown = { x: event.clientX, y: event.clientY, dragged: false };
      this.lastPointer = { x: event.clientX, y: event.clientY };
      this.renderer.domElement.setPointerCapture(event.pointerId);
    };
    this.onPointerMove = event => {
      if (!this.pointerDown || !this.lastPointer) return;
      const dx = event.clientX - this.lastPointer.x;
      const dy = event.clientY - this.lastPointer.y;
      const totalDistance = Math.hypot(
        event.clientX - this.pointerDown.x,
        event.clientY - this.pointerDown.y
      );
      if (totalDistance > 4) this.pointerDown.dragged = true;
      if (this.pointerDown.dragged) {
        this.yaw -= dx * 0.005;
        this.pitch = Math.max(0.25, Math.min(1.15, this.pitch + dy * 0.003));
      }
      this.lastPointer = { x: event.clientX, y: event.clientY };
    };
    this.onPointerUp = event => {
      if (this.pointerDown && !this.pointerDown.dragged) this.selectParcel(event);
      this.pointerDown = null;
      this.lastPointer = null;
      if (this.renderer.domElement.hasPointerCapture(event.pointerId)) {
        this.renderer.domElement.releasePointerCapture(event.pointerId);
      }
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
  }

  resize() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  setLocalPlayer(id, spawn) {
    this.localId = id;
    if (!this.localModel) {
      this.localModel = this.createPlayerModel('Tú');
      this.playerModels.set(id, this.localModel);
      this.playersGroup.add(this.localModel);
    }
    this.localPosition.set(
      spawn.x,
      terrainHeight(this.seed, spawn.x, spawn.z),
      spawn.z
    );
    this.localModel.position.copy(this.localPosition);
    this.updateChunks();
  }

  updateSnapshot(snapshot) {
    const seen = new Set();
    for (const player of snapshot.players || []) {
      seen.add(player.id);
      const y = terrainHeight(this.seed, player.x, player.z);
      if (player.id === this.localId) {
        const target = new THREE.Vector3(player.x, y, player.z);
        if (this.localPosition.distanceTo(target) > 4) this.localPosition.copy(target);
        else this.localPosition.lerp(target, 0.08);
        this.localHeading = player.heading;
        continue;
      }

      let model = this.playerModels.get(player.id);
      if (!model) {
        model = this.createPlayerModel(player.username);
        this.playerModels.set(player.id, model);
        this.playersGroup.add(model);
        model.position.set(player.x, y, player.z);
      }
      model.userData.target = new THREE.Vector3(player.x, y, player.z);
      model.userData.targetHeading = player.heading;
    }

    for (const [id, model] of this.playerModels) {
      if (id !== this.localId && !seen.has(id)) {
        disposeObject(model);
        this.playerModels.delete(id);
      }
    }
  }

  setParcels(parcels) {
    for (const model of this.parcelModels.values()) disposeObject(model);
    this.parcelModels.clear();
    for (const parcel of parcels) this.upsertParcel(parcel);
  }

  upsertParcel(parcel) {
    const key = parcelKey(parcel.x, parcel.z);
    const previous = this.parcelModels.get(key);
    if (previous) disposeObject(previous);

    const group = new THREE.Group();
    const center = parcelCenter(parcel.x, parcel.z);
    const half = WORLD.PARCEL_SIZE / 2 - 0.15;
    const corners = [
      [center.x - half, center.z - half],
      [center.x + half, center.z - half],
      [center.x + half, center.z + half],
      [center.x - half, center.z + half]
    ].map(([x, z]) => new THREE.Vector3(x, terrainHeight(this.seed, x, z) + 0.2, z));
    const boundary = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(corners),
      new THREE.LineBasicMaterial({ color: parcel.ownerId === this.localId ? 0x80ed99 : 0xffb86b })
    );
    group.add(boundary);

    if (parcel.building) {
      const building = this.createBuilding(parcel.building.kind, parcel.building.level);
      building.position.set(
        center.x,
        terrainHeight(this.seed, center.x, center.z),
        center.z
      );
      group.add(building);
    }

    this.parcelModels.set(key, group);
    this.parcelsGroup.add(group);
  }

  createPlayerModel(username) {
    const group = new THREE.Group();
    const color = PLAYER_COLORS[hashSeed(username) % PLAYER_COLORS.length];
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 1 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.4, 0.8), material);
    body.position.y = 1.5;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), skin);
    head.position.y = 2.65;
    const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.8, 0.45), dark);
    leftLeg.position.set(-0.35, 0.5, 0);
    const rightLeg = leftLeg.clone();
    rightLeg.position.x = 0.35;
    const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.1, 0.35), material);
    leftArm.position.set(-0.82, 1.55, 0);
    const rightArm = leftArm.clone();
    rightArm.position.x = 0.82;

    for (const part of [body, head, leftLeg, rightLeg, leftArm, rightArm]) {
      part.castShadow = true;
      group.add(part);
    }
    group.userData.body = body;
    const label = this.makeLabel(username);
    label.position.y = 3.6;
    group.add(label);
    return group;
  }

  makeLabel(text) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    context.fillStyle = 'rgba(16, 28, 44, 0.78)';
    context.fillRect(0, 0, 256, 64);
    context.fillStyle = '#ffffff';
    context.font = 'bold 28px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(text).slice(0, 18), 128, 34);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false
    }));
    sprite.scale.set(4, 1, 1);
    return sprite;
  }

  createBuilding(kind, level) {
    const definition = BUILDING_TYPES[kind] || BUILDING_TYPES.house;
    const safeLevel = Math.max(1, Math.min(WORLD.MAX_BUILD_LEVEL, Number(level) || 1));
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color: definition.color,
      roughness: 0.9,
      flatShading: true
    });
    const roofMaterial = new THREE.MeshStandardMaterial({ color: 0x6d4c41, flatShading: true });

    if (kind === 'tower') {
      const height = 2.5 + safeLevel;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, height, 6), material);
      base.position.y = height / 2;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.2, 6), roofMaterial);
      roof.position.y = height + 0.6;
      group.add(base, roof);
    } else if (kind === 'farm') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(4, 0.6, 4), material);
      base.position.y = 0.3;
      group.add(base);
      for (let row = -1; row <= 1; row += 1) {
        const crop = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.35 + safeLevel * 0.08, 0.45), material);
        crop.position.set(0, 0.75, row * 1.1);
        group.add(crop);
      }
    } else {
      const height = 1.8 + safeLevel * 0.25;
      const base = new THREE.Mesh(new THREE.BoxGeometry(3, height, 3), material);
      base.position.y = height / 2;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.4, 4), roofMaterial);
      roof.position.y = height + 0.7;
      roof.rotation.y = Math.PI / 4;
      group.add(base, roof);
    }

    group.traverse(child => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return group;
  }

  createTree(x, z) {
    const group = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.22, 1.2, 5),
      new THREE.MeshStandardMaterial({ color: 0x795548, flatShading: true })
    );
    trunk.position.y = 0.6;
    const leaves = new THREE.Mesh(
      new THREE.ConeGeometry(0.9, 2, 6),
      new THREE.MeshStandardMaterial({ color: 0x2d6a4f, flatShading: true })
    );
    leaves.position.y = 1.8;
    trunk.castShadow = true;
    leaves.castShadow = true;
    group.add(trunk, leaves);
    group.position.set(x, terrainHeight(this.seed, x, z), z);
    return group;
  }

  createChunk(chunkX, chunkZ) {
    const group = new THREE.Group();
    const resolution = 8;
    const size = WORLD.CHUNK_SIZE;
    const startX = chunkX * size;
    const startZ = chunkZ * size;
    const positions = [];
    const colors = [];
    const indices = [];
    const baseColor = new THREE.Color(0x6f9f5f);

    for (let zIndex = 0; zIndex <= resolution; zIndex += 1) {
      for (let xIndex = 0; xIndex <= resolution; xIndex += 1) {
        const x = startX + (xIndex / resolution) * size;
        const z = startZ + (zIndex / resolution) * size;
        const y = terrainHeight(this.seed, x, z);
        positions.push(x, y, z);
        const color = baseColor.clone();
        color.offsetHSL(0, 0, (hash2D(this.seed, xIndex + chunkX * 9, zIndex + chunkZ * 9) - 0.5) * 0.1 + y * 0.008);
        colors.push(color.r, color.g, color.b);
      }
    }

    for (let zIndex = 0; zIndex < resolution; zIndex += 1) {
      for (let xIndex = 0; xIndex < resolution; xIndex += 1) {
        const a = zIndex * (resolution + 1) + xIndex;
        const b = a + 1;
        const c = a + resolution + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const terrain = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 1
    }));
    terrain.receiveShadow = true;
    group.add(terrain);
    group.userData.terrain = terrain;

    for (let index = 0; index < 2; index += 1) {
      if (hash2D(this.seed, chunkX * 31 + index, chunkZ * 17) < 0.42) continue;
      const x = startX + hash2D(this.seed, chunkX * 13 + index, chunkZ * 29) * size;
      const z = startZ + hash2D(this.seed, chunkX * 7, chunkZ * 37 + index) * size;
      group.add(this.createTree(x, z));
    }

    this.chunks.set(`${chunkX},${chunkZ}`, group);
    this.terrainGroup.add(group);
  }

  updateChunks() {
    const centerX = Math.floor(this.localPosition.x / WORLD.CHUNK_SIZE);
    const centerZ = Math.floor(this.localPosition.z / WORLD.CHUNK_SIZE);
    const radius = 2;
    for (let z = centerZ - radius; z <= centerZ + radius; z += 1) {
      for (let x = centerX - radius; x <= centerX + radius; x += 1) {
        const key = `${x},${z}`;
        if (!this.chunks.has(key)) this.createChunk(x, z);
      }
    }
    for (const [key, chunk] of this.chunks) {
      const [x, z] = key.split(',').map(Number);
      if (Math.abs(x - centerX) > 3 || Math.abs(z - centerZ) > 3) {
        disposeObject(chunk);
        this.chunks.delete(key);
      }
    }
  }

  selectParcel(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const meshes = [...this.chunks.values()].map(chunk => chunk.userData.terrain).filter(Boolean);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return;
    const parcel = parcelFromPosition(hit.point.x, hit.point.z);
    this.onSelectParcel?.(parcel);
  }

  updateLocal(dt, now) {
    if (!this.localModel) return;
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(-forward.z, 0, forward.x);
    const move = new THREE.Vector3();
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) move.add(forward);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) move.sub(forward);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) move.add(right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) move.sub(right);
    if (move.lengthSq() > 0) {
      move.normalize();
      this.localPosition.addScaledVector(move, WORLD.MOVE_SPEED * dt);
      this.localPosition.x = Math.max(-WORLD.WORLD_LIMIT, Math.min(WORLD.WORLD_LIMIT, this.localPosition.x));
      this.localPosition.z = Math.max(-WORLD.WORLD_LIMIT, Math.min(WORLD.WORLD_LIMIT, this.localPosition.z));
      this.localHeading = Math.atan2(move.x, move.z);
    }
    this.localPosition.y = terrainHeight(this.seed, this.localPosition.x, this.localPosition.z);

    if (now - this.lastInputSent >= 50) {
      this.onInput?.({ x: move.x, z: move.z });
      this.lastInputSent = now;
    }

    this.localModel.position.copy(this.localPosition);
    this.localModel.rotation.y = this.localHeading;
    this.localModel.userData.body.position.y = 1.5 + (move.lengthSq() > 0 ? Math.sin(now * 0.012) * 0.06 : 0);
    this.updateChunks();
  }

  updateRemote(dt) {
    const amount = 1 - Math.pow(0.0001, dt);
    for (const [id, model] of this.playerModels) {
      if (id === this.localId || !model.userData.target) continue;
      model.position.lerp(model.userData.target, amount);
      model.rotation.y = model.userData.targetHeading || 0;
    }
  }

  updateCamera(dt) {
    if (!this.localModel) return;
    const horizontal = Math.cos(this.pitch) * this.distance;
    const desired = new THREE.Vector3(
      this.localPosition.x + Math.sin(this.yaw) * horizontal,
      this.localPosition.y + Math.sin(this.pitch) * this.distance + 3,
      this.localPosition.z + Math.cos(this.yaw) * horizontal
    );
    this.camera.position.lerp(desired, 1 - Math.pow(0.001, dt));
    this.camera.lookAt(this.localPosition.x, this.localPosition.y + 2, this.localPosition.z);
  }

  animate() {
    if (this.disposed) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const now = performance.now();
    this.updateLocal(dt, now);
    this.updateRemote(dt);
    this.updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
    this.frame = requestAnimationFrame(this.animate);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
