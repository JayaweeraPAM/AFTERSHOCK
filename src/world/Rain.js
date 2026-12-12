import * as THREE from 'three';

// GPU rain: thin streaks animated entirely in the vertex shader. Streaks are anchored in world
// space (wrapped in a box around the camera) so they don't slide when the camera moves.
export class Rain {
  constructor(scene, count = 9000) {
    const seeds = new Float32Array(count * 2 * 3);
    const tails = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const sx = Math.random();
      const sy = Math.random();
      const sz = Math.random();
      for (let k = 0; k < 2; k++) {
        const j = i * 2 + k;
        seeds[j * 3] = sx;
        seeds[j * 3 + 1] = sy;
        seeds[j * 3 + 2] = sz;
        tails[j] = k;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 2 * 3), 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 3));
    geo.setAttribute('tail', new THREE.BufferAttribute(tails, 1));
    this.uniforms = {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uBox: { value: new THREE.Vector3(46, 26, 46) },
      uSpeed: { value: 24 },
      uWind: { value: new THREE.Vector2(3.0, 1.2) },
      uLen: { value: 0.95 },
      uColor: { value: new THREE.Color(0.6, 0.65, 0.85) },
      uIntensity: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 seed;
        attribute float tail;
        uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform float uSpeed; uniform vec2 uWind; uniform float uLen;
        varying float vA;
        void main() {
          vec3 vel = vec3(uWind.x, -uSpeed * (0.85 + seed.x * 0.3), uWind.y);
          float t = uTime;
          vec3 p;
          p.x = uCam.x + mod(seed.x * uBox.x + uWind.x * t - uCam.x, uBox.x) - uBox.x * 0.5;
          p.z = uCam.z + mod(seed.z * uBox.z + uWind.y * t - uCam.z, uBox.z) - uBox.z * 0.5;
          p.y = uCam.y - uBox.y * 0.4 + mod(seed.y * uBox.y + vel.y * t, uBox.y);
          p -= normalize(vel) * uLen * tail;
          float d = length(p.xz - uCam.xz);
          vA = (1.0 - tail * 0.85) * smoothstep(uBox.x * 0.5, uBox.x * 0.2, d) * smoothstep(0.0, 2.0, p.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uIntensity;
        varying float vA;
        void main() { gl_FragColor = vec4(uColor, vA * uIntensity * 0.4); }`,
    });
    this.mesh = new THREE.LineSegments(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  // fraction of streaks drawn (lower on weak GPUs)
  setDensity(f) {
    this.mesh.geometry.setDrawRange(0, Math.floor(this.mesh.geometry.attributes.seed.count * f / 2) * 2);
  }

  update(dt, camera, intensity, night) {
    const u = this.uniforms;
    u.uTime.value += dt;
    u.uCam.value.copy(camera.position);
    u.uIntensity.value = intensity;
    u.uColor.value.setRGB(0.55 + 0.25 * (1 - night), 0.6 + 0.25 * (1 - night), 0.85);
    this.mesh.visible = intensity > 0.01;
  }
}
