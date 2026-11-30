// Landing page: interactive 3D guardian deflecting attacks, with nav and CTAs on top.
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const NAME = "SentinalZero"; // change the shield name here
const ARROW_INTERVAL = 0.5; // seconds between arrows

/* ---------- canvas textures ---------- */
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
  g.fillStyle = "#e01212";
  g.beginPath(); g.arc(256, 146, 8, 0, Math.PI * 2); g.fill();
  // name
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "800 72px 'Trebuchet MS', Arial, sans-serif";
  g.fillText(text, 256, 260, 430);
  g.fillStyle = "#e01212";
  g.fillRect(96, 312, 320, 5);
  g.fillStyle = "#fff";
  g.font = "600 24px 'Trebuchet MS', Arial, sans-serif";
  if ("letterSpacing" in g) g.letterSpacing = "3px";
  g.fillText("CODE  COMPANY  FINANCE", 256, 350, 420);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function panelTexture(title, body) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 340;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(8,8,8,.9)";
  g.fillRect(0, 0, 512, 340);
  g.strokeStyle = "#e01212";
  g.lineWidth = 4;
  g.strokeRect(4, 4, 504, 332);
  g.fillStyle = "#e01212";
  g.beginPath(); g.arc(36, 40, 9, 0, Math.PI * 2); g.fill();
  g.fillStyle = "#fff";
  g.font = "700 34px 'Trebuchet MS', Arial, sans-serif";
  g.textBaseline = "middle";
  g.fillText(title, 58, 41);
  g.fillStyle = "rgba(255,255,255,.2)";
  g.fillRect(24, 72, 464, 2);
  body(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const bodies = {
  CODE: (g) => {
    const ind = [0, 1, 1, 2, 2, 1, 2, 1, 0];
    ind.forEach((n, i) => {
      g.fillStyle = i % 4 === 0 ? "#e01212" : i % 2 ? "#8a8a8a" : "#e8e8e8";
      g.fillRect(36 + n * 30, 96 + i * 26, 70 + Math.random() * 200, 12);
    });
  },
  COMPANY: (g) => {
    const pts = [[256, 130], [100, 250], [256, 250], [412, 250]];
    g.strokeStyle = "#8a8a8a";
    g.lineWidth = 3;
    pts.slice(1).forEach(([x, y]) => { g.beginPath(); g.moveTo(256, 130); g.lineTo(x, y); g.stroke(); });
    pts.forEach(([x, y], i) => {
      g.fillStyle = i === 0 ? "#e01212" : "#0b0b0b";
      g.strokeStyle = "#fff";
      g.lineWidth = 5;
      g.beginPath(); g.arc(x, y, 30, 0, Math.PI * 2); g.fill(); g.stroke();
    });
  },
  FINANCE: (g) => {
    [60, 95, 80, 135, 118, 175].forEach((h, i) => {
      g.fillStyle = i === 5 ? "#e01212" : "#e8e8e8";
      g.fillRect(40 + i * 62, 315 - h, 40, h);
    });
    g.fillStyle = "#e01212";
    g.font = "800 90px Arial";
    g.textAlign = "center";
    g.fillText("$", 440, 150);
  },
};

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
function bone(a, b, r, mat, parent) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(A.distanceTo(B) - 2 * r, 0.01), 6, 12), mat);
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, B.clone().sub(A).normalize());
  parent.add(m);
  return m;
}

