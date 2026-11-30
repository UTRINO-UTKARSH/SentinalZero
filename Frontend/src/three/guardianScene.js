// Interactive 3D hero: an armoured guardian kneels behind a shield and deflects a stream of
// arrows (attacks), protecting the holographic asset screens behind them.
// Usage: const dispose = createGuardianScene(containerEl, { name: "SentinalZero" })
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const ARROW_INTERVAL = 0.5; // seconds between arrows
const FONT = "'Trebuchet MS', Arial, sans-serif";
const MONO = "Consolas, 'Courier New', monospace";
const RED = "#e01212";

/* =====================================================================
   Canvas textures
   ===================================================================== */

function shieldFace(text) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 640;
  const g = c.getContext("2d");
  g.fillStyle = "#0b0b0b";
  g.fillRect(0, 0, 512, 640);
  // faint hex grid
  g.strokeStyle = "rgba(255,255,255,.07)";
  g.lineWidth = 2;
  for (let row = 0; row < 12; row++)
    for (let col = 0; col < 8; col++) {
      const x = col * 70 + (row % 2) * 35, y = row * 60;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k + Math.PI / 6;
        g.lineTo(x + 40 * Math.cos(a), y + 40 * Math.sin(a));
      }
      g.closePath();
      g.stroke();
    }
  // red diagonal sweep + white chevrons
  const grad = g.createLinearGradient(0, 640, 512, 300);
  grad.addColorStop(0, "#7a0000");
  grad.addColorStop(1, "#ff2020");
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, 640); g.lineTo(0, 450); g.lineTo(512, 290); g.lineTo(512, 640);
  g.fill();
  g.strokeStyle = "#fff";
  g.lineWidth = 10;
  for (let i = 0; i < 3; i++) {
    g.globalAlpha = 1 - i * 0.3;
    g.beginPath();
    g.moveTo(200, 500 + i * 36); g.lineTo(256, 530 + i * 36); g.lineTo(312, 500 + i * 36);
    g.stroke();
  }
  g.globalAlpha = 1;
  // padlock emblem
  g.fillStyle = "#fff";
  g.fillRect(222, 120, 68, 56);
  g.strokeStyle = "#fff";
  g.lineWidth = 12;
  g.beginPath(); g.arc(256, 120, 26, Math.PI, 0); g.stroke();
  g.fillStyle = RED;
  g.beginPath(); g.arc(256, 146, 8, 0, Math.PI * 2); g.fill();
  // name
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `800 72px ${FONT}`;
  g.fillText(text, 256, 260, 430);
  g.fillStyle = RED;
  g.fillRect(96, 312, 320, 5);
  g.fillStyle = "#fff";
  g.font = `600 24px ${FONT}`;
  if ("letterSpacing" in g) g.letterSpacing = "3px";
  g.fillText("CODE  COMPANY  FINANCE", 256, 350, 420);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

// A holographic "screen": header with title + status chip, a body drawn by `body`,
// footer, scanlines and corner brackets. Drawn in 512x340 units at 2x resolution.
function panelTexture(title, status, body) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 680;
  const g = c.getContext("2d");
  g.scale(2, 2);

  const bg = g.createLinearGradient(0, 0, 0, 340);
  bg.addColorStop(0, "rgba(24,24,26,.96)");
  bg.addColorStop(1, "rgba(6,6,6,.96)");
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 340);

  // fine grid
  g.strokeStyle = "rgba(255,255,255,.035)";
  g.lineWidth = 1;
  for (let x = 0; x <= 512; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 340); g.stroke(); }
  for (let y = 0; y <= 340; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }

  // header
  g.fillStyle = "rgba(255,255,255,.045)";
  g.fillRect(0, 0, 512, 62);
  [RED, "#4a4a4a", "#4a4a4a"].forEach((col, i) => {
    g.fillStyle = col;
    g.beginPath(); g.arc(24 + i * 17, 31, 5, 0, Math.PI * 2); g.fill();
  });
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillStyle = "#fff";
  g.font = `700 26px ${FONT}`;
  g.fillText(title, 84, 32);

  g.font = `700 12px ${FONT}`;
  const sw = g.measureText(status).width + 36;
  const sx = 512 - sw - 16;
  roundRect(g, sx, 18, sw, 26, 13);
  g.fillStyle = "rgba(224,18,18,.15)";
  g.fill();
  g.strokeStyle = "rgba(224,18,18,.75)";
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = "#ff3b3b";
  g.beginPath(); g.arc(sx + 14, 31, 4, 0, Math.PI * 2); g.fill();
  g.fillStyle = "#ffd9d9";
  g.fillText(status, sx + 25, 32);

  g.fillStyle = "rgba(224,18,18,.65)";
  g.fillRect(0, 62, 512, 2);

  g.save();
  body(g);
  g.restore();

  // footer
  g.fillStyle = "rgba(255,255,255,.06)";
  g.fillRect(0, 308, 512, 32);
  g.font = `600 10px ${MONO}`;
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillStyle = "rgba(255,255,255,.45)";
  g.fillText("AES-256  ·  MONITORED BY SENTINALZERO", 16, 324);
  g.textAlign = "right";
  g.fillText(`NODE SZ-${(title.length * 1373) % 9000 + 1000}`, 496, 324);

  // scanlines
  g.fillStyle = "rgba(0,0,0,.16)";
  for (let y = 0; y < 340; y += 3) g.fillRect(0, y, 512, 1);

  // frame + corner brackets
  g.strokeStyle = "rgba(224,18,18,.8)";
  g.lineWidth = 2;
  g.strokeRect(1, 1, 510, 338);
  g.strokeStyle = "#fff";
  g.lineWidth = 3;
  [[6, 6, 1, 1], [506, 6, -1, 1], [6, 334, 1, -1], [506, 334, -1, -1]].forEach(([x, y, dx, dy]) => {
    g.beginPath();
    g.moveTo(x, y + 18 * dy); g.lineTo(x, y); g.lineTo(x + 18 * dx, y);
    g.stroke();
  });

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const KW = "#ff5252", ID = "#d6d6d6", FN = "#ffffff", PU = "#8c8c8c", STR = "#ffb3b3", CM = "#6b6b6b";

