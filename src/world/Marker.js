import * as THREE from 'three';

const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0);
const ringGeo = new THREE.RingGeometry(0.75, 1, 40).rotateX(-Math.PI / 2);
const arrowGeo = new THREE.ConeGeometry(0.45, 0.8, 4).rotateX(Math.PI);

function beamTexture() {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0.9)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}
let beamTex = null;

// Glowing mission marker: translucent light beam, pulsing ground ring and a bobbing arrow.
export class Marker {
  constructor(scene, pos, { color = 0xffd040, radius = 1.6, height = 14, arrow = true } = {}) {
    beamTex ||= beamTexture();
    this.group = new THREE.Group();
    this.group.position.copy(pos);
    this.radius = radius;
    const beamMat = new THREE.MeshBasicMaterial({
      color,
      map: beamTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.beam = new THREE.Mesh(beamGeo, beamMat);
    this.beam.scale.set(radius, height, radius);
    this.ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2), transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.ring.scale.setScalar(radius);
    this.ring.position.y = 0.22;
    this.group.add(this.beam, this.ring);
    if (arrow) {
      this.arrow = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.5) }));
      this.arrow.position.y = 2.6;
      this.group.add(this.arrow);
    }
    this.renderOrder = 3;
    this.beam.renderOrder = this.ring.renderOrder = 3;
    this.time = Math.random() * 6;
    scene.add(this.group);
    this.scene = scene;
  }

  get position() {
    return this.group.position;
  }

  set visible(v) {
    this.group.visible = v;
  }

  // horizontal distance check
  contains(p, extra = 0) {
    const d = Math.hypot(p.x - this.group.position.x, p.z - this.group.position.z);
    return d < this.radius + extra && Math.abs(p.y - this.group.position.y) < 4;
  }

  update(dt) {
    this.time += dt;
    const s = 1 + Math.sin(this.time * 4) * 0.08;
    this.ring.scale.setScalar(this.radius * s);
    if (this.arrow) {
      this.arrow.position.y = 2.6 + Math.sin(this.time * 2.5) * 0.25;
      this.arrow.rotation.y = this.time * 1.5;
    }
  }

  dispose() {
    this.scene.remove(this.group);
  }
}