export default function Home() {
  const mount = useRef(null);

  useEffect(() => {
    const el = mount.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 1);
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    const sun = new THREE.DirectionalLight(0xffffff, 0.7);
    sun.position.set(3, 6, 5);
    scene.add(sun);
    const redRim = new THREE.PointLight(0xff1e1e, 18, 30);
    redRim.position.set(-7, 3, -3);
    scene.add(redRim);

    /* ---------- materials ---------- */
    const suit = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.75 });
    const armor = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.7, roughness: 0.35, envMap: env, envMapIntensity: 0.5 });
    const white = new THREE.MeshStandardMaterial({ color: 0xdcdcdc, roughness: 0.4, metalness: 0.2, envMap: env, envMapIntensity: 0.4 });
    const red = new THREE.MeshStandardMaterial({ color: 0xc40f0f, roughness: 0.55 });
    const glow = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x050505, metalness: 0.9, roughness: 0.15, envMap: env, envMapIntensity: 0.6 });

    /* ---------- guardian (kneeling, faces right) ---------- */
    const hero = new THREE.Group();
    hero.position.set(-3.2, -2.4, 0);
    hero.scale.setScalar(1.35);
    scene.add(hero);

    // legs
    bone([-0.35, 0.17, 0], [-1.05, 0.15, 0], 0.15, suit, hero);   // back shin
    bone([-0.1, 1.0, 0], [-0.35, 0.2, 0], 0.19, suit, hero);      // back thigh
    bone([-0.05, 1.05, 0], [0.6, 1.1, 0], 0.2, suit, hero);       // front thigh
    bone([0.6, 1.1, 0], [0.64, 0.22, 0], 0.16, suit, hero);       // front shin
    [[0.8, 0.09], [-1.15, 0.1]].forEach(([x, y]) => {
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.17, 0.26), armor);
      boot.position.set(x, y, 0);
      hero.add(boot);
    });
    [[0.62, 1.1], [-0.35, 0.18]].forEach(([x, y]) => {           // knee guards
      const k = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 16), armor);
      k.position.set(x + 0.03, y, 0.04);
      hero.add(k);
    });

    // torso, chest plate, shoulders, belt
    bone([-0.05, 1.05, 0], [0.4, 2.0, 0], 0.33, suit, hero);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), armor);
    chest.scale.set(0.34, 0.46, 0.4);
    chest.position.set(0.32, 1.85, 0);
    chest.rotation.z = -0.4;
    hero.add(chest);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.8), red);
    stripe.position.set(0.42, 1.85, 0);
    stripe.rotation.z = -0.4;
    hero.add(stripe);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.12, 16), red);
    belt.position.set(0.02, 1.2, 0);
    belt.rotation.z = -0.4;
    hero.add(belt);
    [0.28, -0.28].forEach((z) => {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 16), armor);
      p.scale.set(1, 0.8, 1);
      p.position.set(0.42, 2.12, z);
      hero.add(p);
    });

    // arms gripping the back of the shield
    const arms = [
      [[0.42, 2.1, 0.28], [0.95, 1.72, 0.34], [1.55, 1.98, 0.12]],
      [[0.42, 2.05, -0.28], [0.95, 1.55, -0.12], [1.6, 1.3, 0.08]],
    ];
    arms.forEach(([s, e, h]) => {
      bone(s, e, 0.1, suit, hero);
      bone(e, h, 0.085, armor, hero);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 12), red);
      hand.position.set(...h);
      hero.add(hand);
    });

    // neck + helmet
    bone([0.4, 2.1, 0], [0.55, 2.38, 0], 0.11, suit, hero);
    const head = new THREE.Group();
    head.position.set(0.62, 2.62, 0);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.31, 28, 28), white);
    helmet.scale.set(1, 1.05, 0.95);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.42), visorMat);
    visor.position.set(0.22, 0.02, 0);
    visor.rotation.z = 0.08;
    const visorLine = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.36), glow);
    visorLine.position.set(0.3, 0.02, 0);
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.07), red);
    crest.position.set(-0.02, 0.3, 0);
    crest.rotation.z = 0.25;
    head.add(helmet, visor, visorLine, crest);
    hero.add(head);

    // cape
    const capeGeo = new THREE.PlaneGeometry(1.0, 1.7, 6, 10);
    const capeY = Float32Array.from(capeGeo.attributes.position.array.filter((_, i) => i % 3 === 1));
    const cape = new THREE.Mesh(capeGeo, new THREE.MeshStandardMaterial({ color: 0x8a0909, roughness: 0.8, side: THREE.DoubleSide }));
    cape.position.set(-0.3, 1.45, 0);
    cape.rotation.set(0, Math.PI / 2, 0.12);
    hero.add(cape);

    // briefcase
    const bc = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.5, 0.28), red);
    bc.position.set(-1.7, 0.25, 0.5);
    hero.add(bc);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 8, 16, Math.PI), white);
    handle.position.set(-1.7, 0.52, 0.5);
    hero.add(handle);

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
    const tex = shieldFace(NAME);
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

    /* ---------- protected assets behind the guardian ---------- */
    const panels = [];
    [["CODE", -9.4, 0.2, -4.5], ["COMPANY", -5.8, 3.0, -6], ["FINANCE", -2.0, 0.7, -5.5]].forEach(([name, x, y, z], i) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(3.6, 2.4),
        new THREE.MeshBasicMaterial({ map: panelTexture(name, bodies[name]), transparent: true, opacity: 0.8, depthWrite: false })
      );
      m.position.set(x, y, z);
      m.rotation.y = 0.18;
      m.userData = { y, s: i * 2 };
      scene.add(m);
      panels.push(m);
    });
    const blocks = [];
    const blockGeo = new THREE.BoxGeometry(0.5, 0.16, 0.04);
    for (let i = 0; i < 45; i++) {
      const m = new THREE.Mesh(blockGeo, new THREE.MeshBasicMaterial({ color: i % 5 === 0 ? 0xe01212 : 0x666666, transparent: true, opacity: 0.5 }));
      m.scale.x = 0.5 + Math.random() * 1.8;
      m.position.set(-15 + Math.random() * 15, -2 + Math.random() * 8, -4 - Math.random() * 9);
      m.userData.s = Math.random() * 6;
      scene.add(m);
      blocks.push(m);
    }
    const floor = new THREE.GridHelper(50, 50, 0x5a0000, 0x161616);
    floor.position.y = -2.4;
    scene.add(floor);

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

      const cp = capeGeo.attributes.position;
      for (let i = 0; i < cp.count; i++) {
        const k = 1 - (capeY[i] + 0.85) / 1.7; // 0 at shoulders, 1 at hem
        cp.setZ(i, Math.sin(t * 2.2 + capeY[i] * 3) * 0.09 * k + impact * 0.1 * k);
      }
      cp.needsUpdate = true;

      panels.forEach((p) => {
        p.position.y = p.userData.y + Math.sin(t * 0.8 + p.userData.s) * 0.08;
        p.material.opacity = 0.72 + impact * 0.28;
      });
      blocks.forEach((b) => (b.material.opacity = 0.3 + 0.25 * Math.sin(t * 1.5 + b.userData.s)));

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
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("touchmove", onTouch);
      el.removeEventListener("click", onClick);
      pmrem.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <section className="relative h-screen w-full overflow-hidden bg-black text-white">
      <div ref={mount} className="absolute inset-0 cursor-crosshair" />

      {/* soft spotlight from the top */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[60vh] bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.10),transparent_60%)]" />
      {/* fade at the bottom so the stats stay readable */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-linear-to-t from-black via-black/70 to-transparent" />

      {/* overlay: only the interactive bits take pointer events, so the canvas stays clickable */}
      <div className="pointer-events-none absolute inset-0 flex flex-col">
        <Nav />

        <div className="flex flex-col items-center px-6 pt-10 text-center sm:pt-14">
          <span className="rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 text-xs font-medium tracking-wide text-red-300">
            Early-warning cybersecurity for fintech &amp; crypto
          </span>
          <h1 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-6xl">
            Every commit and every asset, <span className="text-red-500">defended.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-sm text-white/70 sm:text-base">
            {NAME} watches GitHub, X, Reddit and security blogs for attacks on your dependencies, and warns you
            before the official advisories do.
          </p>
          <div className="pointer-events-auto mt-7 flex flex-wrap justify-center gap-3">
            <Link
              to="/dashboard"
              className="rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold shadow-lg shadow-red-600/30 transition hover:bg-red-500"
            >
              Scan my app
            </Link>
            <Link
              to="/dashboard"
              className="rounded-full border border-white/20 bg-white/5 px-6 py-2.5 text-sm font-semibold backdrop-blur transition hover:bg-white/10"
            >
              Watch the chalk/debug replay
            </Link>
          </div>
          <p className="mt-4 text-xs text-white/40">Move your cursor to steer the shield. Click anywhere to fire a volley.</p>
        </div>

        <div className="mt-auto grid grid-cols-3 gap-4 px-6 pb-8 text-center sm:mx-auto sm:max-w-3xl sm:gap-12">
          <Stat value="2.3 days" label="earlier than official advisories" />
          <Stat value="5 AI agents" label="verify every alert" />
          <Stat value="Hash-chained" label="tamper-evident audit log" />
        </div>
      </div>
    </section>
  );
}

