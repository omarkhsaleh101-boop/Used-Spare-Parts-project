/**
 * Interactive 3D Procedural Cutaway Sedan Explorer (Three.js)
 *
 * Renders a technical-manual cutaway sedan grounded on a drafting-grid turntable
 * matching the warm parchment (#F7F3E9) & steel-blue (#2B6CB0) aesthetic of /explorer.
 * Users can drag/touch to rotate 360° horizontally around the vehicle, inspect all 10
 * marketplace part categories from every angle, adjust cutaway shell opacity, and
 * click any 3D sub-assembly to drill into its Level 2 exploded diagram & live stock.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const BG_COLOR_HEX = 0xf7f3e9;
const HIGHLIGHT_BLUE = new THREE.Color(0x2b6cb0);
const HIGHLIGHT_EMISSIVE = new THREE.Color(0x1d4f8a);
const WHEEL_RADIUS = 0.34;
const WHEEL_WIDTH = 0.22;
const FRONT_AXLE_Z = 1.38;
const REAR_AXLE_Z = -1.36;
const HALF_TRACK_X = 0.84;

const CAMERA_PRESETS = Object.freeze({
  iso: { azimuth: 0.72, polar: 1.12, distance: 6.4 },
  front: { azimuth: 0.0, polar: 1.24, distance: 6.1 },
  left: { azimuth: Math.PI / 2, polar: 1.28, distance: 6.4 },
  rear: { azimuth: Math.PI, polar: 1.22, distance: 6.1 },
  right: { azimuth: -Math.PI / 2, polar: 1.28, distance: 6.4 },
  top: { azimuth: 0.45, polar: 0.42, distance: 6.8 }
});

/**
 * Returns true if the browser can create a WebGL rendering context.
 */
export function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function detectSoftwareWebGL(gl) {
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (!dbg) return false;
    const rendererStr = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function createDraftingFloorTexture(maxAnisotropy) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Warm technical parchment base
  ctx.fillStyle = '#F7F3E9';
  ctx.fillRect(0, 0, size, size);

  // Subtle fine millimeter grid
  const fineStep = size / 32;
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.055)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= size; i += fineStep) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
  }
  ctx.stroke();

  // Major drafting grid
  const majorStep = size / 8;
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.11)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let i = 0; i <= size; i += majorStep) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
  }
  ctx.stroke();

  // Turntable compass ring centered around the vehicle
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.34;
  const innerR = size * 0.315;

  ctx.strokeStyle = 'rgba(43, 108, 176, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(30, 41, 59, 0.16)';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 360° radial degree ticks on turntable ring
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 90 === 0;
    const isMid = deg % 45 === 0;
    const r0 = outerR;
    const r1 = outerR + (isMajor ? 16 : isMid ? 11 : 6);
    ctx.strokeStyle = isMajor ? 'rgba(43, 108, 176, 0.55)' : 'rgba(30, 41, 59, 0.24)';
    ctx.lineWidth = isMajor ? 2.2 : 1.1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * r0, cy + Math.sin(rad) * r0);
    ctx.lineTo(cx + Math.cos(rad) * r1, cy + Math.sin(rad) * r1);
    ctx.stroke();
  }

  // Front direction indicator chevron (+Z maps downward in canvas UV)
  ctx.fillStyle = 'rgba(43, 108, 176, 0.55)';
  ctx.beginPath();
  ctx.moveTo(cx, cy + outerR + 30);
  ctx.lineTo(cx - 10, cy + outerR + 18);
  ctx.lineTo(cx + 10, cy + outerR + 18);
  ctx.closePath();
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0, 'rgba(20, 29, 44, 0.34)');
  grad.addColorStop(0.55, 'rgba(20, 29, 44, 0.16)');
  grad.addColorStop(1, 'rgba(20, 29, 44, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function createHelicalSpringGeometry(radius, height, turns, tubeRadius, tubularSegments = 64) {
  const points = [];
  const count = turns * 12;
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const angle = t * turns * Math.PI * 2;
    points.push(new THREE.Vector3(
      Math.cos(angle) * radius,
      t * height,
      Math.sin(angle) * radius
    ));
  }
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, tubularSegments, tubeRadius, 7, false);
}

/**
 * Builds a sleek 2D side silhouette shape for the cutaway sedan shell.
 * X in shape space maps to Z along the car length (+Z front, -Z rear).
 * Y in shape space maps to Y height above ground.
 */
function createSedanSideProfileShape() {
  const s = new THREE.Shape();
  // Start at front lower bumper lip
  s.moveTo(2.26, 0.25);
  // Front nose & bumper rise
  s.quadraticCurveTo(2.33, 0.42, 2.26, 0.68);
  // Sculpted hood sweeping back to A-pillar base
  s.bezierCurveTo(1.96, 0.78, 1.38, 0.86, 0.92, 0.92);
  // Steep windshield / A-pillar
  s.lineTo(0.28, 1.36);
  // Fastback roof arch
  s.bezierCurveTo(-0.18, 1.44, -0.78, 1.41, -1.28, 1.24);
  // Rear glass / C-pillar to trunk deck
  s.lineTo(-1.78, 0.96);
  // Short rear decklid
  s.lineTo(-2.18, 0.90);
  // Rear fascia drop
  s.quadraticCurveTo(-2.29, 0.66, -2.22, 0.30);
  // Rear bumper lower valence to rear wheel arch
  s.lineTo(-1.76, 0.24);
  // Rear wheel arch cutout
  s.absarc(REAR_AXLE_Z, WHEEL_RADIUS, 0.41, Math.PI, 0, true);
  // Rocker sill between wheels
  s.lineTo(0.97, 0.22);
  // Front wheel arch cutout
  s.absarc(FRONT_AXLE_Z, WHEEL_RADIUS, 0.41, Math.PI, 0, true);
  // Front chin return
  s.lineTo(2.26, 0.25);
  return s;
}

function createWindowCutoutShape() {
  const w = new THREE.Shape();
  w.moveTo(0.76, 0.95);
  w.lineTo(0.26, 1.30);
  w.bezierCurveTo(-0.18, 1.36, -0.72, 1.33, -1.16, 1.19);
  w.lineTo(-1.58, 0.95);
  w.closePath();
  return w;
}

/**
 * Constructs the complete composite 3D cutaway sedan with all 10 interactive
 * marketplace categories clearly organized and tagged for raycasting & highlighting.
 */
