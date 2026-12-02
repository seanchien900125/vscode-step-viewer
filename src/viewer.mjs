import {
  AmbientLight, Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide,
  Group, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, OrthographicCamera,
  Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const vscode = acquireVsCodeApi();
const dom = Object.fromEntries([
  'viewport', 'axes', 'filename', 'view', 'mode', 'fit', 'move', 'reset-parts', 'info-toggle', 'reload',
  'status', 'status-title', 'status-detail', 'details', 'part-count', 'triangle-count',
  'dimensions', 'parts', 'orbit-hint', 'move-hint'
].map((id) => [id, document.getElementById(id)]));

const directions = {
  iso: new Vector3(1, -1, 1),
  front: new Vector3(0, -1, 0),
  rear: new Vector3(0, 1, 0),
  right: new Vector3(1, 0, 0),
  left: new Vector3(-1, 0, 0),
  top: new Vector3(0, -0.000002, 1),
  bottom: new Vector3(0, -0.000002, -1)
};
for (const direction of Object.values(directions)) direction.normalize();

function setStatus(title, detail = '', kind = 'loading') {
  dom.status.hidden = !title;
  dom.status.dataset.kind = kind;
  dom['status-title'].textContent = title;
  dom['status-detail'].textContent = detail;
  dom['status-detail'].hidden = !detail;
  dom.viewport.setAttribute('aria-busy', String(Boolean(title) && kind === 'loading'));
}

function start(renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.className = 'model-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'CAD 模型。按 Home 縮放到可見零件。');
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    endPartDrag();
    setStatus('3D 顯示已中斷', '請等待顯示恢復，或重新開啟預覽。', 'error');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    updateVisibility();
    if (parts.length) render();
  });
  dom.viewport.prepend(canvas);

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  camera.up.set(0, 0, 1);
  camera.position.copy(directions.iso).multiplyScalar(4);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = 0.02;
  controls.maxZoom = 250;
  controls.listenToKeyEvents(canvas);

  const key = new DirectionalLight(0xfff6ea, 2.2);
  key.position.set(-3, 5, 7);
  const fill = new DirectionalLight(0xd4e5ff, 1.1);
  fill.position.set(4, -3, -1);
  // Keep lighting legible when examining the back or bottom of the part.
  camera.add(key, key.target, fill, fill.target);
  scene.add(camera, new AmbientLight(0xffffff, 1.35));
  const model = new Group();
  scene.add(model);
  const lineMaterial = new LineBasicMaterial({ color: 0x233344 });
  const wireMaterial = new LineBasicMaterial({ color: 0x719bbc });
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const dragPoint = new Vector3();

  let parts = [];
  let requestId = 0;
  let activeLoad;
  let framedHalfHeight = 1;
  let framedHalfWidth = 1;
  let aspect = 1;
  let renderRequest;
  let moveMode = false;
  let drag;

  function render() {
    if (renderRequest !== undefined) return;
    renderRequest = requestAnimationFrame(() => {
      renderRequest = undefined;
      renderer.render(scene, camera);
      if (parts.length) drawAxes(camera);
    });
  }

  function updateProjection() {
    const halfHeight = Math.max(framedHalfHeight, framedHalfWidth / aspect);
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.updateProjectionMatrix();
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = dom.viewport;
    if (!width || !height) return;
    aspect = width / height;
    renderer.setSize(width, height, false);
    updateProjection();
    render();
  }

  function frame(direction = camera.position.clone().sub(controls.target).normalize()) {
    endPartDrag();
    const bounds = new Box3();
    const partBounds = new Box3();
    for (const part of parts) {
      if (part.group.visible) {
        partBounds.copy(part.surface.geometry.boundingBox).translate(part.group.position);
        bounds.union(partBounds);
      }
    }
    if (bounds.isEmpty()) return;

    const center = bounds.getCenter(new Vector3());
    const halfSize = bounds.getSize(new Vector3()).multiplyScalar(0.5);
    const radius = Math.max(halfSize.length(), 1e-8);
    const right = new Vector3().crossVectors(camera.up, direction).normalize();
    const up = new Vector3().crossVectors(direction, right).normalize();
    const extent = (axis) => Math.abs(axis.x) * halfSize.x
      + Math.abs(axis.y) * halfSize.y + Math.abs(axis.z) * halfSize.z;

    framedHalfHeight = Math.max(extent(up), radius * 0.02) * 1.16;
    framedHalfWidth = extent(right) * 1.16;
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, 3 * radius);
    camera.near = radius * 0.001;
    camera.far = radius * 8;
    camera.zoom = 1;
    updateProjection();
    controls.update();
    render();
  }

  function updateVisibility() {
    const anyVisible = parts.some((part) => part.group.visible);
    dom.fit.disabled = !anyVisible;
    dom.view.disabled = !anyVisible;
    dom.move.disabled = parts.length < 2 || !anyVisible;
    if (dom.move.disabled) setMoveMode(false);
    if (parts.length) {
      if (anyVisible) setStatus('');
      else setStatus('所有零件皆已隱藏', '在模型資訊中勾選要顯示的零件。', 'notice');
    }
    render();
  }

  function setMode() {
    const mode = dom.mode.value;
    for (const { surface, edges } of parts) {
      surface.visible = mode !== 'wire';
      edges.visible = mode !== 'shaded';
      edges.material = mode === 'wire' ? wireMaterial : lineMaterial;
    }
    render();
  }

  function showDetails(show) {
    dom.details.hidden = !show;
    dom['info-toggle'].setAttribute('aria-expanded', String(show));
    resize();
  }

  function setMoveMode(enabled) {
    endPartDrag();
    moveMode = enabled;
    dom.move.setAttribute('aria-pressed', String(enabled));
    canvas.classList.toggle('move-parts', enabled);
    dom['move-hint'].hidden = !enabled;
    dom['orbit-hint'].hidden = enabled;
    if (enabled) showDetails(true);
  }

  function getPointerRay(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2
    );
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray;
  }

  function startPartDrag(event) {
    if (!moveMode || event.button !== 0 || event.pointerType === 'touch') return;
    event.stopImmediatePropagation();
    if (drag) return;

    const ray = getPointerRay(event);
    raycaster.near = camera.near;
    raycaster.far = camera.far;
    model.updateMatrixWorld(true);
    const surfaces = parts.filter(({ group }) => group.visible).map(({ surface }) => surface);
    const [hit] = raycaster.intersectObjects(surfaces, false);
    if (!hit) return;

    const part = parts.find(({ surface }) => surface === hit.object);
    const plane = new Plane().setFromNormalAndCoplanarPoint(ray.direction, hit.point);
    canvas.setPointerCapture(event.pointerId);
    drag = {
      part,
      pointerId: event.pointerId,
      plane,
      startPoint: ray.intersectPlane(plane, new Vector3()),
      startPosition: part.group.position.clone()
    };
    controls.enabled = false;
    canvas.classList.add('dragging-part');
    part.label.classList.add('dragging-part');
  }

  function movePart(event) {
    if (event.pointerId !== drag?.pointerId) return;
    if (!(event.buttons & 1)) {
      endPartDrag();
      return;
    }
    if (getPointerRay(event).intersectPlane(drag.plane, dragPoint)) {
      drag.part.group.position.copy(dragPoint).sub(drag.startPoint).add(drag.startPosition);
      render();
    }
  }

  function updateResetParts() {
    dom['reset-parts'].disabled = !parts.some(({ group }) => group.position.lengthSq() > 0);
  }

  function endPartDrag() {
    if (!drag) return;
    const { part, pointerId } = drag;
    drag = undefined;
    controls.enabled = true;
    canvas.classList.remove('dragging-part');
    part.label.classList.remove('dragging-part');
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    updateResetParts();
  }

  function clearModel() {
    setMoveMode(false);
    model.clear();
    for (const { surface, edges } of parts) {
      surface.geometry.dispose();
      surface.material.dispose();
      edges.geometry.dispose();
    }
    parts = [];
    updateResetParts();
    dom.parts.replaceChildren();
    dom.axes.hidden = true;
  }

  function showModel(data) {
    const list = document.createDocumentFragment();
    let triangleCount = 0;
    for (const [index, part] of data.parts.entries()) {
      const group = new Group();
      const positions = new BufferAttribute(part.positions, 3);
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', positions);
      geometry.setIndex(new BufferAttribute(part.indices, 1));
      if (part.normals) geometry.setAttribute('normal', new BufferAttribute(part.normals, 3));
      else geometry.computeVertexNormals();
      if (part.colors) geometry.setAttribute('color', new BufferAttribute(part.colors, 3));
      geometry.computeBoundingBox();

      const surface = new Mesh(geometry, new MeshStandardMaterial({
        color: part.colors ? 0xffffff : new Color().setRGB(...part.color),
        vertexColors: Boolean(part.colors),
        side: DoubleSide,
        roughness: 0.8,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1
      }));
      const outline = new BufferGeometry();
      outline.setAttribute('position', positions);
      outline.setIndex(new BufferAttribute(part.edges, 1));
      const edges = new LineSegments(outline, lineMaterial);
      group.add(surface, edges);
      model.add(group);
      triangleCount += part.indices.length / 3;

      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      checkbox.addEventListener('change', () => {
        group.visible = checkbox.checked;
        if (!group.visible && drag?.part.group === group) endPartDrag();
        updateVisibility();
      });
      const name = document.createElement('span');
      name.textContent = part.name?.trim() || `零件 ${index + 1}`;
      name.title = name.textContent;
      label.append(checkbox, name);
      list.append(label);
      parts.push({ group, surface, edges, label });
    }

    const numbers = new Intl.NumberFormat('zh-TW');
    const dimensions = new Intl.NumberFormat('zh-TW', { maximumSignificantDigits: 6 });
    dom.parts.append(list);
    dom['part-count'].textContent = numbers.format(parts.length);
    dom['triangle-count'].textContent = numbers.format(triangleCount);
    dom.dimensions.textContent = data.size.map((value) => dimensions.format(value)).join(' × ');
    dom.axes.hidden = false;
    dom.mode.disabled = false;
    dom['info-toggle'].disabled = false;
    dom['reset-parts'].hidden = parts.length < 2;
    dom.view.value = 'iso';
    updateVisibility();
    setMode();
    frame(directions.iso);
  }

  function requestFile() {
    activeLoad?.abort();
    clearModel();
    showDetails(false);
    for (const control of [dom.view, dom.mode, dom.fit, dom.move, dom['info-toggle']]) control.disabled = true;
    setStatus('讀取 STEP 檔案…');
    vscode.postMessage({ type: 'load', id: ++requestId });
  }

  window.addEventListener('message', async ({ data }) => {
    if (data?.id !== requestId || !['file', 'error'].includes(data.type)) return;
    dom.filename.textContent = data.name;
    dom.filename.title = data.name;
    dom.reload.disabled = false;
    if (data.type === 'error') {
      setStatus('讀取檔案失敗', data.message, 'error');
      return;
    }

    const load = new AbortController();
    activeLoad = load;
    setStatus('解析 CAD 模型…', '大型模型可能需要較長時間。');
    try {
      const result = await parseInWorker(data.data, load.signal);
      if (!load.signal.aborted) showModel(result);
    } catch (error) {
      if (!load.signal.aborted) setStatus('無法顯示模型', error.message, 'error');
    } finally {
      if (activeLoad === load) activeLoad = undefined;
    }
  });

  controls.addEventListener('change', () => {
    const direction = directions[dom.view.value];
    const offset = camera.position.clone().sub(controls.target).normalize();
    if (direction && direction.dot(offset) < 0.999999) dom.view.value = 'custom';
    render();
  });
  dom.view.addEventListener('change', () => frame(directions[dom.view.value]));
  dom.fit.addEventListener('click', () => frame());
  dom.mode.addEventListener('change', setMode);
  dom.move.addEventListener('click', () => setMoveMode(!moveMode));
  dom['reset-parts'].addEventListener('click', () => {
    endPartDrag();
    for (const { group } of parts) group.position.set(0, 0, 0);
    updateResetParts();
    frame();
  });
  dom.reload.addEventListener('click', requestFile);
  dom['info-toggle'].addEventListener('click', () => showDetails(dom.details.hidden));
  // Handle part drags before OrbitControls handles the same left button.
  canvas.addEventListener('pointerdown', startPartDrag, { capture: true });
  canvas.addEventListener('pointermove', movePart);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (event.pointerId === drag?.pointerId) endPartDrag();
    });
  }
  canvas.addEventListener('keydown', (event) => {
    if (event.key === 'Home') {
      event.preventDefault();
      frame();
    }
  });
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(dom.viewport);
  window.addEventListener('pagehide', () => {
    activeLoad?.abort();
    endPartDrag();
    if (renderRequest !== undefined) cancelAnimationFrame(renderRequest);
    resizeObserver.disconnect();
    controls.dispose();
    clearModel();
    lineMaterial.dispose();
    wireMaterial.dispose();
    renderer.dispose();
  }, { once: true });
  resize();
  requestFile();
}