function Nav() {
  return (
    <nav className="pointer-events-auto mx-auto mt-5 flex w-[min(92%,72rem)] items-center gap-6 rounded-full border border-white/10 bg-white/10 px-5 py-2.5 backdrop-blur-md">
      <Link to="/" className="flex items-center gap-2 font-bold">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-red-600">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="white" strokeWidth="2.2">
            <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z" />
            <path d="M8 12h2l1.5-3 2 6 1.5-3h1" />
          </svg>
        </span>
        <span>
          sentinal<span className="text-red-500">zero</span>
        </span>
      </Link>
      <div className="mx-auto hidden gap-7 text-sm text-white/80 md:flex">
        <a href="#how" className="hover:text-white">How it works</a>
        <Link to="/dashboard" className="hover:text-white">Dashboard</Link>
        <a href="#docs" className="hover:text-white">Docs</a>
        <a href="#about" className="hover:text-white">About</a>
      </div>
      <div className="ml-auto flex gap-2 md:ml-0">
        <Link to="/dashboard" className="rounded-full px-4 py-1.5 text-sm font-semibold text-white/90 hover:text-white">
          Login
        </Link>
        <Link to="/dashboard" className="rounded-full bg-red-600 px-4 py-1.5 text-sm font-semibold hover:bg-red-500">
          Get started
        </Link>
      </div>
    </nav>
  );
}

function Stat({ value, label }) {
  return (
    <div>
      <div className="text-lg font-bold text-red-500 sm:text-2xl">{value}</div>
      <div className="mt-1 text-[11px] text-white/60 sm:text-xs">{label}</div>
    </div>
  );
}