function buildCutawaySedanModel({ isSoftwareGl = false } = {}) {
  const root = new THREE.Group();
  root.name = 'cutaway_sedan_root';

  const interactiveMeshes = [];
  const categoryMaterials = new Map();
  const shellMaterials = [];
  const shellEdgeMaterials = [];

  function registerMaterial(categoryId, material, { isShell = false } = {}) {
    if (!categoryMaterials.has(categoryId)) {
      categoryMaterials.set(categoryId, []);
    }
    const entry = {
      material,
      baseColor: material.color ? material.color.clone() : new THREE.Color(0xffffff),
      baseEmissive: material.emissive ? material.emissive.clone() : new THREE.Color(0x000000),
      baseEmissiveIntensity: typeof material.emissiveIntensity === 'number' ? material.emissiveIntensity : 0,
      baseOpacity: typeof material.opacity === 'number' ? material.opacity : 1,
      isShell
    };
    categoryMaterials.get(categoryId).push(entry);
    if (isShell) {
      shellMaterials.push(entry);
    }
    return material;
  }

  function tagInteractive(mesh, categoryId, subLabelAr, subLabelEn, priority = 2) {
    mesh.userData = {
      categoryId,
      subLabelAr,
      subLabelEn,
      priority
    };
    mesh.castShadow = !isSoftwareGl && priority > 1;
    mesh.receiveShadow = !isSoftwareGl;
    interactiveMeshes.push(mesh);
    return mesh;
  }

  function addPart(parent, geometry, material, {
    categoryId,
    subLabelAr,
    subLabelEn,
    position = [0, 0, 0],
    rotation = [0, 0, 0],
    scale = [1, 1, 1],
    priority = 2,
    interactive = true,
    edges = false
  }) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    if (interactive && categoryId) {
      tagInteractive(mesh, categoryId, subLabelAr, subLabelEn, priority);
    } else {
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = !isSoftwareGl;
    }
    if (edges) {
      const edgeGeo = new THREE.EdgesGeometry(geometry, 26);
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0x263242,
        transparent: true,
        opacity: 0.36
      });
      const lines = new THREE.LineSegments(edgeGeo, edgeMat);
      mesh.add(lines);
    }
    parent.add(mesh);
    return mesh;
  }

  // =========================================================================
  // Shared Non-Interactive Structural Chassis Rails & Tires
  // =========================================================================
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const chassisMat = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.68,
    metalness: 0.35
  });
  const tireRubberMat = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    roughness: 0.88,
    metalness: 0.05
  });
  const alloyRimMat = new THREE.MeshStandardMaterial({
    color: 0xc2cad4,
    roughness: 0.26,
    metalness: 0.78
  });

  // Twin longitudinal frame rails + floorpan skeleton
  for (const side of [-1, 1]) {
    addPart(chassisGroup, new THREE.BoxGeometry(0.08, 0.07, 3.65), chassisMat, {
      position: [side * 0.56, 0.27, 0.02],
      interactive: false
    });
  }
  addPart(chassisGroup, new THREE.BoxGeometry(1.18, 0.03, 1.95), chassisMat, {
    position: [0, 0.25, -0.18],
    interactive: false
  });
  // Front & rear crossmembers
  addPart(chassisGroup, new THREE.BoxGeometry(1.22, 0.07, 0.11), chassisMat, {
    position: [0, 0.29, FRONT_AXLE_Z],
    interactive: false
  });
  addPart(chassisGroup, new THREE.BoxGeometry(1.22, 0.07, 0.11), chassisMat, {
    position: [0, 0.29, REAR_AXLE_Z],
    interactive: false
  });

  // =========================================================================
  // 1. ENGINE, TRANSMISSION & DRIVETRAIN (محرك وفتيس ونقل حركة)
  // =========================================================================
  const engineGroup = new THREE.Group();
  root.add(engineGroup);

  const engineBlockMat = registerMaterial('engine_transmission_drivetrain', new THREE.MeshStandardMaterial({
    color: 0x5c7288,
    roughness: 0.48,
    metalness: 0.62
  }));
  const valveCoverMat = registerMaterial('engine_transmission_drivetrain', new THREE.MeshStandardMaterial({
    color: 0x6f92b8,
    roughness: 0.34,
    metalness: 0.45
  }));
  const intakeDarkMat = registerMaterial('engine_transmission_drivetrain', new THREE.MeshStandardMaterial({
    color: 0x333c48,
    roughness: 0.52,
    metalness: 0.35
  }));
  const drivetrainSteelMat = registerMaterial('engine_transmission_drivetrain', new THREE.MeshStandardMaterial({
    color: 0x7e96b0,
    roughness: 0.36,
    metalness: 0.68
  }));

  // Main engine block
  addPart(engineGroup, new THREE.BoxGeometry(0.50, 0.38, 0.62), engineBlockMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'بلوك المحرك',
    subLabelEn: 'Engine Block',
    position: [0, 0.54, 1.32],
    priority: 3,
    edges: true
  });
  // Oil pan sump underneath
  addPart(engineGroup, new THREE.BoxGeometry(0.42, 0.14, 0.52), intakeDarkMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'كارتيرة زيت المحرك',
    subLabelEn: 'Oil Pan',
    position: [0, 0.32, 1.32],
    priority: 3
  });
  // Sculpted valve cover on top
  addPart(engineGroup, new THREE.BoxGeometry(0.44, 0.13, 0.56), valveCoverMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'وش سلندر وغطاء التاكيهات',
    subLabelEn: 'Cylinder Head & Valve Cover',
    position: [0, 0.78, 1.30],
    priority: 3,
    edges: true
  });
  // Oil filler cap & 4 ignition coil packs on valve cover
  addPart(engineGroup, new THREE.CylinderGeometry(0.045, 0.045, 0.05, 16), intakeDarkMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'غطاء زيت المحرك',
    subLabelEn: 'Engine Cover',
    position: [0.08, 0.86, 1.48],
    priority: 3
  });
  for (let i = 0; i < 4; i += 1) {
    addPart(engineGroup, new THREE.BoxGeometry(0.08, 0.05, 0.08), intakeDarkMat, {
      categoryId: 'engine_transmission_drivetrain',
      subLabelAr: 'محرك وفتيس',
      subLabelEn: 'Engine Assembly',
      position: [-0.04, 0.86, 1.12 + i * 0.12],
      priority: 3
    });
  }
  // 4 curved intake manifold runners on left (+X) side of engine
  for (let i = 0; i < 4; i += 1) {
    const zOff = 1.12 + i * 0.12;
    const runnerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.22, 0.72, zOff),
      new THREE.Vector3(0.36, 0.68, zOff),
      new THREE.Vector3(0.35, 0.54, zOff)
    ]);
    addPart(engineGroup, new THREE.TubeGeometry(runnerCurve, 14, 0.028, 8, false), intakeDarkMat, {
      categoryId: 'engine_transmission_drivetrain',
      subLabelAr: 'مانيفولد سحب',
      subLabelEn: 'Intake Manifold',
      priority: 3
    });
  }
  // Intake plenum rail
  addPart(engineGroup, new THREE.CylinderGeometry(0.055, 0.055, 0.48, 14), intakeDarkMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'مانيفولد سحب',
    subLabelEn: 'Intake Manifold',
    position: [0.35, 0.54, 1.30],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  // Front crankshaft & timing pulleys
  addPart(engineGroup, new THREE.CylinderGeometry(0.085, 0.085, 0.05, 20), intakeDarkMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'طنبورة كرنك ومجموعة السيور',
    subLabelEn: 'Crankshaft Pulley',
    position: [0, 0.46, 1.66],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  addPart(engineGroup, new THREE.CylinderGeometry(0.06, 0.06, 0.04, 18), drivetrainSteelMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'طنبورة محرك',
    subLabelEn: 'Accessory Pulley',
    position: [0.14, 0.60, 1.66],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });

  // Gearbox / Transmission bellhousing + tail
  addPart(engineGroup, new THREE.CylinderGeometry(0.22, 0.14, 0.54, 16), drivetrainSteelMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'فتيس وناقل حركة',
    subLabelEn: 'Transmission & Gearbox',
    position: [0, 0.45, 0.74],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3,
    edges: true
  });
  addPart(engineGroup, new THREE.CylinderGeometry(0.13, 0.09, 0.34, 14), engineBlockMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'فتيس وناقل حركة',
    subLabelEn: 'Transmission Tail Housing',
    position: [0, 0.41, 0.34],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });

  // Driveshaft + U-joints connecting transmission to rear differential
  addPart(engineGroup, new THREE.CylinderGeometry(0.048, 0.048, 1.48, 16), drivetrainSteelMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'عمود كردان',
    subLabelEn: 'Driveshaft',
    position: [0, 0.37, -0.52],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  for (const uz of [0.18, -1.22]) {
    addPart(engineGroup, new THREE.CylinderGeometry(0.072, 0.072, 0.09, 14), intakeDarkMat, {
      categoryId: 'engine_transmission_drivetrain',
      subLabelAr: 'صليبة كردان',
      subLabelEn: 'Driveshaft U-Joint',
      position: [0, 0.37, uz],
      rotation: [Math.PI / 2, 0, 0],
      priority: 3
    });
  }

  // Rear differential pumpkin + rear axle half-shafts
  addPart(engineGroup, new THREE.SphereGeometry(0.16, 18, 14), drivetrainSteelMat, {
    categoryId: 'engine_transmission_drivetrain',
    subLabelAr: 'دفرنسيل وكارونة خلفية',
    subLabelEn: 'Rear Differential',
    position: [0, 0.36, REAR_AXLE_Z],
    scale: [1.1, 0.92, 1.05],
    priority: 3
  });
  for (const side of [-1, 1]) {
    addPart(engineGroup, new THREE.CylinderGeometry(0.032, 0.032, 0.72, 12), engineBlockMat, {
      categoryId: 'engine_transmission_drivetrain',
      subLabelAr: 'كوبلن وعكس خلفي',
      subLabelEn: 'Rear Axle Shaft',
      position: [side * 0.42, 0.35, REAR_AXLE_Z],
      rotation: [0, 0, Math.PI / 2],
      priority: 3
    });
  }

  // =========================================================================
  // 2. COOLING SYSTEM (دورة مياه وتبريد)
  // =========================================================================
  const coolingGroup = new THREE.Group();
  root.add(coolingGroup);

  const radiatorCoreMat = registerMaterial('cooling_system', new THREE.MeshStandardMaterial({
    color: 0xb79e79,
    roughness: 0.44,
    metalness: 0.68
  }));
  const radiatorFrameMat = registerMaterial('cooling_system', new THREE.MeshStandardMaterial({
    color: 0x3b444f,
    roughness: 0.58,
    metalness: 0.25
  }));
  const coolantTankMat = registerMaterial('cooling_system', new THREE.MeshStandardMaterial({
    color: 0xe9eef4,
    roughness: 0.35,
    metalness: 0.05
  }));

  // Main aluminum radiator core behind grille
  addPart(coolingGroup, new THREE.BoxGeometry(0.84, 0.40, 0.06), radiatorCoreMat, {
    categoryId: 'cooling_system',
    subLabelAr: 'ردياتير تبريد',
    subLabelEn: 'Radiator Core',
    position: [0, 0.50, 1.90],
    priority: 3,
    edges: true
  });
  // Radiator top/bottom tanks
  addPart(coolingGroup, new THREE.BoxGeometry(0.88, 0.055, 0.085), radiatorFrameMat, {
    categoryId: 'cooling_system',
    subLabelAr: 'ردياتير تبريد',
    subLabelEn: 'Radiator Header',
    position: [0, 0.71, 1.90],
    priority: 3
  });
  addPart(coolingGroup, new THREE.BoxGeometry(0.88, 0.05, 0.085), radiatorFrameMat, {
    categoryId: 'cooling_system',
    subLabelAr: 'ردياتير تبريد',
    subLabelEn: 'Radiator Lower Tank',
    position: [0, 0.29, 1.90],
    priority: 3
  });
  // Twin cooling fan shrouds behind radiator
  for (const fx of [-0.21, 0.21]) {
    addPart(coolingGroup, new THREE.TorusGeometry(0.15, 0.02, 10, 22), radiatorFrameMat, {
      categoryId: 'cooling_system',
      subLabelAr: 'مروحة ردياتير',
      subLabelEn: 'Cooling Fan',
      position: [fx, 0.50, 1.84],
      priority: 3
    });
    addPart(coolingGroup, new THREE.CylinderGeometry(0.045, 0.045, 0.04, 14), radiatorFrameMat, {
      categoryId: 'cooling_system',
      subLabelAr: 'مروحة ردياتير',
      subLabelEn: 'Cooling Fan Hub',
      position: [fx, 0.50, 1.84],
      rotation: [Math.PI / 2, 0, 0],
      priority: 3
    });
  }
  // Upper & lower curved coolant hoses connecting radiator to engine
  const upperHoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.28, 0.69, 1.88),
    new THREE.Vector3(0.24, 0.74, 1.72),
    new THREE.Vector3(0.14, 0.70, 1.56)
  ]);
  addPart(coolingGroup, new THREE.TubeGeometry(upperHoseCurve, 16, 0.026, 8, false), radiatorFrameMat, {
    categoryId: 'cooling_system',
    subLabelAr: 'خرطوم مياه علوي',
    subLabelEn: 'Upper Radiator Hose',
    priority: 3
  });
  // Coolant expansion reservoir tank
  addPart(coolingGroup, new THREE.SphereGeometry(0.10, 16, 12), coolantTankMat, {
    categoryId: 'cooling_system',
    subLabelAr: 'قربة مياه تبريد',
    subLabelEn: 'Coolant Expansion Tank',
    position: [-0.52, 0.68, 1.50],
    scale: [1.0, 0.85, 1.15],
    priority: 3
  });

  // =========================================================================
  // 3. AIR CONDITIONING (تكييف)
  // =========================================================================
  const acGroup = new THREE.Group();
  root.add(acGroup);

  const acCondenserMat = registerMaterial('air_conditioning', new THREE.MeshStandardMaterial({
    color: 0xc8d4e0,
    roughness: 0.30,
    metalness: 0.78
  }));
  const acCompressorMat = registerMaterial('air_conditioning', new THREE.MeshStandardMaterial({
    color: 0x4c5866,
    roughness: 0.42,
    metalness: 0.64
  }));
  const acLineMat = registerMaterial('air_conditioning', new THREE.MeshStandardMaterial({
    color: 0xd9e1ea,
    roughness: 0.24,
    metalness: 0.85
  }));

  // Front A/C Condenser mounted just ahead of the radiator
  addPart(acGroup, new THREE.BoxGeometry(0.76, 0.30, 0.036), acCondenserMat, {
    categoryId: 'air_conditioning',
    subLabelAr: 'سربنتينة تكييف أمامية',
    subLabelEn: 'A/C Condenser',
    position: [0, 0.44, 1.99],
    priority: 3,
    edges: true
  });
  // Receiver/Drier canister beside condenser
  addPart(acGroup, new THREE.CylinderGeometry(0.038, 0.038, 0.24, 14), acLineMat, {
    categoryId: 'air_conditioning',
    subLabelAr: 'خزان فريون (دراير)',
    subLabelEn: 'A/C Receiver Drier',
    position: [-0.42, 0.48, 1.96],
    priority: 3
  });
  // A/C Compressor mounted lower right side of engine
  addPart(acGroup, new THREE.CylinderGeometry(0.088, 0.088, 0.22, 16), acCompressorMat, {
    categoryId: 'air_conditioning',
    subLabelAr: 'كمبروسر تكييف',
    subLabelEn: 'A/C Compressor',
    position: [-0.36, 0.43, 1.50],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  // Aluminum refrigerant lines routing from condenser -> compressor -> cabin blower
  const acPipeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.42, 0.56, 1.94),
    new THREE.Vector3(-0.46, 0.56, 1.62),
    new THREE.Vector3(-0.44, 0.62, 1.12),
    new THREE.Vector3(-0.36, 0.68, 0.72)
  ]);
  addPart(acGroup, new THREE.TubeGeometry(acPipeCurve, 22, 0.016, 8, false), acLineMat, {
    categoryId: 'air_conditioning',
    subLabelAr: 'مواسير فريون تكييف',
    subLabelEn: 'A/C Refrigerant Lines',
    priority: 3
  });
  // Cabin A/C Evaporator / Blower housing behind right dash
  addPart(acGroup, new THREE.CylinderGeometry(0.11, 0.11, 0.16, 16), acCompressorMat, {
    categoryId: 'air_conditioning',
    subLabelAr: 'بلاور وثلاجة تكييف',
    subLabelEn: 'A/C Blower & Evaporator',
    position: [-0.38, 0.68, 0.68],
    priority: 3
  });

  // =========================================================================
  // 4. ELECTRICAL & CONTROLS (كهرباء وكنترولات)
  // =========================================================================
  const electricalGroup = new THREE.Group();
  root.add(electricalGroup);

  const batteryCaseMat = registerMaterial('electrical_controls', new THREE.MeshStandardMaterial({
    color: 0x353b45,
    roughness: 0.62,
    metalness: 0.15
  }));
  const batteryTopMat = registerMaterial('electrical_controls', new THREE.MeshStandardMaterial({
    color: 0xb69970,
    roughness: 0.52,
    metalness: 0.12
  }));
  const alternatorMat = registerMaterial('electrical_controls', new THREE.MeshStandardMaterial({
    color: 0xc29e5a,
    roughness: 0.34,
    metalness: 0.72
  }));
  const ecuMat = registerMaterial('electrical_controls', new THREE.MeshStandardMaterial({
    color: 0x8f9ba8,
    roughness: 0.35,
    metalness: 0.65
  }));
  const redTerminalMat = registerMaterial('electrical_controls', new THREE.MeshStandardMaterial({
    color: 0xc93b3b,
    roughness: 0.45,
    metalness: 0.1
  }));

  // 12V Battery (driver-side engine bay)
  addPart(electricalGroup, new THREE.BoxGeometry(0.24, 0.21, 0.28), batteryCaseMat, {
    categoryId: 'electrical_controls',
    subLabelAr: 'بطارية 12 فولت',
    subLabelEn: '12V Battery',
    position: [0.50, 0.64, 1.04],
    priority: 3,
    edges: true
  });
  addPart(electricalGroup, new THREE.BoxGeometry(0.25, 0.04, 0.29), batteryTopMat, {
    categoryId: 'electrical_controls',
    subLabelAr: 'بطارية 12 فولت',
    subLabelEn: '12V Battery',
    position: [0.50, 0.76, 1.04],
    priority: 3
  });
  addPart(electricalGroup, new THREE.CylinderGeometry(0.018, 0.018, 0.035, 10), redTerminalMat, {
    categoryId: 'electrical_controls',
    subLabelAr: 'بطارية وكابلات',
    subLabelEn: 'Battery Positive Terminal',
    position: [0.44, 0.795, 1.12],
    priority: 3
  });
  // Alternator (front-left side of engine)
  addPart(electricalGroup, new THREE.CylinderGeometry(0.095, 0.095, 0.16, 16), alternatorMat, {
    categoryId: 'electrical_controls',
    subLabelAr: 'دينامو شحن',
    subLabelEn: 'Alternator',
    position: [0.34, 0.48, 1.60],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  // Starter motor (lower side of bellhousing)
  addPart(electricalGroup, new THREE.CylinderGeometry(0.055, 0.055, 0.20, 12), batteryCaseMat, {
    categoryId: 'electrical_controls',
    subLabelAr: 'مارش (بادئ حركة)',
    subLabelEn: 'Starter Motor',
    position: [-0.26, 0.42, 0.98],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  // ECU Control Unit + Fuse box near firewall
  addPart(electricalGroup, new THREE.BoxGeometry(0.18, 0.06, 0.22), ecuMat, {
    categoryId: 'electrical_controls',
    subLabelAr: 'كمبيوتر محرك (ECU) وعلبة فيوزات',
    subLabelEn: 'ECU & Fuse Module',
    position: [0.54, 0.76, 0.76],
    priority: 3,
    edges: true
  });

  // =========================================================================
  // 5. SUSPENSION & STEERING (عفشة ودركسيون)
  // =========================================================================
  const suspensionGroup = new THREE.Group();
  root.add(suspensionGroup);

  const springOrangeMat = registerMaterial('suspension_steering', new THREE.MeshStandardMaterial({
    color: 0xd96228,
    roughness: 0.38,
    metalness: 0.35
  }));
  const strutMetalMat = registerMaterial('suspension_steering', new THREE.MeshStandardMaterial({
    color: 0x526070,
    roughness: 0.40,
    metalness: 0.65
  }));
  const steeringRackMat = registerMaterial('suspension_steering', new THREE.MeshStandardMaterial({
    color: 0x6f7d8c,
    roughness: 0.45,
    metalness: 0.60
  }));

  const wheelCorners = [
    { side: 1, z: FRONT_AXLE_Z, isFront: true, labelAr: 'عفشة أمامية شمال', labelEn: 'Front-Left Suspension' },
    { side: -1, z: FRONT_AXLE_Z, isFront: true, labelAr: 'عفشة أمامية يمين', labelEn: 'Front-Right Suspension' },
    { side: 1, z: REAR_AXLE_Z, isFront: false, labelAr: 'عفشة خلفية شمال', labelEn: 'Rear-Left Suspension' },
    { side: -1, z: REAR_AXLE_Z, isFront: false, labelAr: 'عفشة خلفية يمين', labelEn: 'Rear-Right Suspension' }
  ];

  const springGeo = createHelicalSpringGeometry(0.068, 0.34, 6, 0.015, isSoftwareGl ? 36 : 56);

  for (const corner of wheelCorners) {
    const sx = corner.side * 0.62;
    // Strut damper shaft
    addPart(suspensionGroup, new THREE.CylinderGeometry(0.026, 0.032, 0.50, 12), strutMetalMat, {
      categoryId: 'suspension_steering',
      subLabelAr: corner.labelAr,
      subLabelEn: corner.labelEn,
      position: [sx, 0.60, corner.z],
      rotation: [0, 0, corner.side * 0.14],
      priority: 3
    });
    // Orange helical coil spring around strut
    addPart(suspensionGroup, springGeo, springOrangeMat, {
      categoryId: 'suspension_steering',
      subLabelAr: 'مساعد وسوستة عفشة',
      subLabelEn: 'Coil Spring & Strut',
      position: [sx + corner.side * 0.02, 0.42, corner.z],
      rotation: [0, 0, corner.side * 0.14],
      priority: 3
    });
    // Top strut mount cap
    addPart(suspensionGroup, new THREE.CylinderGeometry(0.072, 0.072, 0.035, 14), strutMetalMat, {
      categoryId: 'suspension_steering',
      subLabelAr: 'بطاحة مساعد',
      subLabelEn: 'Strut Mount',
      position: [sx - corner.side * 0.04, 0.85, corner.z],
      priority: 3
    });
    // Lower control arm (مقص)
    addPart(suspensionGroup, new THREE.BoxGeometry(0.28, 0.038, 0.14), steeringRackMat, {
      categoryId: 'suspension_steering',
      subLabelAr: 'مقص عفشة سفلي',
      subLabelEn: 'Lower Control Arm',
      position: [corner.side * 0.62, 0.28, corner.z],
      priority: 3
    });
  }

  // Front steering rack & pinion + tie rods
  addPart(suspensionGroup, new THREE.CylinderGeometry(0.034, 0.034, 1.32, 14), steeringRackMat, {
    categoryId: 'suspension_steering',
    subLabelAr: 'علبة دركسيون وتيش',
    subLabelEn: 'Steering Rack & Tie Rods',
    position: [0, 0.34, FRONT_AXLE_Z - 0.20],
    rotation: [0, 0, Math.PI / 2],
    priority: 3
  });
  // Steering column intermediate shaft connecting steering wheel to rack
  const steeringColCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.38, 0.94, 0.44),
    new THREE.Vector3(0.34, 0.68, 0.84),
    new THREE.Vector3(0.24, 0.38, FRONT_AXLE_Z - 0.18)
  ]);
  addPart(suspensionGroup, new THREE.TubeGeometry(steeringColCurve, 14, 0.020, 8, false), strutMetalMat, {
    categoryId: 'suspension_steering',
    subLabelAr: 'قطمة وعمود دركسيون',
    subLabelEn: 'Steering Column',
    priority: 3
  });

  // =========================================================================
  // 6. BRAKES (فرامل) + 4 GROUNDED WHEELS
  // =========================================================================
  const brakesGroup = new THREE.Group();
  root.add(brakesGroup);

  const rotorMetalMat = registerMaterial('brakes', new THREE.MeshStandardMaterial({
    color: 0xd0d8e2,
    roughness: 0.26,
    metalness: 0.85
  }));
  const caliperMat = registerMaterial('brakes', new THREE.MeshStandardMaterial({
    color: 0xd44b24,
    roughness: 0.34,
    metalness: 0.42
  }));
  const boosterMat = registerMaterial('brakes', new THREE.MeshStandardMaterial({
    color: 0x374151,
    roughness: 0.50,
    metalness: 0.40
  }));

  const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 28);
  tireGeo.rotateZ(Math.PI / 2);
  const rimOuterGeo = new THREE.TorusGeometry(0.22, 0.028, 10, 24);
  rimOuterGeo.rotateY(Math.PI / 2);
  const rotorGeo = new THREE.CylinderGeometry(0.185, 0.185, 0.032, 24);
  rotorGeo.rotateZ(Math.PI / 2);

  for (const corner of wheelCorners) {
    const wx = corner.side * HALF_TRACK_X;
    const wheelHolder = new THREE.Group();
    wheelHolder.position.set(wx, WHEEL_RADIUS, corner.z);
    root.add(wheelHolder);

    // Outer rubber tire (hollow visual feel using dark inner sidewall + outer rim)
    const tireMesh = new THREE.Mesh(tireGeo, tireRubberMat);
    tireMesh.castShadow = !isSoftwareGl;
    tireMesh.receiveShadow = !isSoftwareGl;
    // Clicking the outer tire gently resolves to brakes so wheels are never dead clicks
    tagInteractive(tireMesh, 'brakes', 'طنبورة وتيل فرامل', 'Wheel & Brake Assembly', 2);
    wheelHolder.add(tireMesh);

    // Recessed dark wheel barrel + open spoke alloy rim on outer face
    const outerFaceX = corner.side * (WHEEL_WIDTH / 2 + 0.002);
    const rimRing = new THREE.Mesh(rimOuterGeo, alloyRimMat);
    rimRing.position.x = outerFaceX * 0.92;
    wheelHolder.add(rimRing);

    // 5 twin-spokes so brake disc & orange-red caliper shine clearly through
    for (let sIdx = 0; sIdx < 5; sIdx += 1) {
      const ang = (sIdx * Math.PI * 2) / 5;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.03), alloyRimMat);
      spoke.position.set(outerFaceX * 0.94, Math.cos(ang) * 0.11, Math.sin(ang) * 0.11);
      spoke.rotation.x = ang;
      wheelHolder.add(spoke);
    }
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 14), alloyRimMat);
    hubCap.rotation.z = Math.PI / 2;
    hubCap.position.x = outerFaceX * 0.95;
    wheelHolder.add(hubCap);

    // Slotted metallic brake disc rotor (slightly inset from outer rim, clearly visible!)
    addPart(brakesGroup, rotorGeo, rotorMetalMat, {
      categoryId: 'brakes',
      subLabelAr: corner.isFront ? 'طنبورة فرامل أمامية' : 'طنبورة فرامل خلفية',
      subLabelEn: corner.isFront ? 'Front Brake Rotor' : 'Rear Brake Rotor',
      position: [wx - corner.side * 0.02, WHEEL_RADIUS, corner.z],
      priority: 3
    });

    // Bright orange-red Brake Caliper gripping rotor
    addPart(brakesGroup, new THREE.BoxGeometry(0.095, 0.15, 0.088), caliperMat, {
      categoryId: 'brakes',
      subLabelAr: 'كاليبر وتيل فرامل',
      subLabelEn: 'Brake Caliper & Pads',
      position: [wx - corner.side * 0.015, WHEEL_RADIUS + 0.06, corner.z + (corner.isFront ? -0.13 : 0.13)],
      priority: 3
    });
  }

  // Brake Booster & Master Cylinder on driver-side firewall
  addPart(brakesGroup, new THREE.CylinderGeometry(0.11, 0.11, 0.08, 18), boosterMat, {
    categoryId: 'brakes',
    subLabelAr: 'سيرفو وماستر فرامل',
    subLabelEn: 'Brake Booster & Master Cylinder',
    position: [0.34, 0.80, 0.82],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  addPart(brakesGroup, new THREE.CylinderGeometry(0.032, 0.032, 0.15, 12), rotorMetalMat, {
    categoryId: 'brakes',
    subLabelAr: 'ماستر فرامل عمومي',
    subLabelEn: 'Brake Master Cylinder',
    position: [0.34, 0.80, 0.92],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });

  // =========================================================================
  // 7. INTERIOR & CABIN (صالون وداخلية)
  // =========================================================================
  const interiorGroup = new THREE.Group();
  root.add(interiorGroup);

  const seatBlueMat = registerMaterial('interior_cabin', new THREE.MeshStandardMaterial({
    color: 0x5c7490,
    roughness: 0.78,
    metalness: 0.06
  }));
  const dashCharcoalMat = registerMaterial('interior_cabin', new THREE.MeshStandardMaterial({
    color: 0x3b4656,
    roughness: 0.72,
    metalness: 0.10
  }));

  // Sculpted Dashboard across cabin width
  addPart(interiorGroup, new THREE.BoxGeometry(1.40, 0.24, 0.36), dashCharcoalMat, {
    categoryId: 'interior_cabin',
    subLabelAr: 'تابلوه وعدّادات',
    subLabelEn: 'Dashboard & Instrument Panel',
    position: [0, 0.84, 0.54],
    priority: 3,
    edges: true
  });
  // Steering Wheel (driver side +X)
  addPart(interiorGroup, new THREE.TorusGeometry(0.155, 0.022, 10, 24), dashCharcoalMat, {
    categoryId: 'interior_cabin',
    subLabelAr: 'طارة دركسيون وإيرباج',
    subLabelEn: 'Steering Wheel',
    position: [0.38, 0.95, 0.34],
    rotation: [-0.34, 0, 0],
    priority: 3
  });
  addPart(interiorGroup, new THREE.CylinderGeometry(0.055, 0.055, 0.035, 14), seatBlueMat, {
    categoryId: 'interior_cabin',
    subLabelAr: 'طارة دركسيون وإيرباج',
    subLabelEn: 'Steering Wheel Hub',
    position: [0.38, 0.95, 0.35],
    rotation: [Math.PI / 2 - 0.34, 0, 0],
    priority: 3
  });

  // Center console & gear lever
  addPart(interiorGroup, new THREE.BoxGeometry(0.24, 0.22, 1.06), dashCharcoalMat, {
    categoryId: 'interior_cabin',
    subLabelAr: 'كونسول وسطي',
    subLabelEn: 'Center Console',
    position: [0, 0.48, -0.02],
    priority: 3
  });

  // Front Bucket Seats (Left & Right)
  for (const sx of [-0.39, 0.39]) {
    // Cushion
    addPart(interiorGroup, new THREE.BoxGeometry(0.46, 0.13, 0.48), seatBlueMat, {
      categoryId: 'interior_cabin',
      subLabelAr: 'كراسي أمامية',
      subLabelEn: 'Front Bucket Seats',
      position: [sx, 0.48, -0.02],
      priority: 3,
      edges: true
    });
    // Backrest
    addPart(interiorGroup, new THREE.BoxGeometry(0.44, 0.52, 0.13), seatBlueMat, {
      categoryId: 'interior_cabin',
      subLabelAr: 'كراسي أمامية',
      subLabelEn: 'Front Bucket Seats',
      position: [sx, 0.77, -0.24],
      rotation: [-0.22, 0, 0],
      priority: 3,
      edges: true
    });
    // Headrest
    addPart(interiorGroup, new THREE.BoxGeometry(0.22, 0.16, 0.09), dashCharcoalMat, {
      categoryId: 'interior_cabin',
      subLabelAr: 'مسند رأس',
      subLabelEn: 'Seat Headrest',
      position: [sx, 1.11, -0.32],
      priority: 3
    });
  }

  // Rear Bench Seat
  addPart(interiorGroup, new THREE.BoxGeometry(1.30, 0.14, 0.48), seatBlueMat, {
    categoryId: 'interior_cabin',
    subLabelAr: 'كنبة خلفية',
    subLabelEn: 'Rear Bench Seat',
    position: [0, 0.50, -0.78],
    priority: 3,
    edges: true
  });
  addPart(interiorGroup, new THREE.BoxGeometry(1.28, 0.48, 0.14), seatBlueMat, {
    categoryId: 'interior_cabin',
    subLabelAr: 'كنبة خلفية',
    subLabelEn: 'Rear Bench Seat',
    position: [0, 0.79, -1.02],
    rotation: [-0.20, 0, 0],
    priority: 3,
    edges: true
  });
  for (const hx of [-0.40, 0.40]) {
    addPart(interiorGroup, new THREE.BoxGeometry(0.22, 0.14, 0.09), dashCharcoalMat, {
      categoryId: 'interior_cabin',
      subLabelAr: 'كنبة خلفية',
      subLabelEn: 'Rear Headrest',
      position: [hx, 1.09, -1.09],
      priority: 3
    });
  }

  // =========================================================================
  // 8. FUEL & FILTERS (دورة وقود وفلاتر)
  // =========================================================================
  const fuelGroup = new THREE.Group();
  root.add(fuelGroup);

  const fuelTankMat = registerMaterial('fuel_filters', new THREE.MeshStandardMaterial({
    color: 0xc8b286,
    roughness: 0.56,
    metalness: 0.12
  }));
  const fuelPumpMat = registerMaterial('fuel_filters', new THREE.MeshStandardMaterial({
    color: 0x454e5a,
    roughness: 0.48,
    metalness: 0.45
  }));
  const fuelPipeMat = registerMaterial('fuel_filters', new THREE.MeshStandardMaterial({
    color: 0x9aa6b4,
    roughness: 0.34,
    metalness: 0.70
  }));

  // Molded rear fuel tank positioned cleanly under rear trunk/bench floor
  addPart(fuelGroup, new THREE.BoxGeometry(0.92, 0.24, 0.52), fuelTankMat, {
    categoryId: 'fuel_filters',
    subLabelAr: 'تانك بنزين',
    subLabelEn: 'Fuel Tank',
    position: [0, 0.56, -1.48],
    priority: 3,
    edges: true
  });
  // Fuel pump top assembly
  addPart(fuelGroup, new THREE.CylinderGeometry(0.085, 0.095, 0.06, 16), fuelPumpMat, {
    categoryId: 'fuel_filters',
    subLabelAr: 'طلمبة بنزين وعوامة',
    subLabelEn: 'Fuel Pump & Sender',
    position: [0.14, 0.70, -1.46],
    priority: 3
  });
  // Fuel filler neck snaking to left rear fender cap
  const fillerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.42, 0.58, -1.52),
    new THREE.Vector3(0.64, 0.66, -1.62),
    new THREE.Vector3(0.76, 0.80, -1.68)
  ]);
  addPart(fuelGroup, new THREE.TubeGeometry(fillerCurve, 16, 0.026, 8, false), fuelPipeMat, {
    categoryId: 'fuel_filters',
    subLabelAr: 'زور تانك بنزين',
    subLabelEn: 'Fuel Filler Neck',
    priority: 3
  });
  // Inline fuel filter canister + feed line along underbody
  addPart(fuelGroup, new THREE.CylinderGeometry(0.042, 0.042, 0.16, 14), fuelPipeMat, {
    categoryId: 'fuel_filters',
    subLabelAr: 'فلتر بنزين',
    subLabelEn: 'Inline Fuel Filter',
    position: [-0.42, 0.34, -0.78],
    rotation: [Math.PI / 2, 0, 0],
    priority: 3
  });
  const fuelLineCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.52, -1.32),
    new THREE.Vector3(-0.42, 0.34, -0.78),
    new THREE.Vector3(-0.42, 0.33, 0.42),
    new THREE.Vector3(-0.24, 0.52, 1.15)
  ]);
  addPart(fuelGroup, new THREE.TubeGeometry(fuelLineCurve, 20, 0.012, 6, false), fuelPipeMat, {
    categoryId: 'fuel_filters',
    subLabelAr: 'مواسير ودورة وقود',
    subLabelEn: 'Fuel Feed Line',
    priority: 3
  });

  // =========================================================================
  // 9. LIGHTS & MIRRORS (فوانيس ومرايات)
  // =========================================================================
  const lightsGroup = new THREE.Group();
  root.add(lightsGroup);

  const headlightLensMat = registerMaterial('lights_mirrors', new THREE.MeshStandardMaterial({
    color: 0xeaf4ff,
    emissive: 0xdbeafe,
    emissiveIntensity: 0.35,
    roughness: 0.14,
    metalness: 0.35
  }));
  const fogLightMat = registerMaterial('lights_mirrors', new THREE.MeshStandardMaterial({
    color: 0xfdf6d8,
    emissive: 0xfef3c7,
    emissiveIntensity: 0.25,
    roughness: 0.22,
    metalness: 0.30
  }));
  const tailLightMat = registerMaterial('lights_mirrors', new THREE.MeshStandardMaterial({
    color: 0xc93030,
    emissive: 0x8f1d1d,
    emissiveIntensity: 0.32,
    roughness: 0.20,
    metalness: 0.22
  }));
  const mirrorHousingMat = registerMaterial('lights_mirrors', new THREE.MeshStandardMaterial({
    color: 0x627387,
    roughness: 0.34,
    metalness: 0.38
  }));

  for (const side of [-1, 1]) {
    // Swept Front Headlights
    addPart(lightsGroup, new THREE.BoxGeometry(0.32, 0.13, 0.22), headlightLensMat, {
      categoryId: 'lights_mirrors',
      subLabelAr: side > 0 ? 'كشاف أمامي شمال' : 'كشاف أمامي يمين',
      subLabelEn: side > 0 ? 'Left Headlight' : 'Right Headlight',
      position: [side * 0.65, 0.68, 2.13],
      rotation: [0, side * 0.24, 0],
      priority: 3,
      edges: true
    });
    // Lower Front Fog Lights
    addPart(lightsGroup, new THREE.CylinderGeometry(0.055, 0.055, 0.06, 16), fogLightMat, {
      categoryId: 'lights_mirrors',
      subLabelAr: 'فانوس شبورة أمامي',
      subLabelEn: 'Front Fog Light',
      position: [side * 0.64, 0.38, 2.21],
      rotation: [Math.PI / 2, 0, side * 0.18],
      priority: 3
    });
    // Wraparound Rear Tail Lights
    addPart(lightsGroup, new THREE.BoxGeometry(0.34, 0.14, 0.20), tailLightMat, {
      categoryId: 'lights_mirrors',
      subLabelAr: side > 0 ? 'فانوس خلفي شمال' : 'فانوس خلفي يمين',
      subLabelEn: side > 0 ? 'Left Tail Light' : 'Right Tail Light',
      position: [side * 0.65, 0.77, -2.14],
      rotation: [0, -side * 0.18, 0],
      priority: 3,
      edges: true
    });
    // Sculpted Side Mirrors (stem + housing)
    addPart(lightsGroup, new THREE.BoxGeometry(0.11, 0.04, 0.06), mirrorHousingMat, {
      categoryId: 'lights_mirrors',
      subLabelAr: side > 0 ? 'مراية جانبية شمال' : 'مراية جانبية يمين',
      subLabelEn: side > 0 ? 'Left Side Mirror' : 'Right Side Mirror',
      position: [side * 0.90, 0.94, 0.62],
      priority: 3
    });
    addPart(lightsGroup, new THREE.BoxGeometry(0.16, 0.10, 0.10), mirrorHousingMat, {
      categoryId: 'lights_mirrors',
      subLabelAr: side > 0 ? 'مراية جانبية شمال' : 'مراية جانبية يمين',
      subLabelEn: side > 0 ? 'Left Side Mirror' : 'Right Side Mirror',
      position: [side * 0.99, 0.97, 0.60],
      rotation: [0, -side * 0.18, 0],
      priority: 3,
      edges: true
    });
  }

  // =========================================================================
  // 10. BODY & EXTERIOR (صاج وأجزاء خارجية) — Translucent Technical Cutaway Shell
  // =========================================================================
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const shellPaintMat = registerMaterial('body_exterior', new THREE.MeshPhysicalMaterial({
    color: 0xf4f2eb,
    roughness: 0.34,
    metalness: 0.08,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide
  }), { isShell: true });

  const shellTrimMat = registerMaterial('body_exterior', new THREE.MeshStandardMaterial({
    color: 0x2c3645,
    roughness: 0.52,
    metalness: 0.25,
    transparent: true,
    opacity: 0.82
  }), { isShell: false });

  // Extrude the sleek sedan side profile across full car width
  const bodyProfileShape = createSedanSideProfileShape();
  const bodyExtrudeGeo = new THREE.ExtrudeGeometry(bodyProfileShape, {
    depth: 1.66,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.06,
    bevelSegments: isSoftwareGl ? 2 : 4,
    curveSegments: isSoftwareGl ? 14 : 24
  });
  // Extrude runs along +Z; center depth around 0 then rotate -90° around Y so shape X aligns with car +Z
  bodyExtrudeGeo.translate(0, 0, -0.83);
  bodyExtrudeGeo.rotateY(-Math.PI / 2);

  const bodyShellMesh = new THREE.Mesh(bodyExtrudeGeo, shellPaintMat);
  tagInteractive(bodyShellMesh, 'body_exterior', 'صاج وهيكل السيارة الخارجي', 'Body Shell & Panels', 1);
  bodyShellMesh.castShadow = false;
  bodyShellMesh.receiveShadow = false;
  bodyGroup.add(bodyShellMesh);

  // Crisp technical-manual ink outline lines around the translucent body silhouette
  const bodyEdgesGeo = new THREE.EdgesGeometry(bodyExtrudeGeo, 20);
  const bodyEdgesMat = new THREE.LineBasicMaterial({
    color: 0x1e293b,
    transparent: true,
    opacity: 0.48
  });
  shellEdgeMaterials.push(bodyEdgesMat);
  bodyShellMesh.add(new THREE.LineSegments(bodyEdgesGeo, bodyEdgesMat));

  // Side greenhouse window outline frames (left & right) for unmistakable sedan realism
  const winShape = createWindowCutoutShape();
  const winPts = winShape.getPoints(24);
  for (const side of [-1, 1]) {
    const linePts = winPts.map((p) => new THREE.Vector3(side * 0.895, p.y, p.x));
    linePts.push(linePts[0].clone());
    const winGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    const winMat = new THREE.LineBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0.56
    });
    shellEdgeMaterials.push(winMat);
    bodyGroup.add(new THREE.Line(winGeo, winMat));

    // Subtle B-pillar bar & door handles
    addPart(bodyGroup, new THREE.BoxGeometry(0.025, 0.34, 0.07), shellTrimMat, {
      categoryId: 'body_exterior',
      subLabelAr: 'قائم وأبواب السيارة',
      subLabelEn: 'Doors & B-Pillar',
      position: [side * 0.89, 1.13, -0.22],
      priority: 1
    });
    for (const hz of [0.02, -0.78]) {
      addPart(bodyGroup, new THREE.BoxGeometry(0.03, 0.032, 0.13), shellTrimMat, {
        categoryId: 'body_exterior',
        subLabelAr: 'أوكر وأبواب خارجية',
        subLabelEn: 'Exterior Door Handles',
        position: [side * 0.91, 0.84, hz],
        priority: 1
      });
    }
  }

  // Front Grille (solid crisp technical accent on nose)
  addPart(bodyGroup, new THREE.BoxGeometry(0.84, 0.25, 0.06), shellTrimMat, {
    categoryId: 'body_exterior',
    subLabelAr: 'شبكة وإكصدام أمامي',
    subLabelEn: 'Front Grille & Bumper',
    position: [0, 0.56, 2.27],
    priority: 2,
    edges: true
  });
  // Chrome grille slats
  for (let gi = -1; gi <= 1; gi += 1) {
    addPart(bodyGroup, new THREE.BoxGeometry(0.76, 0.018, 0.075), alloyRimMat, {
      categoryId: 'body_exterior',
      subLabelAr: 'شبكة أمامية',
      subLabelEn: 'Front Grille',
      position: [0, 0.56 + gi * 0.065, 2.275],
      priority: 2
    });
  }

  // Rear Bumper Diffuser Trim & Exhaust Tip
  addPart(bodyGroup, new THREE.BoxGeometry(1.48, 0.12, 0.08), shellTrimMat, {
    categoryId: 'body_exterior',
    subLabelAr: 'إكصدام خلفي',
    subLabelEn: 'Rear Bumper',
    position: [0, 0.32, -2.24],
    priority: 2
  });

  // =========================================================================
  // Hover / Active Category Highlight & Shell Opacity Controls
  // =========================================================================
  let currentShellOpacity = 0.26;
  let activeCategoryId = '';

  function applyVisualState() {
    for (const [catId, entries] of categoryMaterials.entries()) {
      const isActive = Boolean(activeCategoryId && catId === activeCategoryId);
      const hasAnyActive = Boolean(activeCategoryId);

      for (const entry of entries) {
        const mat = entry.material;
        if (entry.isShell) {
          if (isActive) {
            mat.color.copy(HIGHLIGHT_BLUE);
            mat.opacity = Math.max(0.36, currentShellOpacity + 0.16);
          } else {
            mat.color.copy(entry.baseColor);
            // Gently open up the cutaway shell even more when hovering an internal system
            mat.opacity = hasAnyActive ? currentShellOpacity * 0.65 : currentShellOpacity;
          }
          mat.needsUpdate = true;
        } else if (isActive) {
          mat.color.copy(entry.baseColor).lerp(HIGHLIGHT_BLUE, 0.58);
          if (mat.emissive) {
            mat.emissive.copy(HIGHLIGHT_EMISSIVE);
            mat.emissiveIntensity = 0.62;
          }
        } else {
          mat.color.copy(entry.baseColor);
          if (mat.emissive) {
            mat.emissive.copy(entry.baseEmissive);
            mat.emissiveIntensity = entry.baseEmissiveIntensity;
          }
        }
      }
    }

    const shellEdgeActive = activeCategoryId === 'body_exterior';
    for (const edgeMat of shellEdgeMaterials) {
      edgeMat.color.setHex(shellEdgeActive ? 0x2b6cb0 : 0x1e293b);
      edgeMat.opacity = shellEdgeActive ? 0.92 : Math.max(0.18, currentShellOpacity * 1.45);
    }
  }

  function setHighlightedCategory(categoryId) {
    const next = categoryId || '';
    if (next === activeCategoryId) return false;
    activeCategoryId = next;
    applyVisualState();
    return true;
  }

  function setShellOpacity(value) {
    const clamped = Math.max(0.0, Math.min(0.68, Number(value)));
    currentShellOpacity = Number.isFinite(clamped) ? clamped : 0.26;
    applyVisualState();
  }

  applyVisualState();

  return {
    root,
    interactiveMeshes,
    setHighlightedCategory,
    setShellOpacity
  };
}

