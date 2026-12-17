import { MapPoint3D } from '../types/civic';

export type BorderOffsetAxis = 'auto_left_right' | 'x' | 'z';

export function parsePointsText3D(raw: string, fallbackY = 64): MapPoint3D[] {
  const segments = raw
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pts: MapPoint3D[] = [];
  for (const seg of segments) {
    const nums = seg.match(/-?\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 2) {
      if (nums.length >= 3) {
        pts.push({
          x: Math.round(Number(nums[0])),
          y: Math.round(Number(nums[1])),
          z: Math.round(Number(nums[2])),
        });
      } else {
        pts.push({
          x: Math.round(Number(nums[0])),
          y: Math.round(fallbackY),
          z: Math.round(Number(nums[1])),
        });
      }
    }
  }
  return pts;
}

export function formatPointsText3D(pts: MapPoint3D[]): string {
  return pts.map((p) => `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)}`).join('; ');
}

export function isClosedPolygonPoints(pts?: MapPoint3D[]): boolean {
  if (!pts || pts.length < 4) return false;
  const first = pts[0];
  const last = pts[pts.length - 1];
  return (
    Math.round(first.x) === Math.round(last.x) &&
    Math.round(first.z) === Math.round(last.z)
  );
}

/**
 * Removes redundant consecutive duplicates and trims intermediate collinear/short steps
 * if needed to fit within Firestore's 60-point array limit.
 */
export function simplifyEdgePoints(pts: MapPoint3D[], maxPts = 29): MapPoint3D[] {
  const deduped: MapPoint3D[] = [];
  for (const p of pts) {
    const rounded: MapPoint3D = {
      x: Math.round(p.x),
      y: Math.round(p.y),
      z: Math.round(p.z),
    };
    const prev = deduped[deduped.length - 1];
    if (!prev || prev.x !== rounded.x || prev.y !== rounded.y || prev.z !== rounded.z) {
      deduped.push(rounded);
    }
  }

  if (deduped.length <= maxPts) return deduped;

  // Keep endpoints and evenly sample remaining vertices to stay safely under maxPts
  const out: MapPoint3D[] = [deduped[0]];
  const innerTarget = Math.max(0, maxPts - 2);
  if (innerTarget > 0) {
    const step = (deduped.length - 2) / innerTarget;
    for (let i = 0; i < innerTarget; i++) {
      const idx = Math.min(deduped.length - 2, 1 + Math.floor(i * step));
      out.push(deduped[idx]);
    }
  }
  out.push(deduped[deduped.length - 1]);
  return out;
}

/**
 * Given one walked edge of a road/highway/border and an offset (e.g. -3 = 3 blocks left,
 * +3 = 3 blocks right), generates the parallel opposite edge, walks back, and closes the polygon.
 */
export function generateClosedBorderFromEdge(
  rawEdgePts: MapPoint3D[],
  offsetBlocks: number,
  axisMode: BorderOffsetAxis = 'auto_left_right',
  yThickness = 0
): MapPoint3D[] {
  if (rawEdgePts.length < 2) return rawEdgePts;

  // If already closed at end, unwrap closing vertex first so we mirror cleanly from open edge
  let openEdge = [...rawEdgePts];
  if (openEdge.length >= 3 && isClosedPolygonPoints(openEdge)) {
    openEdge = openEdge.slice(0, -1);
  }

  // Max 29 per side -> 29 + 29 + 1 closing = 59 <= 60 Firestore cap
  const edge = simplifyEdgePoints(openEdge, 29);
  if (edge.length < 2) return edge;

  const offset = Number(offsetBlocks) || 0;
  const dy = Math.round(Number(yThickness) || 0);
  if (offset === 0) {
    return [...edge, { ...edge[0] }];
  }

  const shifted: MapPoint3D[] = [];

  if (axisMode === 'x') {
    const dx = Math.round(offset);
    for (const p of edge) {
      shifted.push({ x: p.x + dx, y: p.y + dy, z: p.z });
    }
  } else if (axisMode === 'z') {
    const dz = Math.round(offset);
    for (const p of edge) {
      shifted.push({ x: p.x, y: p.y + dy, z: p.z + dz });
    }
  } else {
    // Auto perpendicular Left (-) / Right (+) of travel direction in (X-right, Z-down) map space.
    // Right-hand normal of unit tangent (tx, tz) is (-tz, tx).
    const normals: Array<{ nx: number; nz: number }> = [];
    for (let i = 0; i < edge.length - 1; i++) {
      const dx = edge[i + 1].x - edge[i].x;
      const dz = edge[i + 1].z - edge[i].z;
      const len = Math.hypot(dx, dz) || 1;
      const tx = dx / len;
      const tz = dz / len;
      normals.push({ nx: -tz, nz: tx });
    }

    for (let i = 0; i < edge.length; i++) {
      const p = edge[i];
      let nx = 0;
      let nz = 0;
      let scale = 1;

      if (i === 0) {
        nx = normals[0].nx;
        nz = normals[0].nz;
      } else if (i === edge.length - 1) {
        nx = normals[normals.length - 1].nx;
        nz = normals[normals.length - 1].nz;
      } else {
        const n1 = normals[i - 1];
        const n2 = normals[i];
        const sx = n1.nx + n2.nx;
        const sz = n1.nz + n2.nz;
        const sLen = Math.hypot(sx, sz);
        if (sLen < 0.05) {
          nx = n2.nx;
          nz = n2.nz;
        } else {
          nx = sx / sLen;
          nz = sz / sLen;
          const dot = nx * n1.nx + nz * n1.nz;
          scale = dot > 0.35 ? Math.min(2, 1 / dot) : 1;
        }
      }

      shifted.push({
        x: Math.round(p.x + nx * offset * scale),
        y: p.y + dy,
        z: Math.round(p.z + nz * offset * scale),
      });
    }
  }

  return [...edge, ...shifted.reverse(), { ...edge[0] }];
}

export function computeBoundsFromPoints(pts: MapPoint3D[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} | null {
  if (pts.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return {
    minX: Math.round(minX),
    maxX: Math.round(maxX),
    minY: Math.round(minY),
    maxY: Math.round(maxY),
    minZ: Math.round(minZ),
    maxZ: Math.round(maxZ),
  };
}

export function computePolygonCentroid(pts: MapPoint3D[]): { x: number; z: number } {
  if (pts.length === 0) return { x: 0, z: 0 };
  const open = isClosedPolygonPoints(pts) ? pts.slice(0, -1) : pts;
  let sx = 0;
  let sz = 0;
  for (const p of open) {
    sx += p.x + 0.5;
    sz += p.z + 0.5;
  }
  return { x: sx / open.length, z: sz / open.length };
}