async function parseInWorker(file, signal) {
  const loadAsset = async (url) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`載入 CAD 解析器失敗（HTTP ${response.status}）。`);
    return response;
  };
  const { worker, wasm } = document.body.dataset;
  const [source, binary] = await Promise.all([
    loadAsset(worker).then((response) => response.blob()),
    loadAsset(wasm).then((response) => response.arrayBuffer())
  ]);
  signal.throwIfAborted();
  const url = URL.createObjectURL(source);
  let parser;
  let cancel;
  try {
    parser = new Worker(url);
    return await new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      parser.onmessage = ({ data }) => {
        if (data.type === 'model') resolve(data);
        else reject(new Error(data.message));
      };
      parser.onerror = (error) => reject(new Error(error.message || 'CAD 解析器執行失敗。'));
      parser.postMessage({ file, wasm: binary }, [file, binary]);
    });
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel);
    parser?.terminate();
    URL.revokeObjectURL(url);
  }
}

const axes = [
  { label: 'X', color: '#ef6868', direction: new Vector3(1, 0, 0) },
  { label: 'Y', color: '#53bc84', direction: new Vector3(0, 1, 0) },
  { label: 'Z', color: '#6e9df2', direction: new Vector3(0, 0, 1) }
];

function drawAxes(camera) {
  const canvas = dom.axes;
  const ctx = canvas.getContext('2d');
  const inverse = camera.quaternion.clone().invert();
  const endpoints = axes.map((axis) => ({
    ...axis, screen: axis.direction.clone().applyQuaternion(inverse)
  })).sort((a, b) => a.screen.z - b.screen.z);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 3;
  ctx.font = 'bold 17px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { label, color, screen } of endpoints) {
    if (Math.hypot(screen.x, screen.y) < 0.08) continue;
    ctx.beginPath();
    ctx.moveTo(52, 52);
    ctx.lineTo(52 + 28 * screen.x, 52 - 28 * screen.y);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(label, 52 + 40 * screen.x, 52 - 40 * screen.y);
  }
}

try {
  start(new WebGLRenderer({ alpha: true, antialias: true }));
} catch (error) {
  console.error(error);
  setStatus('無法啟用 3D 預覽', '請確認 VS Code 可使用 WebGL 2 與圖形加速。', 'error');
}
