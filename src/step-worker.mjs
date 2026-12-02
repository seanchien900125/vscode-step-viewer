import createOcct from 'occt-import-js';

// Open CASCADE returns linear RGB components.
const defaultColor = [0.24, 0.41, 0.62];

self.onmessage = async ({ data: { file, wasm } }) => {
  try {
    const occt = await createOcct({ wasmBinary: new Uint8Array(wasm) });
    const result = occt.ReadStepFile(new Uint8Array(file), { linearUnit: 'millimeter' });
    if (!result.success) {
      throw new Error('無法解析檔案。請確認它是有效的 STEP／STP CAD 模型。');
    }

    const meshes = result.meshes.filter((mesh) => mesh.index.array.length > 0);
    if (meshes.length === 0) {
      throw new Error('檔案裡沒有可顯示的曲面或實體。');
    }

    const { center, size } = boundsOf(meshes);
    const transfers = [];
    const parts = meshes.map((mesh) => {
      const points = mesh.attributes.position.array;
      const positions = Float32Array.from(points, (value, index) => value - center[index % 3]);
      const indices = Uint32Array.from(mesh.index.array);
      const normals = mesh.attributes.normal?.array.length === points.length
        ? Float32Array.from(mesh.attributes.normal.array)
        : null;
      const color = mesh.color ?? defaultColor;
      const { edges, colors } = faceData(mesh.brep_faces ?? [], positions.length / 3, indices, color);

      transfers.push(positions.buffer, indices.buffer, edges.buffer);
      if (normals) transfers.push(normals.buffer);
      if (colors) transfers.push(colors.buffer);
      return { name: mesh.name, color, positions, indices, normals, edges, colors };
    });
    self.postMessage({ type: 'model', parts, size }, transfers);
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error.message ?? error) });
  }
};

function boundsOf(meshes) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    const points = mesh.attributes.position.array;
    for (let i = 0; i < points.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = points[i + axis];
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    }
  }
  const size = max.map((value, axis) => value - min[axis]);
  if (size.some((value) => !Number.isFinite(value))) {
    throw new Error('模型包含無效的座標。');
  }
  return { size, center: min.map((value, axis) => value + size[axis] / 2) };
}

function faceData(faces, vertexCount, indices, baseColor) {
  const edgeIndices = [];
  const colors = faces.some((face) => face.color) ? new Float32Array(vertexCount * 3) : null;
  if (colors) {
    for (let i = 0; i < colors.length; i += 3) colors.set(baseColor, i);
  }

  // On a tessellated B-rep face, interior edges occur twice.
  for (const face of faces) {
    const edgeCounts = new Map();
    const { color } = face;
    for (let i = face.first * 3; i < (face.last + 1) * 3; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      addEdge(edgeCounts, vertexCount, a, b);
      addEdge(edgeCounts, vertexCount, b, c);
      addEdge(edgeCounts, vertexCount, c, a);
      if (color) {
        colors.set(color, a * 3);
        colors.set(color, b * 3);
        colors.set(color, c * 3);
      }
    }
    for (const [edge, count] of edgeCounts) {
      if (count === 1) edgeIndices.push(Math.floor(edge / vertexCount), edge % vertexCount);
    }
  }

  return { edges: Uint32Array.from(edgeIndices), colors };
}

function addEdge(edges, vertexCount, a, b) {
  if (a === b) return;
  const edge = Math.min(a, b) * vertexCount + Math.max(a, b);
  edges.set(edge, (edges.get(edge) ?? 0) + 1);
}

