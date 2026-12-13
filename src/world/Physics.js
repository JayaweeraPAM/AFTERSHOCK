import * as CANNON from 'cannon-es';
import { GROUPS, CITY } from '../utils/constants.js';

// Thin wrapper around the cannon-es world.
export class Physics {
  constructor() {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -20, 0) });
    world.broadphase = new CANNON.SAPBroadphase(world);
    // AABB pair tests (the default bounding-sphere test paired every car with every city cell: ~3000 pairs and
    // ~90k shape tests per step; with boxes it is ~25 pairs)
    world.broadphase.useBoundingBoxes = true;
    world.allowSleep = false;
    world.defaultContactMaterial.friction = 0.3;
    world.defaultContactMaterial.restitution = 0.05;
    this.world = world;

    this.materials = {
      ground: new CANNON.Material('ground'),
      player: new CANNON.Material('player'),
    };
    world.addContactMaterial(
      new CANNON.ContactMaterial(this.materials.ground, this.materials.player, {
        friction: 0,
        restitution: 0,
      }),
    );

    const ground = new CANNON.Body({
      mass: 0,
      material: this.materials.ground,
      collisionFilterGroup: GROUPS.STATIC,
    });
    ground.addShape(new CANNON.Plane());
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(ground);

    this._compounds = new Map();
    this._from = new CANNON.Vec3();
    this._to = new CANNON.Vec3();
  }

  // Static boxes are merged into one compound body per city cell (block + surrounding road),
  // which keeps the broadphase small (~120 static bodies instead of ~1000+).
  // pitch (optional): rotation about the box's local x axis after the yaw (ramps; -pitch raises the +z end)
  addStaticBox(x, y, z, hx, hy, hz, yaw = 0, merge = true, pitch = 0) {
    if (merge) {
      const ci = Math.floor((x - CITY.origin) / CITY.cell);
      const cj = Math.floor((z - CITY.origin) / CITY.cell);
      const key = `${ci},${cj}`;
      let body = this._compounds.get(key);
      if (!body) {
        body = new CANNON.Body({
          mass: 0,
          type: CANNON.Body.STATIC,
          material: this.materials.ground,
          collisionFilterGroup: GROUPS.STATIC,
        });
        // the body sits at its cell centre (shapes are offsets from it): tight bounding sphere / AABB
        body.position.set(CITY.origin + (ci + 0.5) * CITY.cell, 0, CITY.origin + (cj + 0.5) * CITY.cell);
        this.world.addBody(body);
        this._compounds.set(key, body);
      }
      let q = yaw ? new CANNON.Quaternion().setFromEuler(0, yaw, 0) : undefined;
      if (pitch) q = (q || new CANNON.Quaternion()).mult(new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(1, 0, 0), pitch));
      body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)), new CANNON.Vec3(x - body.position.x, y, z - body.position.z), q);
      return body;
    }
    const body = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.materials.ground,
      collisionFilterGroup: GROUPS.STATIC,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
    body.position.set(x, y, z);
    if (yaw) body.quaternion.setFromEuler(0, yaw, 0);
    this.world.addBody(body);
    return body;
  }

  step(dt) {
    this.world.step(1 / 60, dt, 4);
  }

  // Returns a RaycastResult or null. from/to are {x,y,z}.
  raycast(from, to, mask = GROUPS.STATIC) {
    this._from.set(from.x, from.y, from.z);
    this._to.set(to.x, to.y, to.z);
    const result = new CANNON.RaycastResult();
    this.world.raycastClosest(this._from, this._to, { collisionFilterMask: mask, skipBackfaces: true }, result);
    return result.hasHit ? result : null;
  }
}
