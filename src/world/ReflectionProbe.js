import * as THREE from 'three';

// Cube reflection probe that never allocates after construction and can spread its work over frames:
// renders one cube face per step() into a persistent cube target, then pre-filters it (PMREM) into a
// persistent output target. `texture` is the same object for the probe's whole life, so materials that
// use it never need recompiling.
export class ReflectionProbe {
  constructor(renderer, pmrem, { size = 256, near = 0.5, far = 900 } = {}) {
    this.renderer = renderer;
    this.pmrem = pmrem;
    this.cube = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.camera = new THREE.CubeCamera(near, far, this.cube);
    this.out = null;
    this.face = -1;
    this.ready = false;
  }

  get texture() {
    return this.out?.texture || null;
  }

  get busy() {
    return this.face >= 0;
  }

  start(position) {
    this.camera.position.copy(position);
    this.camera.updateMatrixWorld(true);
    this.face = 0;
  }

  // Renders the next face; returns true when the last face was rendered and the PMREM is up to date.
  // before / after: called around the face render (hide / restore objects that shouldn't be captured).
  step(scene, before, after) {
    if (this.face < 0) return false;
    const r = this.renderer;
    const cam = this.camera;
    if (cam.coordinateSystem !== r.coordinateSystem) {
      cam.coordinateSystem = r.coordinateSystem;
      cam.updateCoordinateSystem();
      cam.updateMatrixWorld(true);
    }
    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false; // reuse this frame's shadow map
    before?.();
    try {
      r.setRenderTarget(this.cube, this.face);
      r.render(scene, cam.children[this.face]);
    } finally {
      after?.();
      r.shadowMap.autoUpdate = prevShadow;
    }
    this.face++;
    if (this.face === 6) {
      this.face = -1;
      this.out = this.pmrem.fromCubemap(this.cube.texture, this.out);
      this.ready = true;
    }
    r.setRenderTarget(prevTarget, prevFace, prevMip);
    return this.face === -1;
  }

  // all six faces at once (cheap scenes, e.g. the sky-only environment)
  renderAll(scene, position) {
    this.start(position);
    while (!this.step(scene));
  }
}