const panelBodies = {
  CODE: (g) => {
    const lines = [
      [["import ", KW], ["{ verify, block } ", ID], ["from ", KW], ['"sentinal"', STR], [";", PU]],
      [["const ", KW], ["deps ", ID], ["= ", PU], ["await ", KW], ["manifest", FN], ["();", PU]],
      [["for ", KW], ["(", PU], ["const ", KW], ["pkg ", ID], ["of ", KW], ["deps) {", PU]],
      [["  const ", KW], ["r ", ID], ["= ", PU], ["await ", KW], ["verify", FN], ["(pkg);", PU]],
      [["  if ", KW], ["(r.hijacked) ", ID], ["block", FN], ["(pkg);", PU]],
      [["}", PU]],
      [["// chalk@5.6.1  ->  BLOCKED", CM]],
      [["export default ", KW], ["guard", FN], ["(deps);", PU]],
    ];
    g.font = `500 15px ${MONO}`;
    g.textBaseline = "middle";
    lines.forEach((segs, i) => {
      const y = 88 + i * 27;
      if (i === 4 || i === 6) {
        g.fillStyle = "rgba(224,18,18,.17)";
        g.fillRect(0, y - 12, 455, 24);
        g.fillStyle = RED;
        g.fillRect(0, y - 12, 3, 24);
      }
      g.fillStyle = "#555";
      g.textAlign = "right";
      g.fillText(String(i + 1), 38, y);
      g.textAlign = "left";
      let x = 54;
      segs.forEach(([txt, col]) => {
        g.fillStyle = i === 6 ? "#ff6b6b" : col;
        g.fillText(txt, x, y);
        x += g.measureText(txt).width;
      });
    });
    // blinking-cursor block + minimap
    g.fillStyle = "#fff";
    g.fillRect(54 + g.measureText("export default guard(deps);").width + 4, 277 - 9, 8, 18);
    g.fillStyle = "rgba(255,255,255,.05)";
    g.fillRect(462, 74, 42, 226);
    for (let i = 0; i < 19; i++) {
      g.fillStyle = i === 8 || i === 12 ? RED : "rgba(255,255,255,.18)";
      g.fillRect(468, 82 + i * 11, 8 + ((i * 37) % 22), 4);
    }
  },

  COMPANY: (g) => {
    const nodes = [
      { x: 256, y: 104, l: "HQ", main: true },
      { x: 84, y: 196, l: "PAYMENTS" },
      { x: 196, y: 236, l: "API" },
      { x: 316, y: 236, l: "WALLET" },
      { x: 428, y: 196, l: "USERS" },
    ];
    // links
    g.lineWidth = 2;
    nodes.slice(1).forEach((n) => {
      g.strokeStyle = "rgba(255,255,255,.35)";
      g.beginPath(); g.moveTo(256, 104); g.lineTo(n.x, n.y); g.stroke();
      const px = 256 + (n.x - 256) * 0.55, py = 104 + (n.y - 104) * 0.55;
      g.fillStyle = RED;
      g.beginPath(); g.arc(px, py, 4, 0, Math.PI * 2); g.fill();
    });
    g.setLineDash([5, 5]);
    g.strokeStyle = "rgba(255,255,255,.18)";
    for (let i = 1; i < 4; i++) {
      g.beginPath(); g.moveTo(nodes[i].x, nodes[i].y); g.lineTo(nodes[i + 1].x, nodes[i + 1].y); g.stroke();
    }
    g.setLineDash([]);
    // nodes
    nodes.forEach((n) => {
      const r = n.main ? 28 : 21;
      g.fillStyle = "rgba(224,18,18,.18)";
      g.beginPath(); g.arc(n.x, n.y, r + 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = n.main ? RED : "#0d0d0d";
      g.strokeStyle = "#fff";
      g.lineWidth = 3;
      g.beginPath(); g.arc(n.x, n.y, r, 0, Math.PI * 2); g.fill(); g.stroke();
      // tiny building / person glyph
      g.fillStyle = "#fff";
      if (n.main) {
        g.fillRect(n.x - 10, n.y - 12, 20, 22);
        g.fillStyle = RED;
        for (let k = 0; k < 3; k++) g.fillRect(n.x - 6, n.y - 8 + k * 6, 12, 3);
      } else {
        g.beginPath(); g.arc(n.x, n.y - 5, 5, 0, Math.PI * 2); g.fill();
        g.fillRect(n.x - 8, n.y + 2, 16, 7);
      }
      g.font = `700 11px ${FONT}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "rgba(255,255,255,.8)";
      g.fillText(n.l, n.x, n.y + r + 15);
    });
    // status
    g.textAlign = "left";
    g.font = `700 11px ${MONO}`;
    g.fillStyle = "rgba(255,255,255,.6)";
    g.fillText("5 / 5 NODES SECURE", 18, 292);
    g.fillStyle = "rgba(255,255,255,.1)";
    g.fillRect(170, 288, 140, 6);
    g.fillStyle = "#fff";
    g.fillRect(170, 288, 140, 6);
  },

  FINANCE: (g) => {
    // headline figure
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.font = `600 11px ${FONT}`;
    g.fillStyle = "rgba(255,255,255,.55)";
    g.fillText("ASSETS PROTECTED", 18, 86);
    g.font = `800 30px ${FONT}`;
    g.fillStyle = "#fff";
    g.fillText("₹1.2Cr", 18, 112);
    g.font = `700 13px ${FONT}`;
    g.fillStyle = "#ff6b6b";
    g.fillText("▲ 18.4%", 140, 114);
    // grid + axis
    g.strokeStyle = "rgba(255,255,255,.08)";
    g.lineWidth = 1;
    g.font = `500 9px ${MONO}`;
    g.fillStyle = "rgba(255,255,255,.35)";
    g.textAlign = "right";
    for (let i = 0; i < 4; i++) {
      const y = 140 + i * 48;
      g.beginPath(); g.moveTo(40, y); g.lineTo(500, y); g.stroke();
      g.fillText(`${(1.2 - i * 0.3).toFixed(1)}`, 34, y);
    }
    // candles
    const deltas = [-12, 8, -18, -6, 14, -20, -10, 6, -16, -8, 12, -22, -6, -14, 10, -18];
    let v = 284;
    const closes = [];
    deltas.forEach((d, i) => {
      const x = 56 + i * 27;
      const o = v, c = Math.max(140, Math.min(286, v + d));
      const up = c < o;
      g.strokeStyle = up ? "#e8e8e8" : RED;
      g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x, Math.min(o, c) - 9); g.lineTo(x, Math.max(o, c) + 9); g.stroke();
      g.fillStyle = up ? "#e8e8e8" : RED;
      g.fillRect(x - 6, Math.min(o, c), 12, Math.max(Math.abs(c - o), 2));
      closes.push([x, c]);
      v = c;
    });
    // trend line
    g.strokeStyle = "rgba(255,82,82,.9)";
    g.lineWidth = 2;
    g.beginPath();
    closes.forEach(([x, y], i) => (i ? g.lineTo(x, y - 14) : g.moveTo(x, y - 14)));
    g.stroke();
  },

  WALLET: (g) => {
    roundRect(g, 16, 76, 480, 68, 10);
    g.fillStyle = "rgba(255,255,255,.045)";
    g.fill();
    g.strokeStyle = "rgba(255,255,255,.12)";
    g.lineWidth = 1;
    g.stroke();
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.font = `600 10px ${FONT}`;
    g.fillStyle = "rgba(255,255,255,.5)";
    g.fillText("BALANCE", 32, 94);
    g.font = `800 26px ${FONT}`;
    g.fillStyle = "#fff";
    g.fillText("42.80 ETH", 32, 122);
    g.textAlign = "right";
    g.font = `500 12px ${MONO}`;
    g.fillStyle = "rgba(255,255,255,.55)";
    g.fillText("0x3fa9…c21e", 480, 94);
    g.font = `700 14px ${FONT}`;
    g.fillStyle = "#ffb3b3";
    g.fillText("≈ ₹1.02Cr", 480, 122);

    const rows = [
      ["SWAP", "0x8b2…19af", "-1.20 ETH", false],
      ["RECEIVE", "0x41c…7d02", "+3.05 ETH", false],
      ["APPROVE", "0xdead…beef", "DRAINER BLOCKED", true],
      ["SEND", "0x9e7…a3c1", "-0.40 ETH", false],
    ];
    rows.forEach(([type, addr, amt, bad], i) => {
      const y = 170 + i * 33;
      if (bad) {
        g.fillStyle = "rgba(224,18,18,.18)";
        g.fillRect(16, y - 14, 480, 28);
        g.fillStyle = RED;
        g.fillRect(16, y - 14, 3, 28);
      }
      g.fillStyle = bad ? RED : "rgba(255,255,255,.12)";
      g.beginPath(); g.arc(38, y, 9, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff";
      g.font = `700 11px ${FONT}`;
      g.textAlign = "center";
      g.fillText(bad ? "!" : "✓", 38, y + 1);
      g.textAlign = "left";
      g.fillText(type, 58, y);
      g.font = `500 11px ${MONO}`;
      g.fillStyle = "rgba(255,255,255,.5)";
      g.fillText(addr, 150, y);
      g.textAlign = "right";
      g.font = `700 12px ${FONT}`;
      g.fillStyle = bad ? "#ff6b6b" : "#e8e8e8";
      g.fillText(amt, 484, y);
    });
  },

  SERVERS: (g) => {
    const rows = [
      ["api-01", 0.42], ["api-02", 0.58], ["db-main", 0.83], ["wallet-svc", 0.36], ["scanner", 0.67],
    ];
    g.textBaseline = "middle";
    rows.forEach(([name, load], i) => {
      const y = 76 + i * 45;
      roundRect(g, 16, y, 480, 36, 6);
      g.fillStyle = "rgba(255,255,255,.04)";
      g.fill();
      g.strokeStyle = "rgba(255,255,255,.1)";
      g.lineWidth = 1;
      g.stroke();
      [RED, "#fff", "#fff"].forEach((col, k) => {
        g.fillStyle = k === 0 ? col : `rgba(255,255,255,${k === 1 ? 0.8 : 0.35})`;
        g.beginPath(); g.arc(34 + k * 13, y + 18, 3.5, 0, Math.PI * 2); g.fill();
      });
      // drive bays
      for (let k = 0; k < 4; k++) {
        g.fillStyle = "rgba(255,255,255,.12)";
        g.fillRect(186 + k * 9, y + 10, 5, 16);
      }
      g.textAlign = "left";
      g.font = `600 13px ${MONO}`;
      g.fillStyle = "#e8e8e8";
      g.fillText(name, 80, y + 18);
      g.fillStyle = "rgba(255,255,255,.1)";
      g.fillRect(236, y + 15, 190, 6);
      g.fillStyle = load > 0.8 ? RED : "#e8e8e8";
      g.fillRect(236, y + 15, 190 * load, 6);
      g.textAlign = "right";
      g.font = `700 12px ${FONT}`;
      g.fillText(`${Math.round(load * 100)}%`, 484, y + 18);
    });
  },
};

// The five protected assets, in an arc centred behind the guardian (the camera looks at x ≈ -0.8).
// Outer panels sit a little further back and turn toward the centre; the middle one is highest.
const PANELS = [
  // name, status, x, y, z, rotY
  ["WALLET", "GUARDED", -11.2, 2.4, -6.6, 0.36],
  ["CODE", "SCANNED", -6.6, -0.1, -5.2, 0.2],
  ["COMPANY", "SECURE", -1.2, 3.9, -7.5, 0],
  ["FINANCE", "PROTECTED", 4.0, -0.1, -5.2, -0.2],
  ["SERVERS", "ONLINE", 8.8, 2.4, -6.6, -0.36],
];
const PANEL_SCALE = 1.4; // bigger screens, readable from the hero shot

/* =====================================================================
   Geometry helpers
   ===================================================================== */

function shieldShape() {
  const s = new THREE.Shape();
  s.moveTo(-1, 1.2);
  s.lineTo(1, 1.2);
  s.lineTo(1, 0.1);
  s.bezierCurveTo(1, -0.7, 0.35, -1.1, 0, -1.4);
  s.bezierCurveTo(-0.35, -1.1, -1, -0.7, -1, 0.1);
  s.closePath();
  return s;
}

const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const v3 = (p) => (p.isVector3 ? p.clone() : new THREE.Vector3(...p));
const lerp3 = (a, b, t) => v3(a).lerp(v3(b), t);

// Tapered limb from a to b with a muscle-like bulge in the middle (lathe profile).
function limb(a, b, r1, r2, mat, parent, bulge = 0) {
  const A = v3(a), B = v3(b);
  const len = A.distanceTo(B);
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    pts.push(new THREE.Vector2(r1 + (r2 - r1) * t + bulge * Math.sin(Math.PI * t), t * len - len / 2));
  }
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, 28), mat);
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, B.clone().sub(A).normalize());
  parent.add(m);
  return m;
}

function ball(p, r, mat, parent, scale) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), mat);
  m.position.copy(v3(p));
  if (scale) m.scale.set(...scale);
  parent.add(m);
  return m;
}

function ring(p, dir, r, tube, mat, parent) {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 40), mat);
  m.position.copy(v3(p));
  m.quaternion.setFromUnitVectors(FWD, v3(dir).normalize());
  parent.add(m);
  return m;
}

function rbox(size, radius, mat, parent, pos, rot) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(...size, 3, radius), mat);
  if (pos) m.position.set(...pos);
  if (rot) m.rotation.set(...rot);
  parent.add(m);
  return m;
}

/* =====================================================================
   Scene
   ===================================================================== */

export function createGuardianScene(el, { name = "SentinalZero" } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x000000, 14, 34);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  /* ---------- lights ---------- */
  scene.add(new THREE.HemisphereLight(0xffffff, 0x220000, 0.35));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(2, 8, 6);
  sun.target.position.set(-3, -1.5, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
  sun.shadow.bias = -0.0008;
  scene.add(sun, sun.target);
  const rimWhite = new THREE.DirectionalLight(0xffffff, 0.9); // outlines the silhouette from behind
  rimWhite.position.set(-8, 5, -7);
  rimWhite.target.position.set(-3, -1, 0);
  scene.add(rimWhite, rimWhite.target);
  const redRim = new THREE.PointLight(0xff1e1e, 22, 30);
  redRim.position.set(-7, 3, -3);
  scene.add(redRim);
  const shieldGlow = new THREE.PointLight(0xff2a2a, 0, 6); // flares on impact
  scene.add(shieldGlow);

  /* ---------- materials ---------- */
  const suit = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.78, metalness: 0.1 });
  const armor = new THREE.MeshStandardMaterial({ color: 0x2c2c2e, metalness: 0.75, roughness: 0.3, envMap: env, envMapIntensity: 0.6 });
  const armorDS = armor.clone();
  armorDS.side = THREE.DoubleSide;
  const trim = new THREE.MeshStandardMaterial({ color: 0x0c0c0c, metalness: 0.85, roughness: 0.35, envMap: env, envMapIntensity: 0.5 });
  const white = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.35, metalness: 0.25, envMap: env, envMapIntensity: 0.5 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc40f0f, roughness: 0.5, metalness: 0.2 });
  const glow = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
  const glowDS = new THREE.MeshBasicMaterial({ color: 0xff2a2a, side: THREE.DoubleSide });
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x050505, metalness: 0.95, roughness: 0.08, envMap: env, envMapIntensity: 1, side: THREE.DoubleSide });

  /* ---------- guardian (kneeling, faces +x) ---------- */
  const hero = new THREE.Group();
  hero.position.set(-3.2, -2.4, 0);
  hero.scale.setScalar(1.35);
  scene.add(hero);

  // The torso is built upright in its own frame, then leaned forward.
  const LEAN = -0.4;
  const pelvisPos = new THREE.Vector3(-0.05, 1.05, 0);
  const T = (x, y, z) => new THREE.Vector3(x, y, z).applyAxisAngle(FWD, LEAN).add(pelvisPos);
  const torso = new THREE.Group();
  torso.position.copy(pelvisPos);
  torso.rotation.z = LEAN;
  hero.add(torso);

  // pelvis, waist, abdominal plates
  ball([0, 0.02, 0], 1, suit, torso, [0.27, 0.2, 0.33]);
  limb([0, 0.04, 0], [0, 0.64, 0], 0.27, 0.3, suit, torso, -0.035).scale.set(0.82, 1, 1.08);
  const abGeo = new RoundedBoxGeometry(0.05, 0.1, 0.12, 2, 0.02);
  for (let r = 0; r < 3; r++)
    for (const z of [-0.07, 0.07]) {
      const p = new THREE.Mesh(abGeo, armor);
      p.position.set(0.215 - r * 0.004, 0.2 + r * 0.125, z);
      torso.add(p);
    }

  // chest: under-suit + front armour shell + core emblem
  ball([0, 0.86, 0], 1, suit, torso, [0.3, 0.38, 0.4]);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 22, Math.PI / 2, Math.PI, 0.2, 2.2), armorDS);
  shell.position.set(0.02, 0.88, 0);
  shell.scale.set(0.33, 0.41, 0.44);
  torso.add(shell);
  rbox([0.03, 0.48, 0.025], 0.01, trim, torso, [0.345, 0.86, 0]); // sternum split
  [-1, 1].forEach((s) => {
    rbox([0.03, 0.035, 0.2], 0.01, glow, torso, [0.305, 0.62, s * 0.12], [s * 0.55, 0, 0]); // lower chevrons
    rbox([0.025, 0.3, 0.03], 0.01, red, torso, [0.25, 0.92, s * 0.3], [0, 0, -0.15]); // side stripes
  });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.02, 6), glow);
  core.rotation.z = Math.PI / 2;
  core.position.set(0.352, 0.98, 0);
  torso.add(core);
  ring([0.352, 0.98, 0], [1, 0, 0], 0.08, 0.014, trim, torso);

  // collar + neck
  ring([0.01, 1.2, 0], [0, 1, 0], 0.15, 0.05, armor, torso);
  limb([0.02, 1.15, 0], [0.04, 1.5, 0], 0.105, 0.09, suit, torso, 0.01);

  // back power unit with glowing vents (cape hangs over it)
  rbox([0.18, 0.5, 0.44], 0.05, trim, torso, [-0.3, 0.82, 0]);
  for (let k = 0; k < 3; k++) rbox([0.012, 0.025, 0.28], 0.008, glow, torso, [-0.395, 0.7 + k * 0.1, 0]);

  // belt with buckle and pouches
  const belt = ring([0, 0.1, 0], [0, 1, 0], 0.285, 0.045, red, torso);
  belt.scale.set(0.95, 1.18, 1);
  rbox([0.05, 0.11, 0.16], 0.02, armor, torso, [0.285, 0.1, 0]);
  rbox([0.015, 0.04, 0.08], 0.006, glow, torso, [0.31, 0.1, 0]);
  [-1, 1].forEach((s) => {
    rbox([0.13, 0.13, 0.08], 0.025, trim, torso, [0.02, 0.06, s * 0.37]);
    rbox([0.05, 0.22, 0.17], 0.02, armor, torso, [0.17, -0.12, s * 0.17], [s * 0.15, 0, 0.12]); // hip tassets
  });

  // legs (front leg knee-up at +z, back leg kneeling at -z)
  const legs = [
    { H: [-0.02, 1.0, 0.17], K: [0.62, 1.1, 0.19], A: [0.64, 0.25, 0.2], front: true },
    { H: [-0.1, 0.98, -0.17], K: [-0.36, 0.2, -0.19], A: [-1.0, 0.18, -0.2], front: false },
  ];
  legs.forEach(({ H, K, A, front }) => {
    limb(H, K, 0.19, 0.145, suit, hero, 0.035); // thigh
    limb(lerp3(H, K, 0.28), lerp3(H, K, 0.82), 0.2, 0.162, armor, hero, 0.03); // thigh plate
    ball(K, 0.15, suit, hero); // knee
    const capOff = front ? [0.1, 0.03, 0] : [0.03, -0.09, 0];
    ball(v3(K).add(v3(capOff)), 1, armor, hero, [0.11, 0.13, 0.12]); // knee cap
    ball(v3(K).add(v3(capOff).multiplyScalar(1.9)), 0.025, glow, hero);
    limb(K, A, 0.14, 0.092, suit, hero, 0.032); // shin + calf
    limb(lerp3(K, A, 0.14), lerp3(K, A, 0.8), 0.15, 0.108, armor, hero, 0.024); // greave
    ring(lerp3(K, A, 0.86), v3(A).sub(v3(K)), 0.098, 0.016, glow, hero); // ankle seam
    if (front) {
      const mid = lerp3(K, A, 0.47);
      rbox([0.02, 0.38, 0.03], 0.008, red, hero, [mid.x + 0.15, mid.y, mid.z]); // greave stripe
    }
  });
  // front boot (flat on the ground, toe forward)
  rbox([0.54, 0.07, 0.25], 0.03, trim, hero, [0.78, 0.035, 0.2]);
  rbox([0.34, 0.18, 0.23], 0.05, armor, hero, [0.69, 0.155, 0.2]);
  rbox([0.17, 0.13, 0.235], 0.05, armor, hero, [0.92, 0.1, 0.2]);
  rbox([0.3, 0.022, 0.24], 0.008, red, hero, [0.74, 0.09, 0.2]);
  // back boot (instep on the ground, sole facing up)
  rbox([0.42, 0.15, 0.22], 0.05, armor, hero, [-1.18, 0.1, -0.2], [0, 0, -0.06]);
  rbox([0.48, 0.06, 0.24], 0.025, trim, hero, [-1.21, 0.2, -0.2], [0, 0, -0.06]);

  // arms gripping the back of the shield
  const S1 = T(0.03, 1.12, 0.36), S2 = T(0.03, 1.12, -0.36);
  const arms = [
    { S: S1, E: [0.95, 1.7, 0.44], W: [1.5, 1.95, 0.18] },
    { S: S2, E: [0.98, 1.5, -0.2], W: [1.52, 1.32, 0.04] },
  ];
  const fingerGeo = new THREE.CapsuleGeometry(0.017, 0.05, 4, 8);
  const palmGeo = new RoundedBoxGeometry(0.1, 0.12, 0.055, 2, 0.02);
  arms.forEach(({ S, E, W }) => {
    limb(S, E, 0.115, 0.088, suit, hero, 0.03); // upper arm (bicep)
    limb(lerp3(S, E, 0.3), lerp3(S, E, 0.78), 0.12, 0.1, armor, hero, 0.02); // arm plate
    ball(E, 0.093, suit, hero);
    ball(E, 1, armor, hero, [0.075, 0.075, 0.075]).position.add(v3(E).sub(v3(S)).normalize().multiplyScalar(0.03)); // elbow cop
    limb(E, W, 0.088, 0.068, suit, hero, 0.018); // forearm
    limb(lerp3(E, W, 0.3), lerp3(E, W, 0.97), 0.1, 0.08, armor, hero, 0.012); // gauntlet
    ring(lerp3(E, W, 0.98), v3(W).sub(v3(E)), 0.075, 0.012, glow, hero); // wrist seam

    // hand: palm + curled fingers + thumb, oriented along the forearm
    const hand = new THREE.Group();
    hand.position.copy(v3(W));
    hand.quaternion.setFromUnitVectors(UP, v3(W).sub(v3(E)).normalize());
    hero.add(hand);
    const palm = new THREE.Mesh(palmGeo, suit);
    palm.position.y = 0.06;
    hand.add(palm);
    for (let f = 0; f < 4; f++) {
      const fg = new THREE.Mesh(fingerGeo, armor);
      fg.position.set(-0.036 + f * 0.024, 0.135, 0.014);
      fg.rotation.x = 0.95;
      hand.add(fg);
    }
    const thumb = new THREE.Mesh(fingerGeo, armor);
    thumb.position.set(0.055, 0.07, 0.025);
    thumb.rotation.set(0.5, 0, -0.7);
    hand.add(thumb);
  });

  // layered shoulder pauldrons
  const capGeo = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2.1);
  [S1, S2].forEach((S, i) => {
    const side = i === 0 ? 1 : -1;
    const p = new THREE.Group();
    p.position.copy(S);
    p.rotation.set(side * 0.35, 0, LEAN);
    hero.add(p);
    const big = new THREE.Mesh(capGeo, armorDS);
    big.scale.set(0.2, 0.17, 0.21);
    big.position.y = 0.02;
    const mid = new THREE.Mesh(capGeo, armorDS);
    mid.scale.set(0.18, 0.13, 0.19);
    mid.position.set(0, -0.07, side * 0.035);
    const low = new THREE.Mesh(capGeo, armorDS);
    low.scale.set(0.16, 0.1, 0.17);
    low.position.set(0, -0.14, side * 0.06);
    p.add(big, mid, low);
    const edge = ring([0, 0.02, 0], [0, 1, 0], 0.205, 0.012, glow, p);
    edge.scale.set(0.98, 1.02, 1);
  });

  // cape clasps
  [0.3, -0.3].forEach((z) => ball(T(0.12, 1.16, z), 0.045, glow, hero));

  // helmet
  const head = new THREE.Group();
  head.position.copy(T(0.04, 1.72, 0));
  hero.add(head);
  ball([0, 0, 0], 0.31, white, head, [1, 1.05, 0.95]);
  const frontArc = [Math.PI / 2 + 0.45, Math.PI - 0.9];
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.318, 40, 12, frontArc[0], frontArc[1], 1.25, 0.48), visorMat);
  visor.scale.set(1, 1.05, 0.95);
  const visorLine = new THREE.Mesh(new THREE.SphereGeometry(0.323, 40, 4, frontArc[0], frontArc[1], 1.47, 0.035), glowDS);
  visorLine.scale.set(1, 1.05, 0.95);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.316, 36, 10, Math.PI / 2 + 0.3, Math.PI - 0.6, 1.8, 0.75), armorDS);
  jaw.scale.set(1, 1.05, 0.95);
  head.add(visor, visorLine, jaw);
  rbox([0.5, 0.06, 0.07], 0.025, red, head, [-0.02, 0.3, 0], [0, 0, 0.25]); // crest
  rbox([0.36, 0.03, 0.03], 0.012, glow, head, [-0.03, 0.335, 0], [0, 0, 0.25]);
  [-1, 1].forEach((s) => {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.07, 28), armor);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(-0.02, -0.02, s * 0.29);
    head.add(pod);
    ring([-0.02, -0.02, s * 0.327], [0, 0, 1], 0.06, 0.011, glow, head);
  });
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.26, 8), trim);
  antenna.position.set(-0.1, 0.12, 0.31);
  antenna.rotation.z = 0.55;
  head.add(antenna);
  ball([-0.17, 0.23, 0.31], 0.02, glow, head);

  // cape: hangs from the shoulders, curved around the back
  const capeGeo = new THREE.PlaneGeometry(1.1, 1.75, 12, 18);
  const capeX = Float32Array.from(capeGeo.attributes.position.array.filter((_, i) => i % 3 === 0));
  const capeY = Float32Array.from(capeGeo.attributes.position.array.filter((_, i) => i % 3 === 1));
  const capeHolder = new THREE.Group();
  capeHolder.position.copy(T(-0.26, 1.1, 0));
  capeHolder.rotation.z = -0.22;
  hero.add(capeHolder);
  const cape = new THREE.Mesh(capeGeo, new THREE.MeshStandardMaterial({ color: 0x8a0909, roughness: 0.85, side: THREE.DoubleSide }));
  cape.position.y = -0.86;
  cape.rotation.y = Math.PI / 2;
  capeHolder.add(cape);
  // cape hem trim
  const hem = rbox([0.02, 0.02, 1.08], 0.008, glow, capeHolder, [0, -1.72, 0]);

  // briefcase (an asset being protected)
  rbox([0.75, 0.5, 0.28], 0.05, red, hero, [-1.7, 0.25, 0.5]);
  rbox([0.77, 0.04, 0.29], 0.015, trim, hero, [-1.7, 0.33, 0.5]);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 8, 16, Math.PI), white);
  handle.position.set(-1.7, 0.52, 0.5);
  hero.add(handle);
  [-0.22, 0.22].forEach((dx) => rbox([0.07, 0.06, 0.02], 0.01, glow, hero, [-1.7 + dx, 0.38, 0.645]));

  /* ---------- shield ---------- */
  const shield = new THREE.Group();
  shield.position.set(1.9, 1.7, 0.2);
  hero.add(shield);
  const rim = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shieldShape(), { depth: 0.14, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.04, bevelSegments: 3, curveSegments: 32 }),
    new THREE.MeshStandardMaterial({ color: 0xcfcfcf, metalness: 0.9, roughness: 0.25, envMap: env, envMapIntensity: 0.7 })
  );
  shield.add(rim);
  const border = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shieldShape(), { depth: 0.05, bevelEnabled: false, curveSegments: 32 }),
    new THREE.MeshStandardMaterial({ color: 0xb00e0e, metalness: 0.5, roughness: 0.4, envMap: env, envMapIntensity: 0.5 })
  );
  border.scale.set(0.9, 0.9, 1);
  border.position.z = 0.18;
  shield.add(border);
  const faceGeo = new THREE.ShapeGeometry(shieldShape(), 32);
  const uv = faceGeo.attributes.uv, pos = faceGeo.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + 1) / 2, (pos.getY(i) + 1.4) / 2.6);
  const tex = shieldFace(name);
  const face = new THREE.Mesh(
    faceGeo,
    new THREE.MeshStandardMaterial({ color: 0x111111, map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.75 })
  );
  face.scale.setScalar(0.8);
  face.position.z = 0.235;
  shield.add(face);
  [[-0.84, 1.0], [0.84, 1.0], [0, -1.12]].forEach(([x, y]) => {
    const rv = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), white);
    rv.position.set(x, y, 0.24);
    shield.add(rv);
  });
  // back strap + grip bar the hands hold
  rbox([1.3, 0.08, 0.05], 0.02, trim, shield, [0, 0.15, -0.06]);
  rbox([0.08, 1.1, 0.05], 0.02, trim, shield, [0, 0, -0.06]);

  hero.traverse((m) => {
    if (m.isMesh && m.material !== glow && m.material !== glowDS) m.castShadow = true;
  });

  /* ---------- protected assets behind the guardian ---------- */
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, metalness: 0.7, roughness: 0.35, envMap: env, envMapIntensity: 0.4, transparent: true, opacity: 0.9 });
  const anchor = new THREE.Vector3(-3.6, -0.5, -0.5); // where data links meet the guardian
  const panels = [], links = [];
  PANELS.forEach(([title, status, x, y, z, ry], i) => {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = ry;
    group.scale.setScalar(PANEL_SCALE);
    scene.add(group);
    const W = 3.6, H = 2.4;

    const faceMat = new THREE.MeshBasicMaterial({ map: panelTexture(title, status, panelBodies[title]), transparent: true, opacity: 0.88, depthWrite: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(W, H), faceMat);
    screen.position.z = 0.051;
    const slab = new THREE.Mesh(new RoundedBoxGeometry(W + 0.12, H + 0.12, 0.1, 2, 0.03), slabMat);
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.6 });
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(W + 0.16, H + 0.16, 0.12)), edgeMat);
    group.add(slab, screen, edges);
    // status light bar on top, side ports, holographic mount beam
    const bar = new THREE.Mesh(new THREE.BoxGeometry(W * 0.32, 0.035, 0.11), glow);
    bar.position.set(-W * 0.3, H / 2 + 0.07, 0);
    group.add(bar);
    for (let k = 0; k < 3; k++) {
      const port = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.08), k === 0 ? glow : trim);
      port.position.set(W / 2 + 0.08, H / 2 - 0.3 - k * 0.2, 0);
      group.add(port);
    }
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.01, 20, 6),
      new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.18, depthWrite: false })
    );
    beam.position.y = -H / 2 - 10;
    group.add(beam);
    panels.push({ group, faceMat, edgeMat, y, s: i * 1.7 });

    // data link: curved line from the panel to the guardian, with a pulse travelling along it
    const start = new THREE.Vector3(x, y - (H / 2) * PANEL_SCALE, z);
    const mid = start.clone().lerp(anchor, 0.5).add(new THREE.Vector3(0, -1.2, 1));
    const curve = new THREE.QuadraticBezierCurve3(start, mid, anchor);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getPoints(40)),
      new THREE.LineBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.22 })
    );
    scene.add(line);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), new THREE.MeshBasicMaterial({ color: 0xff4040, transparent: true }));
    scene.add(dot);
    links.push({ curve, dot, off: i * 0.21 });
  });

  // floating data shards: bars and wireframe cubes
  const blocks = [];
  const barGeo = new THREE.BoxGeometry(0.5, 0.16, 0.04);
  const cubeGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  const cubeEdges = new THREE.EdgesGeometry(cubeGeo);
  for (let i = 0; i < 60; i++) {
    const isCube = i % 3 === 0;
    const accent = i % 5 === 0;
    const m = new THREE.Mesh(
      isCube ? cubeGeo : barGeo,
      new THREE.MeshBasicMaterial({ color: accent ? 0xe01212 : 0x5c5c5c, transparent: true, opacity: 0.4, depthWrite: false })
    );
    if (isCube) {
      m.add(new THREE.LineSegments(cubeEdges, new THREE.LineBasicMaterial({ color: accent ? 0xff4040 : 0xbdbdbd, transparent: true, opacity: 0.6 })));
      m.scale.setScalar(0.6 + Math.random() * 0.9);
      m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    } else {
      m.scale.x = 0.5 + Math.random() * 1.8;
    }
    // spread across the same centred band as the panels
    m.position.set(-13 + Math.random() * 23, -2 + Math.random() * 8, -3.5 - Math.random() * 10);
    m.userData = { s: Math.random() * 6, y: m.position.y, spin: isCube ? 0.2 + Math.random() * 0.5 : 0 };
    scene.add(m);
    blocks.push(m);
  }

  // floor: grid + a shadow catcher
  const floor = new THREE.GridHelper(50, 50, 0x5a0000, 0x161616);
  floor.position.y = -2.4;
  scene.add(floor);
  const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.55 }));
  shadowFloor.rotation.x = -Math.PI / 2;
  shadowFloor.position.y = -2.395;
  shadowFloor.receiveShadow = true;
  scene.add(shadowFloor);

  /* ---------- arrows ---------- */
  const arrows = [], sparks = [], rings = [];
  const shaftGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.3, 6);
  shaftGeo.rotateX(Math.PI / 2);
  const tipGeo = new THREE.ConeGeometry(0.09, 0.28, 8);
  tipGeo.rotateX(Math.PI / 2);
  tipGeo.translate(0, 0, 0.78);
  const arrowMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x555555, roughness: 0.4 });
  const sparkGeo = new THREE.SphereGeometry(0.04, 6, 6);
  const ringGeo = new THREE.RingGeometry(0.05, 0.1, 32);
  const sp = new THREE.Vector3(), nrm = new THREE.Vector3(), q = new THREE.Quaternion();
  const readShield = () => {
    shield.getWorldPosition(sp);
    shield.getWorldQuaternion(q);
    nrm.set(0, 0, 1).applyQuaternion(q);
  };

  function spawnArrow() {
    readShield();
    const a = new THREE.Group();
    a.add(new THREE.Mesh(shaftGeo, arrowMat), new THREE.Mesh(tipGeo, arrowMat));
    a.position.set(8 + Math.random() * 8, 5 + Math.random() * 5, Math.random() * 4 - 1);
    const aim = sp.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.8, (Math.random() - 0.5) * 2.4, 0));
    a.userData.vel = aim.sub(a.position).normalize().multiplyScalar(0.4 + Math.random() * 0.25);
    a.userData.prev = a.position.clone().sub(sp).dot(nrm);
    a.userData.hit = false;
    a.userData.life = 1;
    a.lookAt(a.position.clone().add(a.userData.vel));
    scene.add(a);
    arrows.push(a);
  }

  function impactFx(p) {
    for (let i = 0; i < 10; i++) {
      const s = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffffff : 0xff2a2a, transparent: true }));
      s.position.copy(p);
      s.userData.v = new THREE.Vector3(Math.random() * 0.2, (Math.random() - 0.3) * 0.22, Math.random() * 0.15);
      s.userData.life = 1;
      scene.add(s);
      sparks.push(s);
    }
    const r = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, side: THREE.DoubleSide }));
    const l = shield.worldToLocal(p.clone());
    r.position.set(l.x, l.y, 0.26);
    r.userData.life = 1;
    shield.add(r);
    rings.push(r);
    shieldGlow.position.copy(p);
  }

  /* ---------- interaction ---------- */
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  const onMove = (e) => {
    const r = el.getBoundingClientRect();
    mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    mouse.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
  };
  const onTouch = (e) => e.touches[0] && onMove(e.touches[0]);
  const onClick = () => { for (let i = 0; i < 4; i++) spawnArrow(); };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("touchmove", onTouch, { passive: true });
  el.addEventListener("click", onClick);

  const resize = () => {
    const w = el.clientWidth, h = el.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.userData.z = w / h < 0.8 ? 14 : 9.5;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(el);

  /* ---------- loop ---------- */
  let raf, nextSpawn = 0, impact = 0;
  const t0 = performance.now();
  const tick = () => {
    raf = requestAnimationFrame(tick);
    const t = (performance.now() - t0) / 1000;
    mouse.sx += (mouse.x - mouse.sx) * 0.06;
    mouse.sy += (mouse.y - mouse.sy) * 0.06;

    camera.position.set(-0.5 + mouse.sx * 1.4, 0.8 + mouse.sy * 0.7, camera.userData.z);
    camera.lookAt(-0.8, 0.3, 0);

    shield.rotation.set(-mouse.sy * 0.25, 0.9 + mouse.sx * 0.35, -0.18);
    shield.position.x = 1.9 - impact * 0.1;
    head.rotation.y = -mouse.sx * 0.3;
    head.rotation.z = mouse.sy * 0.2;
    torso.rotation.z = LEAN + Math.sin(t * 1.6) * 0.012 - impact * 0.02; // breathing + recoil

    const cp = capeGeo.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const k = 1 - (capeY[i] + 0.875) / 1.75; // 0 at shoulders, 1 at hem
      const curl = -0.17 * (1 - (capeX[i] / 0.55) ** 2); // wraps around the back
      cp.setZ(i, curl + Math.sin(t * 2.2 + capeY[i] * 3 + capeX[i]) * 0.09 * k + impact * 0.1 * k);
    }
    cp.needsUpdate = true;
    capeGeo.computeVertexNormals();
    hem.position.x = Math.sin(t * 2.2 - 2.6) * 0.06;

    panels.forEach((p) => {
      p.group.position.y = p.y + Math.sin(t * 0.8 + p.s) * 0.08;
      p.faceMat.opacity = 0.84 + impact * 0.16;
      p.edgeMat.opacity = 0.45 + 0.25 * Math.sin(t * 2 + p.s) + impact * 0.3;
    });
    links.forEach((l) => {
      const k = (t * 0.3 + l.off) % 1;
      l.dot.position.copy(l.curve.getPoint(k));
      l.dot.material.opacity = Math.sin(k * Math.PI);
    });
    blocks.forEach((b) => {
      b.material.opacity = 0.28 + 0.22 * Math.sin(t * 1.5 + b.userData.s);
      b.position.y = b.userData.y + Math.sin(t * 0.6 + b.userData.s) * 0.12;
      if (b.userData.spin) b.rotation.y += b.userData.spin * 0.01;
    });

    // steady stream: one arrow every ARROW_INTERVAL seconds
    if (t - nextSpawn > 2) nextSpawn = t;
    while (t >= nextSpawn) { spawnArrow(); nextSpawn += ARROW_INTERVAL; }

    readShield();
    for (let i = arrows.length - 1; i >= 0; i--) {
      const a = arrows[i], u = a.userData;
      if (!u.hit) {
        a.position.add(u.vel);
        const d = a.position.clone().sub(sp);
        const along = d.dot(nrm);
        const lat = d.addScaledVector(nrm, -along).length();
        if (u.prev > 0 && along <= 0.2 && lat < 2.0) {
          u.hit = true;
          impactFx(a.position);
          impact = 1;
          u.vel.reflect(nrm).multiplyScalar(0.3);
          u.spin = new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(0.3);
        }
        u.prev = along;
        if (a.position.y < -2.4 || a.position.x < -18) u.life = 0;
      } else {
        u.vel.y -= 0.006;
        a.position.add(u.vel);
        a.rotation.x += u.spin.x;
        a.rotation.y += u.spin.y;
        u.life -= 0.02;
        a.scale.setScalar(Math.max(u.life, 0.001));
        if (a.position.y < -2.4) u.life = 0;
      }
      if (u.life <= 0) { scene.remove(a); arrows.splice(i, 1); }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.position.add(s.userData.v);
      s.userData.life -= 0.04;
      s.material.opacity = s.userData.life;
      if (s.userData.life <= 0) { s.material.dispose(); scene.remove(s); sparks.splice(i, 1); }
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.userData.life -= 0.05;
      r.scale.setScalar(1 + (1 - r.userData.life) * 9);
      r.material.opacity = r.userData.life;
      if (r.userData.life <= 0) { r.material.dispose(); shield.remove(r); rings.splice(i, 1); }
    }
    impact *= 0.88;
    shieldGlow.intensity = impact * 12;
    renderer.render(scene, camera);
  };
  tick();

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("touchmove", onTouch);
    el.removeEventListener("click", onClick);
    scene.traverse((o) => {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      mats.forEach((m) => { m.map?.dispose(); m.dispose(); });
    });
    tex.dispose();
    env.dispose();
    pmrem.dispose();
    renderer.dispose();
    el.removeChild(renderer.domElement);
  };
}
