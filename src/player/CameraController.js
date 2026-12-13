import * as THREE from 'three';
import { GROUPS } from '../utils/constants.js';
import { clamp, damp, angleDelta } from '../utils/math.js';

const SENSITIVITY = 0.0025;
const BASE_FOV = 65;

// Third-person orbit camera (on foot) / chase camera (in vehicles), with smoothing,
// wall collision and screen shake.
export class CameraController {
  constructor(camera, input, physics) {
    this.camera = camera;
    this.input = input;
    this.physics = physics;
    this.yaw = Math.PI; // start looking toward +z
    this.pitch = 0.25;
    // on foot: third-person distance (default 5 m; the last mouse-wheel zoom is remembered)
    this.distance = +localStorage.getItem('streetline.camDist') || 5;
    this.vehicleDistance = 8;
    this.minDistance = 1.8;
    this.maxDistance = 9;
    this.target = new THREE.Vector3();
    this.smoothTarget = null;
    this._desired = new THREE.Vector3();
    this._offset = new THREE.Vector3();
    this.currentDistance = this.distance;
    this.idleLook = 10;
    this.shakeAmount = 0;
  }

  shake(amount) {
    this.shakeAmount = Math.min(1.5, this.shakeAmount + amount);
  }

  // weapon recoil: nudge the view up
  kick(amount) {
    this.pitch = clamp(this.pitch - amount, -0.6, 1.3);
  }

  update(dt, focus, vehicle = null, aiming = false) {
    this.shoulder = (this.shoulder || 0) + ((aiming && !vehicle ? 1 : 0) - (this.shoulder || 0)) * damp(10, dt);
    const input = this.input;
    const mouseMoved = input.mouseDX !== 0 || input.mouseDY !== 0;
    this.idleLook = mouseMoved ? 0 : this.idleLook + dt;
    const sens = SENSITIVITY * (vehicle?.spec.tank && (this.sightZoom || this.sightHold) ? 0.35 : 1);
    this.yaw -= input.mouseDX * sens;
    const heroAir = !vehicle && this.heroCam && this.heroCam.mode !== 'ground';
    this.pitch = clamp(this.pitch + input.mouseDY * sens, heroAir ? -1.25 : -0.6, 1.35);

    let wantDist;
    let height;
    if (vehicle) {
      if (input.wheel) this.vehicleDistance = clamp(this.vehicleDistance + Math.sign(input.wheel) * 1, 5, 16);
      const speed = vehicle.speed;
      const tank = !!vehicle.spec.tank;
      wantDist = tank ? this.vehicleDistance + 3.5 : this.vehicleDistance + Math.abs(speed) * 0.06;
      height = tank ? 2.6 : 1.4;
      // phone controller "LOOK" button: look back over the boot
      if (input.analog?.lookBack) {
        const f = vehicle.forward;
        this.yaw = Math.atan2(f.x, f.z);
        this.idleLook = 0.5;
      }
      // auto-align behind the car when the mouse is idle and we're moving
      else if (!tank && this.idleLook > 1.0 && Math.abs(speed) > 2) {
        const f = vehicle.forward;
        const sign = speed < -2 ? -1 : 1;
        const behind = Math.atan2(-f.x * sign, -f.z * sign);
        this.yaw += angleDelta(this.yaw, behind) * damp(3, dt);
        this.pitch += (0.22 - this.pitch) * damp(2, dt);
      }
      const zoom = tank && (this.sightZoom || this.sightHold);
      const fov = zoom ? 22 : BASE_FOV + clamp(Math.abs(speed) - 10, 0, 30) * 0.4;
      this.camera.fov += (fov - this.camera.fov) * damp(3, dt);
    } else {
      if (input.wheel) {
        this.distance = clamp(this.distance + Math.sign(input.wheel) * 0.5, this.minDistance, this.maxDistance);
        localStorage.setItem('streetline.camDist', this.distance);
      }
      wantDist = this.distance + (Math.min(this.distance, 3.2) - this.distance) * this.shoulder;
      if (this.indoor) wantDist = Math.min(wantDist, 3.8); // (mall interior: keep the camera off the ceiling)
      height = 1.55;
      let fov = BASE_FOV;
      const hc = this.heroCam;
      if (hc) {
        // superhero: pull back and widen with speed (flight / swinging), a bit higher when airborne
        const air = hc.mode !== 'ground';
        wantDist += (air ? 2 : 0.5) + Math.min(hc.speed, 80) * 0.05;
        fov += clamp(hc.speed - 12, 0, 70) * 0.28;
        if (air) height = 1.2;
      } else if (this.pitch < -0.6) this.pitch = -0.6;
      this.camera.fov += (fov - this.camera.fov) * damp(3, dt);
    }
    this.camera.updateProjectionMatrix();

    this.target.set(focus.x, focus.y + height, focus.z);
    if (this.shoulder > 0.01) {
      // over-the-right-shoulder offset (camera right = (cos yaw, 0, -sin yaw))
      const s = 0.75 * this.shoulder;
      this.target.x += Math.cos(this.yaw) * s;
      this.target.z -= Math.sin(this.yaw) * s;
    }
    if (!this.smoothTarget) this.smoothTarget = this.target.clone();
    this.smoothTarget.lerp(this.target, damp(vehicle ? 12 : 18, dt));

    const cp = Math.cos(this.pitch);
    this._offset.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);

    // pull camera in if something is between target and desired position
    let dist = wantDist;
    this._desired.copy(this.smoothTarget).addScaledVector(this._offset, dist + 0.4);
    const hit = this.physics.raycast(this.smoothTarget, this._desired, GROUPS.STATIC);
    if (hit) dist = Math.max(0.6, hit.distance - 0.4);
    // snap in immediately, ease back out
    this.currentDistance =
      dist < this.currentDistance ? dist : this.currentDistance + (dist - this.currentDistance) * damp(4, dt);

    const cam = this.camera;
    cam.position.copy(this.smoothTarget).addScaledVector(this._offset, this.currentDistance);
    if (cam.position.y < 0.4) cam.position.y = 0.4;
    cam.lookAt(this.smoothTarget);

    if (this.shakeAmount > 0.001) {
      const s = this.shakeAmount * 0.3;
      cam.position.x += (Math.random() - 0.5) * s;
      cam.position.y += (Math.random() - 0.5) * s;
      cam.position.z += (Math.random() - 0.5) * s;
      this.shakeAmount *= Math.exp(-6 * dt);
    }
  }
}