/**
 * Mounts the interactive 3D Cutaway Sedan Explorer inside `containerEl`.
 *
 * @param {HTMLElement} containerEl
 * @param {object} options
 * @param {Array<{id:string,name_ar:string,name_en:string}>} options.categories
 * @param {Record<string,number>} [options.categoryCounts]
 * @param {'ar'|'en'} [options.lang]
 * @param {(categoryId:string)=>void} [options.onSelectCategory]
 * @param {(categoryId:string)=>void} [options.onHoverCategory]
 * @param {(degrees:number)=>void} [options.onRotationChange]
 * @param {(reason:string)=>void} [options.onContextLost]
 */
export function mountVisualCar3D(containerEl, options = {}) {
  if (!containerEl || !isWebGLAvailable()) {
    return null;
  }

  const categoryMap = new Map();
  for (const cat of options.categories || []) {
    categoryMap.set(cat.id, cat);
  }

  let lang = options.lang === 'en' ? 'en' : 'ar';
  let categoryCounts = { ...(options.categoryCounts || {}) };
  let disposed = false;

  // Create WebGL canvas & floating tooltip inside container
  containerEl.innerHTML = '';
  const canvasWrap = document.createElement('div');
  canvasWrap.className = 'relative w-full h-full select-none';
  canvasWrap.style.touchAction = 'none';
  containerEl.appendChild(canvasWrap);

  const tooltipEl = document.createElement('div');
  tooltipEl.className = 'vpf-3d-tooltip hidden';
  tooltipEl.setAttribute('aria-live', 'polite');
  canvasWrap.appendChild(tooltipEl);

  // Probe WebGL renderer first to configure software-WebGL safeguards accurately
  const probeCanvas = document.createElement('canvas');
  const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
  const isSoftwareGl = probeGl ? detectSoftwareWebGL(probeGl) : false;

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: false,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !isSoftwareGl;
  if (!isSoftwareGl) {
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  const domCanvas = renderer.domElement;
  domCanvas.style.width = '100%';
  domCanvas.style.height = '100%';
  domCanvas.style.display = 'block';
  domCanvas.style.cursor = 'grab';
  domCanvas.setAttribute('role', 'img');
  domCanvas.setAttribute('aria-label', lang === 'en'
    ? 'Interactive 3D car diagram — drag horizontally to rotate 360 degrees and click any system'
    : 'مجسم سيارة ثلاثي الأبعاد تفاعلي — اسحب أفقياً لتدوير السيارة ٣٦٠ درجة واضغط على أي نظام');
  canvasWrap.appendChild(domCanvas);

  // Scene & atmospheric drafting backdrop
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG_COLOR_HEX);
  scene.fog = new THREE.Fog(BG_COLOR_HEX, 13, 27);

  // Environment IBL (RoomEnvironment via PMREMGenerator on every device so metals shine)
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRoom = new RoomEnvironment();
  const envRT = pmremGenerator.fromScene(envRoom, 0.04);
  scene.environment = envRT.texture;
  envRoom.dispose();

  // Perspective camera tuned for crisp automotive proportion (low distortion)
  const rect = containerEl.getBoundingClientRect();
  const initWidth = Math.max(1, Math.floor(rect.width || 960));
  const initHeight = Math.max(1, Math.floor(rect.height || 540));
  const camera = new THREE.PerspectiveCamera(34, initWidth / initHeight, 0.1, 60);
  renderer.setSize(initWidth, initHeight, false);

  // 3-Point Technical Studio Lighting
  const hemiLight = new THREE.HemisphereLight(0xeef5ff, 0xded3be, 0.92);
  hemiLight.position.set(0, 12, 0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff7ea, 2.05);
  keyLight.position.set(5.5, 8.2, 5.2);
  if (!isSoftwareGl) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1.0;
    keyLight.shadow.camera.far = 22;
    keyLight.shadow.camera.left = -3.6;
    keyLight.shadow.camera.right = 3.6;
    keyLight.shadow.camera.top = 3.6;
    keyLight.shadow.camera.bottom = -3.6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.025;
  }
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xcbe2ff, 0.85);
  rimLight.position.set(-6.0, 4.8, -5.5);
  scene.add(rimLight);

  // Grounded Drafting-Grid Turntable Floor (Y = 0)
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);
  const floorTex = createDraftingFloorTexture(maxAniso);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.92,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1
  });
  const floorMesh = new THREE.Mesh(new THREE.CircleGeometry(13.5, 64), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = !isSoftwareGl;
  scene.add(floorMesh);

  // Soft radial contact shadow directly beneath the sedan tires
  const shadowTex = createContactShadowTexture();
  const shadowPlaneMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false
  });
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5.7), shadowPlaneMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.003;
  scene.add(shadowPlane);

  // Build composite 3D cutaway sedan
  const carModel = buildCutawaySedanModel({ isSoftwareGl });
  scene.add(carModel.root);

  // OrbitControls — full 360° horizontal rotation, clamped vertical angle above floor
  const controls = new OrbitControls(camera, domCanvas);
  controls.target.set(0, 0.64, 0.02);
  controls.enablePan = false;
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.85;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 3.8;
  controls.maxDistance = 10.2;
  controls.minPolarAngle = 0.24;
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  controls.minAzimuthAngle = -Infinity;
  controls.maxAzimuthAngle = Infinity;

  // Position initial camera at front 3/4 view matching the 2D cutaway angle
  const spherical = new THREE.Spherical(
    CAMERA_PRESETS.iso.distance,
    CAMERA_PRESETS.iso.polar,
    CAMERA_PRESETS.iso.azimuth
  );
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
  controls.update();

  // Smooth camera transition state (damped preset & horizontal degree targets)
  let cameraTargetGoal = null; // { azimuth, polar, distance }
  let lastReportedDeg = -1;

  function getCurrentAzimuthDegrees() {
    const offset = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    let deg = Math.round(THREE.MathUtils.radToDeg(sph.theta));
    deg = ((deg % 360) + 360) % 360;
    return deg;
  }

  function emitRotationIfChanged() {
    const deg = getCurrentAzimuthDegrees();
    if (deg !== lastReportedDeg) {
      lastReportedDeg = deg;
      options.onRotationChange?.(deg);
    }
  }

  // On-demand + damping render scheduler with software WebGL fence sync
  let rafId = 0;
  let dirty = true;
  let lastFrameTime = performance.now();
  const prevCamPos = new THREE.Vector3();
  const prevCamQuat = new THREE.Quaternion();

  function afterDraw() {
    if (!isSoftwareGl) return;
    try {
      const gl = renderer.getContext();
      if (gl && typeof gl.finish === 'function') {
        gl.finish();
      }
    } catch {
      // Ignore WebGL finish errors on lost context
    }
  }

  function requestRender() {
    if (disposed) return;
    dirty = true;
    if (!rafId) {
      lastFrameTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    rafId = 0;
    if (disposed) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    let stillAnimating = false;

    if (cameraTargetGoal) {
      const offset = camera.position.clone().sub(controls.target);
      const cur = new THREE.Spherical().setFromVector3(offset);

      // Shortest angular path around 360° horizontal orbit
      let deltaAz = cameraTargetGoal.azimuth - cur.theta;
      while (deltaAz > Math.PI) deltaAz -= Math.PI * 2;
      while (deltaAz < -Math.PI) deltaAz += Math.PI * 2;

      if (isSoftwareGl) {
        cur.theta += deltaAz;
        cur.phi = cameraTargetGoal.polar;
        cur.radius = cameraTargetGoal.distance;
        cameraTargetGoal = null;
      } else {
        const lambda = 9.0;
        const stepAz = deltaAz * (1 - Math.exp(-lambda * dt));
        cur.theta += stepAz;
        cur.phi = THREE.MathUtils.damp(cur.phi, cameraTargetGoal.polar, lambda, dt);
        cur.radius = THREE.MathUtils.damp(cur.radius, cameraTargetGoal.distance, lambda, dt);

        if (
          Math.abs(deltaAz) < 0.004 &&
          Math.abs(cur.phi - cameraTargetGoal.polar) < 0.004 &&
          Math.abs(cur.radius - cameraTargetGoal.distance) < 0.01
        ) {
          cur.theta = cameraTargetGoal.azimuth;
          cur.phi = cameraTargetGoal.polar;
          cur.radius = cameraTargetGoal.distance;
          cameraTargetGoal = null;
        } else {
          stillAnimating = true;
        }
      }

      cur.makeSafe();
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(cur));
      dirty = true;
    }

    prevCamPos.copy(camera.position);
    prevCamQuat.copy(camera.quaternion);
    controls.update();

    const moved =
      prevCamPos.distanceToSquared(camera.position) > 1e-7 ||
      prevCamQuat.angleTo(camera.quaternion) > 1e-5;

    if (dirty || moved) {
      renderer.render(scene, camera);
      afterDraw();
      dirty = false;
      emitRotationIfChanged();
    }

    if (stillAnimating || (controls.enableDamping && moved)) {
      rafId = window.requestAnimationFrame(tick);
    }
  }

  controls.addEventListener('start', () => {
    cameraTargetGoal = null;
    domCanvas.style.cursor = 'grabbing';
  });
  controls.addEventListener('end', () => {
    domCanvas.style.cursor = hoveredCategoryId ? 'pointer' : 'grab';
  });
  controls.addEventListener('change', () => {
    requestRender();
  });

  // =========================================================================
  // Raycasting, Drag-vs-Click Detection, and Floating Tooltip
  // =========================================================================
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let hoveredCategoryId = '';
  let isPointerDown = false;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let lastRaycastAt = 0;

  function pickCategoryAtClientPos(clientX, clientY) {
    const bounds = domCanvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    pointerNdc.x = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    pointerNdc.y = -((clientY - bounds.top) / bounds.height) * 2 + 1;

    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(carModel.interactiveMeshes, false);
    if (!hits.length) return null;

    // Prefer internal mechanical/light/cabin assemblies over the translucent outer shell
    const priorityHit = hits.find((h) => (h.object.userData?.priority || 0) >= 2);
    const chosen = priorityHit || hits[0];
    const ud = chosen.object.userData;
    if (!ud || !ud.categoryId) return null;
    return {
      categoryId: ud.categoryId,
      subLabelAr: ud.subLabelAr || '',
      subLabelEn: ud.subLabelEn || ''
    };
  }

  function hideTooltip() {
    tooltipEl.classList.add('hidden');
    tooltipEl.innerHTML = '';
  }

  function showTooltip(hit, clientX, clientY) {
    if (!hit) {
      hideTooltip();
      return;
    }
    const cat = categoryMap.get(hit.categoryId);
    const catLabel = cat ? (lang === 'en' ? cat.name_en : cat.name_ar) : hit.categoryId;
    const subLabel = lang === 'en' ? hit.subLabelEn : hit.subLabelAr;
    const count = Number(categoryCounts[hit.categoryId] || 0);
    const countText = lang === 'en' ? `${count} parts` : `${count} قطعة`;
    const arrow = lang === 'en' ? '→' : '←';

    tooltipEl.innerHTML = '';
    const subSpan = document.createElement('span');
    subSpan.className = 'text-[#2B6CB0] font-extrabold';
    subSpan.textContent = subLabel || catLabel;
    tooltipEl.appendChild(subSpan);

    if (subLabel && subLabel !== catLabel) {
      const sepSpan = document.createElement('span');
      sepSpan.className = 'opacity-45 select-none';
      sepSpan.textContent = arrow;
      tooltipEl.appendChild(sepSpan);

      const catSpan = document.createElement('span');
      catSpan.className = 'font-bold text-[#1E293B]';
      catSpan.textContent = catLabel;
      tooltipEl.appendChild(catSpan);
    }

    const badge = document.createElement('span');
    badge.className = 'vpf-3d-tooltip-count';
    badge.textContent = countText;
    tooltipEl.appendChild(badge);

    tooltipEl.classList.remove('hidden');

    const bounds = canvasWrap.getBoundingClientRect();
    const rawX = clientX - bounds.left;
    const rawY = clientY - bounds.top;
    const minX = 110;
    const maxX = Math.max(minX, bounds.width - 110);
    const clampedX = Math.max(minX, Math.min(maxX, rawX));
    const clampedY = Math.max(44, Math.min(bounds.height - 16, rawY));
    tooltipEl.style.left = `${clampedX}px`;
    tooltipEl.style.top = `${clampedY}px`;
  }

  function setHoveredInternal(categoryId, { notify = true } = {}) {
    const next = categoryId || '';
    if (next === hoveredCategoryId) return;
    hoveredCategoryId = next;
    carModel.setHighlightedCategory(next);
    domCanvas.style.cursor = isPointerDown ? 'grabbing' : (next ? 'pointer' : 'grab');
    requestRender();
    if (notify) {
      options.onHoverCategory?.(next);
    }
  }

  function handlePointerDown(event) {
    isPointerDown = true;
    pointerDownX = event.clientX;
    pointerDownY = event.clientY;
  }

  function handlePointerMove(event) {
    if (isPointerDown) {
      const movedDist = Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY);
      if (movedDist > 6) {
        hideTooltip();
        return;
      }
    }
    const now = performance.now();
    if (now - lastRaycastAt < 24) return;
    lastRaycastAt = now;

    const hit = pickCategoryAtClientPos(event.clientX, event.clientY);
    if (hit) {
      setHoveredInternal(hit.categoryId, { notify: true });
      showTooltip(hit, event.clientX, event.clientY);
    } else {
      setHoveredInternal('', { notify: true });
      hideTooltip();
    }
  }

  function handlePointerUp(event) {
    const wasDown = isPointerDown;
    isPointerDown = false;
    if (!wasDown) return;

    const dist = Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY);
    if (dist <= 6) {
      const hit = pickCategoryAtClientPos(event.clientX, event.clientY);
      if (hit && hit.categoryId) {
        options.onSelectCategory?.(hit.categoryId);
      }
    }
  }

  function handlePointerLeave() {
    isPointerDown = false;
    setHoveredInternal('', { notify: true });
    hideTooltip();
  }

  function handleContextLost(event) {
    event.preventDefault();
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    options.onContextLost?.('context_lost');
  }

  function handleContextRestored() {
    requestRender();
  }

  domCanvas.addEventListener('pointerdown', handlePointerDown);
  domCanvas.addEventListener('pointermove', handlePointerMove);
  domCanvas.addEventListener('pointerup', handlePointerUp);
  domCanvas.addEventListener('pointerleave', handlePointerLeave);
  domCanvas.addEventListener('webglcontextlost', handleContextLost, false);
  domCanvas.addEventListener('webglcontextrestored', handleContextRestored, false);

  // ResizeObserver keeps aspect ratio and HiDPI sharp across mobile/desktop resizes
  let resizeObserver = null;
  function handleResize() {
    if (disposed) return;
    const b = containerEl.getBoundingClientRect();
    const w = Math.max(1, Math.floor(b.width));
    const h = Math.max(1, Math.floor(b.height));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    requestRender();
  }
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(containerEl);
  }
  window.addEventListener('resize', handleResize);

  // Initial draw
  requestRender();

  // =========================================================================
  // Public Controller API
  // =========================================================================
  return {
    setCameraPreset(presetName) {
      const preset = CAMERA_PRESETS[presetName] || CAMERA_PRESETS.iso;
      cameraTargetGoal = {
        azimuth: preset.azimuth,
        polar: preset.polar,
        distance: preset.distance
      };
      requestRender();
    },

    rotateHorizontalBy(deltaDegrees) {
      const offset = camera.position.clone().sub(controls.target);
      const cur = new THREE.Spherical().setFromVector3(offset);
      const baseAz = cameraTargetGoal ? cameraTargetGoal.azimuth : cur.theta;
      const basePolar = cameraTargetGoal ? cameraTargetGoal.polar : cur.phi;
      const baseDist = cameraTargetGoal ? cameraTargetGoal.distance : cur.radius;
      cameraTargetGoal = {
        azimuth: baseAz + THREE.MathUtils.degToRad(Number(deltaDegrees) || 0),
        polar: basePolar,
        distance: baseDist
      };
      requestRender();
    },

    setRotationDegrees(degrees) {
      const offset = camera.position.clone().sub(controls.target);
      const cur = new THREE.Spherical().setFromVector3(offset);
      const rad = THREE.MathUtils.degToRad(Number(degrees) || 0);
      cur.theta = rad;
      cur.makeSafe();
      cameraTargetGoal = null;
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(cur));
      controls.update();
      requestRender();
    },

    setShellOpacity(opacity) {
      carModel.setShellOpacity(opacity);
      requestRender();
    },

    setHoveredCategory(categoryId) {
      if (carModel.setHighlightedCategory(categoryId || '')) {
        hoveredCategoryId = categoryId || '';
        requestRender();
      }
    },

    updateAvailability(nextCounts = {}) {
      categoryCounts = { ...nextCounts };
    },

    setLanguage(nextLang) {
      lang = nextLang === 'en' ? 'en' : 'ar';
      domCanvas.setAttribute('aria-label', lang === 'en'
        ? 'Interactive 3D car diagram — drag horizontally to rotate 360 degrees and click any system'
        : 'مجسم سيارة ثلاثي الأبعاد تفاعلي — اسحب أفقياً لتدوير السيارة ٣٦٠ درجة واضغط على أي نظام');
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      domCanvas.removeEventListener('pointerdown', handlePointerDown);
      domCanvas.removeEventListener('pointermove', handlePointerMove);
      domCanvas.removeEventListener('pointerup', handlePointerUp);
      domCanvas.removeEventListener('pointerleave', handlePointerLeave);
      domCanvas.removeEventListener('webglcontextlost', handleContextLost, false);
      domCanvas.removeEventListener('webglcontextrestored', handleContextRestored, false);

      controls.dispose();
      floorTex.dispose();
      shadowTex.dispose();
      envRT.dispose();
      pmremGenerator.dispose();

      scene.traverse((obj) => {
        if (obj.geometry && typeof obj.geometry.dispose === 'function') {
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && typeof m.dispose === 'function') {
              m.dispose();
            }
          }
        }
      });

      renderer.dispose();
      containerEl.innerHTML = '';
    }
  };
}
