/**
 * Small square ocean mesh — flat plane in the XZ plane, displaced by
 * totalDisplacement() in the vertex shader.
 *
 * The geometry is built directly in the XZ plane (positions stored as
 * (x, 0, z)) so the vertex shader can treat the position attribute as
 * world-space (X, 0, Z) and return (X + dx, dy, Z + dz). No mesh-matrix
 * rotation involved.
 */

import { BufferAttribute, BufferGeometry, Mesh, Vector3, Box3, Sphere } from 'three';
import { oceanMaterial } from './material';

export interface OceanMeshOptions {
  size: number;          // total side length (metres)
  resolution: number;    // verts per side (resolution × resolution total)
}

export function createOceanMesh(opts: OceanMeshOptions): Mesh {
  const { size, resolution } = opts;
  const half = size * 0.5;
  const geometry = new BufferGeometry();

  const verts = resolution;
  const positions = new Float32Array(verts * verts * 3);
  let p = 0;
  for (let z = 0; z < verts; z++) {
    const fz = z / (verts - 1);
    const wz = -half + fz * size;
    for (let x = 0; x < verts; x++) {
      const fx = x / (verts - 1);
      const wx = -half + fx * size;
      positions[p++] = wx;
      positions[p++] = 0;
      positions[p++] = wz;
    }
  }
  geometry.setAttribute('position', new BufferAttribute(positions, 3));

  const quadCount = (verts - 1) * (verts - 1);
  const indices = new Uint32Array(quadCount * 6);
  let i = 0;
  for (let z = 0; z < verts - 1; z++) {
    for (let x = 0; x < verts - 1; x++) {
      const v00 = z * verts + x;
      const v10 = v00 + 1;
      const v01 = v00 + verts;
      const v11 = v01 + 1;
      indices[i++] = v00; indices[i++] = v01; indices[i++] = v10;
      indices[i++] = v10; indices[i++] = v01; indices[i++] = v11;
    }
  }
  geometry.setIndex(new BufferAttribute(indices, 1));

  // Generous bounds so frustum culling never hides displaced verts.
  geometry.boundingBox = new Box3(
    new Vector3(-half, -50, -half),
    new Vector3(+half, +80, +half),
  );
  geometry.boundingSphere = new Sphere(new Vector3(0, 0, 0), Math.hypot(half, half) + 100);

  const mesh = new Mesh(geometry, oceanMaterial);
  mesh.frustumCulled = false;
  return mesh;
}
