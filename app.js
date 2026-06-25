const stage = document.querySelector("#stage");
const video = document.querySelector("#camera");
const warpCanvas = document.querySelector("#warp");
const overlayCanvas = document.querySelector("#overlay");
const overlay = overlayCanvas.getContext("2d");
const message = document.querySelector("#message");
const stateDot = document.querySelector("#stateDot");
const maskButton = document.querySelector("#maskButton");
const demoButton = document.querySelector("#demoButton");
const trackingValue = document.querySelector("#trackingValue");
const modelValue = document.querySelector("#modelValue");
const accountValue = document.querySelector("#accountValue");
const gripValue = document.querySelector("#gripValue");
const pullValue = document.querySelector("#pullValue");
const pullBar = document.querySelector("#pullBar");
const stretchValue = document.querySelector("#stretchValue");
const stretchGainInput = document.querySelector("#stretchGain");
const tensionGainInput = document.querySelector("#tensionGain");
const widthGainInput = document.querySelector("#widthGain");
const stretchGainValue = document.querySelector("#stretchGainValue");
const tensionGainValue = document.querySelector("#tensionGainValue");
const widthGainValue = document.querySelector("#widthGainValue");

const query = new URLSearchParams(window.location.search);
const demoMode = query.get("demo") === "1";
const handModel = {
  label: "FAST",
  complexity: 0,
};
const accountName = getAccountName();
const handConnections = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];
const handMaskStyle = {
  fill: "#19e6ff",
  edge: "#dfffea",
  baseAlpha: 0.32,
  targetAlpha: 0.4,
  glowAlpha: 0,
  glowBlur: 0,
};
const skeletonJointIndices = [0, 4, 8, 12, 16, 20];

const appState = {
  hands: [],
  maskEnabled: true,
  sourceReady: false,
  demoTextureUploaded: false,
  visualDrag: { x: 0, y: 0 },
  tuning: {
    stretchGain: 1,
    tensionGain: 1,
    widthGain: 1,
  },
  lastTime: performance.now(),
  grip: createGrip(),
  grips: [],
};

function createGrip() {
  return {
    active: false,
    pullerKey: null,
    targetKey: null,
    anchor: { x: 0, y: 0 },
    attachIndex: 9,
    baseIndices: [5, 9],
    attachOffset: { x: 0, y: 0 },
    startPinch: { x: 0, y: 0 },
    rawDrag: { x: 0, y: 0 },
    maskCenter: { x: 0, y: 0 },
    maskRadius: { x: 160, y: 160 },
    effectRadius: 150,
  };
}

const pinchMemory = new Map();
const demoCanvas = document.createElement("canvas");
demoCanvas.width = 1280;
demoCanvas.height = 720;
const demoContext = demoCanvas.getContext("2d");

function getAccountName() {
  const queryAccount = query.get("account")?.trim();
  if (queryAccount) {
    window.localStorage.setItem("skinPullAccount", queryAccount);
    return queryAccount;
  }
  return window.localStorage.getItem("skinPullAccount") || "ten";
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function mix(a, b, amount) {
  return a + (b - a) * amount;
}

function getStageSize() {
  const rect = stage.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

function toScreenPoint(landmark) {
  const { width, height } = getStageSize();
  return {
    x: (1 - landmark.x) * width,
    y: landmark.y * height,
  };
}

function resizeCanvases() {
  const { width, height } = getStageSize();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const pixelWidth = Math.max(1, Math.floor(width * dpr));
  const pixelHeight = Math.max(1, Math.floor(height * dpr));

  if (warpCanvas.width !== pixelWidth || warpCanvas.height !== pixelHeight) {
    warpCanvas.width = pixelWidth;
    warpCanvas.height = pixelHeight;
  }
  if (overlayCanvas.width !== pixelWidth || overlayCanvas.height !== pixelHeight) {
    overlayCanvas.width = pixelWidth;
    overlayCanvas.height = pixelHeight;
    overlay.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "Shader compilation failed");
  }
  return shader;
}

function createWarpRenderer(canvas) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: true,
    premultipliedAlpha: false,
  });
  if (!gl) throw new Error("WebGLを利用できません");

  const vertexShader = compileShader(
    gl,
    gl.VERTEX_SHADER,
    `
      attribute vec2 a_position;
      attribute vec2 a_texCoord;
      uniform vec2 u_resolution;
      uniform vec2 u_anchor;
      uniform vec2 u_drag;
      uniform vec2 u_maskCenter;
      uniform vec2 u_maskRadius;
      uniform float u_radius;
      uniform float u_strength;
      varying vec2 v_texCoord;

      void main() {
        vec2 deltaPx = (a_position - u_anchor) * u_resolution;
        float radius = max(1.0, u_radius);
        float radial = exp(-dot(deltaPx, deltaPx) / (2.0 * radius * radius));

        vec2 safeMaskRadius = max(u_maskRadius, vec2(0.001));
        vec2 maskDelta = (a_position - u_maskCenter) / safeMaskRadius;
        float skinMask = 1.0 - smoothstep(0.72, 1.16, length(maskDelta));
        float weight = radial * (0.18 + 0.82 * skinMask);

        vec2 dragPx = u_drag * u_resolution;
        float pullAmount = clamp(length(dragPx) / 240.0, 0.0, 1.0);
        vec2 direction = normalize(dragPx + vec2(0.0001));
        vec2 perpendicular = vec2(-direction.y, direction.x);
        float side = dot(deltaPx, perpendicular);
        vec2 pinchPx = -perpendicular * side * weight * pullAmount * 0.14;

        vec2 displaced = a_position + u_drag * weight * u_strength + pinchPx / u_resolution;
        vec2 clipPosition = vec2(displaced.x * 2.0 - 1.0, 1.0 - displaced.y * 2.0);
        gl_Position = vec4(clipPosition, 0.0, 1.0);
        v_texCoord = a_texCoord;
      }
    `,
  );
  const fragmentShader = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    `
      precision mediump float;
      uniform sampler2D u_image;
      uniform float u_hasImage;
      varying vec2 v_texCoord;

      void main() {
        vec3 fallback = vec3(0.055, 0.075, 0.078);
        vec3 image = texture2D(u_image, v_texCoord).rgb;
        vec2 vignetteUv = v_texCoord * 2.0 - 1.0;
        float vignette = 1.0 - smoothstep(0.38, 1.2, dot(vignetteUv, vignetteUv));
        vec3 graded = image * (0.76 + vignette * 0.28);
        graded = mix(graded, vec3(dot(graded, vec3(0.299, 0.587, 0.114))), 0.08);
        gl_FragColor = vec4(mix(fallback, graded, u_hasImage), 1.0);
      }
    `,
  );

  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Shader link failed");
  }

  const columns = 48;
  const rows = 30;
  const vertices = [];
  const textureCoordinates = [];
  const indices = [];

  for (let y = 0; y <= rows; y += 1) {
    for (let x = 0; x <= columns; x += 1) {
      const u = x / columns;
      const v = y / rows;
      vertices.push(u, v);
      textureCoordinates.push(1 - u, v);
    }
  }

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const topLeft = y * (columns + 1) + x;
      const topRight = topLeft + 1;
      const bottomLeft = topLeft + columns + 1;
      const bottomRight = bottomLeft + 1;
      indices.push(topLeft, bottomLeft, topRight, topRight, bottomLeft, bottomRight);
    }
  }

  function makeBuffer(target, data, usage = gl.STATIC_DRAW) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, usage);
    return buffer;
  }

  const positionBuffer = makeBuffer(gl.ARRAY_BUFFER, new Float32Array(vertices));
  const textureBuffer = makeBuffer(gl.ARRAY_BUFFER, new Float32Array(textureCoordinates));
  const indexBuffer = makeBuffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices));
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([14, 19, 20, 255]),
  );

  const locations = {
    position: gl.getAttribLocation(program, "a_position"),
    texCoord: gl.getAttribLocation(program, "a_texCoord"),
    resolution: gl.getUniformLocation(program, "u_resolution"),
    anchor: gl.getUniformLocation(program, "u_anchor"),
    drag: gl.getUniformLocation(program, "u_drag"),
    maskCenter: gl.getUniformLocation(program, "u_maskCenter"),
    maskRadius: gl.getUniformLocation(program, "u_maskRadius"),
    radius: gl.getUniformLocation(program, "u_radius"),
    strength: gl.getUniformLocation(program, "u_strength"),
    image: gl.getUniformLocation(program, "u_image"),
    hasImage: gl.getUniformLocation(program, "u_hasImage"),
  };

  return {
    render(source, state, uploadTexture = true) {
      const { width, height } = getStageSize();
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);

      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.enableVertexAttribArray(locations.position);
      gl.vertexAttribPointer(locations.position, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, textureBuffer);
      gl.enableVertexAttribArray(locations.texCoord);
      gl.vertexAttribPointer(locations.texCoord, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (source && uploadTexture) {
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        } catch {
          // The first camera frames can be incomplete. Keep the previous texture.
        }
      }

      const anchor = state.grip.anchor;
      const maskCenter = state.grip.maskCenter;
      const maskRadius = state.grip.maskRadius;
      gl.uniform2f(locations.resolution, width, height);
      gl.uniform2f(locations.anchor, anchor.x / width, anchor.y / height);
      gl.uniform2f(locations.drag, 0, 0);
      gl.uniform2f(locations.maskCenter, maskCenter.x / width, maskCenter.y / height);
      gl.uniform2f(
        locations.maskRadius,
        Math.max(1, maskRadius.x) / width,
        Math.max(1, maskRadius.y) / height,
      );
      gl.uniform1f(locations.radius, state.grip.effectRadius);
      gl.uniform1f(locations.strength, 0.0);
      gl.uniform1i(locations.image, 0);
      gl.uniform1f(locations.hasImage, source ? 1 : 0);

      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
      gl.flush();
      void dpr;
    },
  };
}

let warpRenderer;
try {
  warpRenderer = createWarpRenderer(warpCanvas);
} catch (error) {
  message.textContent = error.message;
}

function cross(origin, a, b) {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length <= 2) return sorted;
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (const point of sorted.reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) upper.pop();
    upper.push(point);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || 0.0001) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return distance(point, a);
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared, 0, 1);
  return distance(point, { x: a.x + dx * t, y: a.y + dy * t });
}

function distanceToHull(point, hull) {
  if (hull.length < 2) return Infinity;
  if (pointInPolygon(point, hull)) return 0;
  let minimum = Infinity;
  for (let index = 0; index < hull.length; index += 1) {
    minimum = Math.min(
      minimum,
      distanceToSegment(point, hull[index], hull[(index + 1) % hull.length]),
    );
  }
  return minimum;
}

function getBounds(points) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    minX,
    maxX,
    minY,
    maxY,
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    radius: { x: (maxX - minX) / 2, y: (maxY - minY) / 2 },
  };
}

function expandPolygon(points, center, amount) {
  return points.map((point) => {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    const length = Math.hypot(dx, dy) || 1;
    return {
      x: point.x + (dx / length) * amount,
      y: point.y + (dy / length) * amount,
    };
  });
}

function getVector(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: dx,
    y: dy,
    length,
    unit: { x: dx / length, y: dy / length },
    normal: { x: -dy / length, y: dx / length },
  };
}

function getNearestPointIndex(point, points) {
  let bestIndex = 0;
  let bestDistance = Infinity;
  points.forEach((candidate, index) => {
    const currentDistance = distance(point, candidate);
    if (currentDistance < bestDistance) {
      bestIndex = index;
      bestDistance = currentDistance;
    }
  });
  return bestIndex;
}

function getNearestPointPair(point, points, minimumDistance) {
  const sorted = points
    .map((candidate, index) => ({
      index,
      distance: distance(point, candidate),
    }))
    .sort((a, b) => a.distance - b.distance);
  const first = sorted[0]?.index ?? 0;
  const second =
    sorted.find((candidate) => distance(points[first], points[candidate.index]) >= minimumDistance)
      ?.index ??
    sorted[1]?.index ??
    first;
  return [first, second];
}

function attachGripToTarget(point, target, grip = appState.grip) {
  const attachIndex = getNearestPointIndex(point, target.points);
  const attachPoint = target.points[attachIndex];
  const baseIndices = getNearestPointPair(point, target.points, Math.max(12, target.palmScale * 0.16));
  grip.attachIndex = attachIndex;
  grip.baseIndices = baseIndices;
  grip.attachOffset = {
    x: point.x - attachPoint.x,
    y: point.y - attachPoint.y,
  };
  grip.anchor = point;
}

function getGripAnchorOnHand(hand, grip = appState.grip) {
  const attachPoint = hand.points[grip.attachIndex] || hand.bounds.center;
  const offsetLimit = Math.max(8, hand.palmScale * 0.14);
  const offsetLength = Math.hypot(grip.attachOffset.x, grip.attachOffset.y);
  const offsetScale = offsetLength > offsetLimit ? offsetLimit / offsetLength : 1;
  return {
    x: attachPoint.x + grip.attachOffset.x * offsetScale,
    y: attachPoint.y + grip.attachOffset.y * offsetScale,
  };
}

function getGripBaseOnHand(hand, tip, grip = appState.grip) {
  const contact = getGripAnchorOnHand(hand, grip);
  const vector = getVector(contact, tip);
  const basePoints = grip.baseIndices.map((index) => hand.points[index] || contact);
  const [a, b] = basePoints;
  const aSide = (a.x - contact.x) * vector.normal.x + (a.y - contact.y) * vector.normal.y;
  const bSide = (b.x - contact.x) * vector.normal.x + (b.y - contact.y) * vector.normal.y;
  const left = aSide >= bSide ? a : b;
  const right = aSide >= bSide ? b : a;
  return { left, contact, right };
}

function getGripTip(contact, grip = appState.grip) {
  const puller = appState.hands.find((hand) => hand.key === grip.pullerKey);
  if (puller) {
    return {
      x: contact.x + (puller.pinch.x - contact.x) * appState.tuning.stretchGain,
      y: contact.y + (puller.pinch.y - contact.y) * appState.tuning.stretchGain,
    };
  }
  return {
    x: contact.x + appState.visualDrag.x * appState.tuning.stretchGain,
    y: contact.y + appState.visualDrag.y * appState.tuning.stretchGain,
  };
}

function describeHand(landmarks, handedness, index) {
  const points = landmarks.map(toScreenPoint);
  const label = handedness?.label?.toLowerCase() || `hand-${index}`;
  const key = `${label}-${index}`;
  const palmScale = Math.max(distance(points[5], points[17]), distance(points[0], points[9]));
  const pinchDistance = distance(points[4], points[8]);
  const pinchRatio = pinchDistance / Math.max(1, palmScale);
  const wasPinching = pinchMemory.get(key) || false;
  const pinching = pinchRatio < (wasPinching ? 0.58 : 0.42);
  pinchMemory.set(key, pinching);
  const pinch = {
    x: (points[4].x + points[8].x) / 2,
    y: (points[4].y + points[8].y) / 2,
  };
  const hull = convexHull(points);
  return {
    key,
    label,
    points,
    hull,
    bounds: getBounds(hull),
    palmScale,
    pinch,
    pinchRatio,
    pinching,
  };
}

function drawEstimatedHandFill(hand, alpha, blur = 0) {
  const expandedHull = expandPolygon(
    hand.hull,
    hand.bounds.center,
    clamp(hand.palmScale * 0.14, 12, 34),
  );
  const palmWidth = distance(hand.points[5], hand.points[17]);
  const fingerWidth = clamp(hand.palmScale * 0.19, 17, 44);
  const jointRadius = fingerWidth * 0.42;

  overlay.save();
  overlay.globalAlpha = alpha;
  void blur;
  overlay.fillStyle = handMaskStyle.fill;
  overlay.strokeStyle = handMaskStyle.fill;
  overlay.lineCap = "round";
  overlay.lineJoin = "round";

  overlay.beginPath();
  expandedHull.forEach((point, index) => {
    if (index === 0) overlay.moveTo(point.x, point.y);
    else overlay.lineTo(point.x, point.y);
  });
  overlay.closePath();
  overlay.fill();

  overlay.lineWidth = Math.max(fingerWidth, palmWidth * 0.24);
  for (const [start, end] of handConnections) {
    overlay.beginPath();
    overlay.moveTo(hand.points[start].x, hand.points[start].y);
    overlay.lineTo(hand.points[end].x, hand.points[end].y);
    overlay.stroke();
  }

  for (const pointIndex of skeletonJointIndices) {
    const point = hand.points[pointIndex];
    overlay.beginPath();
    overlay.arc(point.x, point.y, jointRadius, 0, Math.PI * 2);
    overlay.fill();
  }
  overlay.restore();
}

function traceElasticPatch(base, tip, endWidth, tension) {
  const origin = base.contact;
  const vector = getVector(origin, tip);
  const { unit, normal, length } = vector;
  const startLeft = base.left;
  const startRight = base.right;
  const startWidth = Math.max(10, distance(startLeft, startRight) * 0.5);
  const endLeft = {
    x: tip.x + normal.x * endWidth,
    y: tip.y + normal.y * endWidth,
  };
  const endRight = {
    x: tip.x - normal.x * endWidth,
    y: tip.y - normal.y * endWidth,
  };
  const controlLength = Math.max(24, length * (0.28 + tension * 0.14));
  const rootPull = 0.16 + tension * 0.08;
  const tipPull = 0.54 + tension * 0.16;

  overlay.beginPath();
  overlay.moveTo(startLeft.x, startLeft.y);
  overlay.bezierCurveTo(
    origin.x + unit.x * controlLength + normal.x * startWidth * rootPull,
    origin.y + unit.y * controlLength + normal.y * startWidth * rootPull,
    tip.x - unit.x * controlLength * 0.46 + normal.x * endWidth * tipPull,
    tip.y - unit.y * controlLength * 0.46 + normal.y * endWidth * tipPull,
    endLeft.x,
    endLeft.y,
  );
  overlay.quadraticCurveTo(
    tip.x + unit.x * endWidth * 0.28,
    tip.y + unit.y * endWidth * 0.28,
    endRight.x,
    endRight.y,
  );
  overlay.bezierCurveTo(
    tip.x - unit.x * controlLength * 0.46 - normal.x * endWidth * tipPull,
    tip.y - unit.y * controlLength * 0.46 - normal.y * endWidth * tipPull,
    origin.x + unit.x * controlLength - normal.x * startWidth * rootPull,
    origin.y + unit.y * controlLength - normal.y * startWidth * rootPull,
    startRight.x,
    startRight.y,
  );
  overlay.lineTo(origin.x, origin.y);
  overlay.lineTo(startLeft.x, startLeft.y);
  overlay.closePath();
}

function drawElasticMaskPull(hand, grip = appState.grip) {
  if (!grip.active || hand.key !== grip.targetKey) return;

  const contact = getGripAnchorOnHand(hand, grip);
  const tip = getGripTip(contact, grip);
  const drag = { x: tip.x - contact.x, y: tip.y - contact.y };
  const pullLength = Math.hypot(drag.x, drag.y);
  if (pullLength < 3) return;

  const base = getGripBaseOnHand(hand, tip, grip);
  const tension = appState.tuning.tensionGain;
  const widthGain = appState.tuning.widthGain;
  const pullRatio = clamp(pullLength / Math.max(80, hand.palmScale * 1.25), 0, 1);
  const baseWidth = clamp(distance(base.left, base.right) * 0.55 * widthGain, 16, 64);
  const tipWidth = clamp(baseWidth * (0.66 - tension * 0.08 - pullRatio * (0.1 + tension * 0.08)), 8, 38);
  const gradient = overlay.createLinearGradient(base.contact.x, base.contact.y, tip.x, tip.y);
  gradient.addColorStop(0, "rgba(25, 230, 255, 0.72)");
  gradient.addColorStop(0.55, "rgba(25, 230, 255, 0.5)");
  gradient.addColorStop(1, "rgba(25, 230, 255, 0.2)");

  overlay.save();
  overlay.fillStyle = gradient;
  traceElasticPatch(base, tip, tipWidth, tension);
  overlay.fill();
  overlay.restore();

  overlay.save();
  overlay.lineCap = "round";
  overlay.globalAlpha = 0.58;
  overlay.strokeStyle = "rgba(223, 255, 234, 0.55)";
  overlay.lineWidth = clamp(baseWidth * 0.18, 3, 8);
  overlay.beginPath();
  overlay.moveTo(base.contact.x, base.contact.y);
  overlay.quadraticCurveTo(
    base.contact.x + drag.x * 0.48,
    base.contact.y + drag.y * 0.48 - pullLength * 0.02,
    tip.x,
    tip.y,
  );
  overlay.stroke();
  overlay.restore();
}

function drawHandMask(hand, emphasized) {
  if (!appState.maskEnabled) return;
  const activeGrips = appState.grips.length ? appState.grips : [appState.grip];
  for (const grip of activeGrips) {
    drawElasticMaskPull(hand, grip);
  }
  drawEstimatedHandFill(hand, emphasized ? handMaskStyle.targetAlpha : handMaskStyle.baseAlpha, 0);

  overlay.save();
  overlay.globalAlpha = emphasized ? 0.32 : 0.22;
  overlay.setLineDash([8, 7]);
  overlay.lineWidth = 1.5;
  overlay.strokeStyle = handMaskStyle.edge;
  overlay.beginPath();
  hand.hull.forEach((point, index) => {
    if (index === 0) overlay.moveTo(point.x, point.y);
    else overlay.lineTo(point.x, point.y);
  });
  overlay.closePath();
  overlay.stroke();
  overlay.restore();
}

function updateMaskFromHand(hand, grip = appState.grip) {
  const padding = Math.max(32, hand.palmScale * 0.34);
  grip.maskCenter = hand.bounds.center;
  grip.maskRadius = {
    x: Math.max(90, hand.bounds.radius.x + padding),
    y: Math.max(90, hand.bounds.radius.y + padding),
  };
  grip.effectRadius = clamp(hand.palmScale * 1.15, 95, 210);
}

function releaseGrip(grip = appState.grip) {
  grip.active = false;
  grip.pullerKey = null;
  grip.targetKey = null;
  grip.rawDrag = { x: 0, y: 0 };
}

function updateGripDrag(grip, puller, target) {
  const { width, height } = getStageSize();
  const maxPull = Math.min(width, height) * 0.44;
  const dx = puller.pinch.x - grip.startPinch.x;
  const dy = puller.pinch.y - grip.startPinch.y;
  const length = Math.hypot(dx, dy);
  const scale = length > maxPull ? maxPull / length : 1;
  grip.rawDrag = { x: dx * scale, y: dy * scale };
  grip.anchor = getGripAnchorOnHand(target, grip);
  updateMaskFromHand(target, grip);
}

function createGripFromCandidate(puller, target) {
  const grip = createGrip();
  grip.active = true;
  grip.pullerKey = puller.key;
  grip.targetKey = target.key;
  attachGripToTarget(puller.pinch, target, grip);
  grip.startPinch = { ...puller.pinch };
  grip.rawDrag = { x: 0, y: 0 };
  updateMaskFromHand(target, grip);
  return grip;
}

function refreshPrimaryGrip() {
  appState.grip = appState.grips[0] || createGrip();
  appState.visualDrag = appState.grip.active ? { ...appState.grip.rawDrag } : { x: 0, y: 0 };
}

function updateGrips(hands) {
  const activeGrips = [];
  const usedPullers = new Set();
  const usedTargets = new Set();

  for (const grip of appState.grips) {
    const puller = hands.find((hand) => hand.key === grip.pullerKey);
    const target = hands.find((hand) => hand.key === grip.targetKey);
    if (!puller || !target || !puller.pinching) continue;

    updateGripDrag(grip, puller, target);
    activeGrips.push(grip);
    usedPullers.add(grip.pullerKey);
    usedTargets.add(grip.targetKey);
  }

  const candidates = [];
  for (const puller of hands) {
    if (!puller.pinching) continue;
    if (usedPullers.has(puller.key) || usedTargets.has(puller.key)) continue;
    for (const target of hands) {
      if (puller.key === target.key) continue;
      if (usedPullers.has(target.key) || usedTargets.has(target.key)) continue;
      const contactDistance = distanceToHull(puller.pinch, target.hull);
      const threshold = Math.max(24, target.palmScale * 0.38);
      if (contactDistance <= threshold) {
        candidates.push({ puller, target, score: contactDistance });
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  const maxGrips = Math.max(1, Math.floor(hands.length / 2));
  for (const { puller, target } of candidates) {
    if (activeGrips.length >= maxGrips) break;
    if (usedPullers.has(puller.key) || usedTargets.has(puller.key)) continue;
    if (usedPullers.has(target.key) || usedTargets.has(target.key)) continue;

    activeGrips.push(createGripFromCandidate(puller, target));
    usedPullers.add(puller.key);
    usedTargets.add(target.key);
  }

  appState.grips = activeGrips;
  refreshPrimaryGrip();
}

function processHands(results) {
  const landmarks = results.multiHandLandmarks || [];
  const handedness = results.multiHandedness || [];
  appState.hands = landmarks.map((handLandmarks, index) =>
    describeHand(handLandmarks, handedness[index], index),
  );
  updateGrips(appState.hands);
}

function drawHand(hand, color, emphasized) {
  overlay.save();
  overlay.lineCap = "round";
  overlay.lineJoin = "round";

  overlay.lineWidth = emphasized ? 3 : 2;
  overlay.strokeStyle = color;
  for (const [start, end] of handConnections) {
    overlay.beginPath();
    overlay.moveTo(hand.points[start].x, hand.points[start].y);
    overlay.lineTo(hand.points[end].x, hand.points[end].y);
    overlay.stroke();
  }

  for (const pointIndex of skeletonJointIndices) {
    const point = hand.points[pointIndex];
    overlay.beginPath();
    overlay.arc(point.x, point.y, 3, 0, Math.PI * 2);
    overlay.fillStyle = color;
    overlay.fill();
  }

  if (emphasized) {
    overlay.setLineDash([7, 7]);
    overlay.lineWidth = 1.5;
    overlay.strokeStyle = "rgba(186, 255, 215, 0.72)";
    overlay.beginPath();
    hand.hull.forEach((point, index) => {
      if (index === 0) overlay.moveTo(point.x, point.y);
      else overlay.lineTo(point.x, point.y);
    });
    overlay.closePath();
    overlay.stroke();
  }

  if (hand.pinching || emphasized) {
    overlay.beginPath();
    overlay.arc(hand.pinch.x, hand.pinch.y, hand.pinching ? 11 : 7, 0, Math.PI * 2);
    overlay.fillStyle = hand.pinching ? color : "rgba(255, 255, 255, 0.58)";
    overlay.fill();
    overlay.lineWidth = 2;
    overlay.strokeStyle = "rgba(7, 10, 11, 0.7)";
    overlay.stroke();
  }
  overlay.restore();
}

function drawGripGuide(grip = appState.grip) {
  const target = appState.hands.find((hand) => hand.key === grip.targetKey);
  const anchor = target ? getGripAnchorOnHand(target, grip) : grip.anchor;
  const tip = getGripTip(anchor, grip);
  const pullLength = distance(anchor, tip);
  if (pullLength < 1 && !grip.active) return;

  overlay.save();
  overlay.lineCap = "round";
  overlay.shadowBlur = 18;
  overlay.shadowColor = "rgba(255, 107, 177, 0.42)";
  overlay.strokeStyle = "rgba(255, 143, 189, 0.92)";
  overlay.lineWidth = 2;
  overlay.beginPath();
  overlay.moveTo(anchor.x, anchor.y);
  overlay.lineTo(tip.x, tip.y);
  overlay.stroke();

  overlay.shadowBlur = 0;
  overlay.beginPath();
  overlay.arc(anchor.x, anchor.y, 13, 0, Math.PI * 2);
  overlay.strokeStyle = "rgba(186, 255, 215, 0.92)";
  overlay.lineWidth = 2;
  overlay.stroke();

  overlay.beginPath();
  overlay.arc(tip.x, tip.y, 8 + Math.min(8, pullLength * 0.025), 0, Math.PI * 2);
  overlay.fillStyle = "#ff8fbd";
  overlay.fill();
  overlay.strokeStyle = "rgba(255, 255, 255, 0.72)";
  overlay.lineWidth = 1.5;
  overlay.stroke();
  overlay.restore();
}

function drawOverlay() {
  const { width, height } = getStageSize();
  overlay.clearRect(0, 0, width, height);
  const activeGrips = appState.grips.length ? appState.grips : [appState.grip];
  const pullerKeys = new Set(activeGrips.filter((grip) => grip.active).map((grip) => grip.pullerKey));
  const targetKeys = new Set(activeGrips.filter((grip) => grip.active).map((grip) => grip.targetKey));

  for (const hand of appState.hands) {
    drawHandMask(hand, targetKeys.has(hand.key));
  }

  for (const hand of appState.hands) {
    const isPuller = pullerKeys.has(hand.key);
    const isTarget = targetKeys.has(hand.key);
    const color = isPuller ? "#ff8fbd" : isTarget ? "#9de9ff" : "rgba(230, 255, 240, 0.68)";
    drawHand(hand, color, isTarget);
  }

  for (const grip of activeGrips) {
    drawGripGuide(grip);
  }
}

function updateInterface() {
  const target = appState.hands.find((hand) => hand.key === appState.grip.targetKey);
  const contact = target ? getGripAnchorOnHand(target, appState.grip) : null;
  const activeGripCount = appState.grips.length || (appState.grip.active ? 1 : 0);
  const pullLength =
    appState.grip.active && contact
      ? distance(contact, getGripTip(contact, appState.grip))
      : Math.hypot(appState.visualDrag.x, appState.visualDrag.y) * appState.tuning.stretchGain;
  const stretch = 1 + pullLength / Math.max(100, appState.grip.effectRadius * 1.08);
  trackingValue.textContent = demoMode ? "DEMO" : `${appState.hands.length} HANDS`;
  modelValue.textContent = appState.maskEnabled ? `${handModel.label}+MASK` : handModel.label;
  accountValue.textContent = accountName.toUpperCase();
  gripValue.textContent = activeGripCount > 1 ? `${activeGripCount} LOCKED` : appState.grip.active ? "LOCKED" : "OPEN";
  pullValue.textContent = `${String(Math.round(pullLength)).padStart(3, "0")} PX`;
  stretchValue.textContent = `${stretch.toFixed(2)}×`;
  pullBar.style.width = `${clamp((pullLength / 300) * 100, 0, 100)}%`;

  stateDot.classList.toggle("is-ready", !appState.grip.active && (demoMode || appState.hands.length >= 2));
  stateDot.classList.toggle("is-grabbed", activeGripCount > 0);
  stage.classList.toggle("is-looking-for-hands", !demoMode && appState.hands.length === 0);

  if (demoMode) {
    message.textContent = appState.grip.active
      ? "そのままドラッグして皮膚を伸ばします"
      : "中央の手をドラッグして変形を試せます";
  } else if (appState.hands.length === 0) {
    message.textContent = "手をかざしてみよう";
  } else if (appState.hands.length < 2) {
    message.textContent = "もう片方の手も画面に入れてください";
  } else if (activeGripCount > 0) {
    message.textContent =
      activeGripCount > 1
        ? `${activeGripCount}組で同時に引っ張っています。指を離すと戻ります`
        : "つまんだ指を動かすと手の色膜が伸びます。指を離すと戻ります";
  } else {
    message.textContent = "それぞれ親指と人差し指で、近くの手の皮膚をつまんでください";
  }
}

function drawDemoScene() {
  const context = demoContext;
  const width = demoCanvas.width;
  const height = demoCanvas.height;
  const background = context.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, "#283235");
  background.addColorStop(0.55, "#152124");
  background.addColorStop(1, "#101719");
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);

  context.save();
  context.globalAlpha = 0.13;
  context.strokeStyle = "#c5ffe0";
  for (let x = -height; x < width + height; x += 52) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x - height, height);
    context.stroke();
  }
  context.restore();

  context.save();
  context.translate(width * 0.5, height * 0.61);
  context.rotate(-0.08);
  context.shadowColor = "rgba(0, 0, 0, 0.36)";
  context.shadowBlur = 45;
  const skin = context.createRadialGradient(-80, -90, 10, 0, 20, 390);
  skin.addColorStop(0, "#ffd2b7");
  skin.addColorStop(0.58, "#d89879");
  skin.addColorStop(1, "#965f4e");
  context.fillStyle = skin;
  context.beginPath();
  context.moveTo(-430, 90);
  context.bezierCurveTo(-330, -15, -245, -150, -100, -172);
  context.bezierCurveTo(70, -198, 275, -146, 408, -18);
  context.bezierCurveTo(470, 41, 426, 166, 330, 210);
  context.bezierCurveTo(165, 286, -86, 265, -265, 221);
  context.bezierCurveTo(-352, 198, -420, 153, -430, 90);
  context.fill();

  context.globalAlpha = 0.24;
  context.strokeStyle = "#724c40";
  context.lineWidth = 4;
  for (let index = 0; index < 4; index += 1) {
    context.beginPath();
    context.moveTo(-155 + index * 80, -132);
    context.bezierCurveTo(-120 + index * 80, -60, -120 + index * 72, 12, -88 + index * 68, 84);
    context.stroke();
  }
  context.restore();

  appState.sourceReady = true;
}

function updateSpring(deltaTime) {
  const target = appState.grip.active ? appState.grip.rawDrag : { x: 0, y: 0 };
  const response = appState.grip.active ? 19 : 3.5;
  const amount = 1 - Math.exp(-response * deltaTime);
  appState.visualDrag.x = mix(appState.visualDrag.x, target.x, amount);
  appState.visualDrag.y = mix(appState.visualDrag.y, target.y, amount);
  if (!appState.grip.active && Math.hypot(appState.visualDrag.x, appState.visualDrag.y) < 0.15) {
    appState.visualDrag = { x: 0, y: 0 };
  }
}

function frame(now) {
  resizeCanvases();
  const deltaTime = Math.min(0.05, (now - appState.lastTime) / 1000);
  appState.lastTime = now;
  updateSpring(deltaTime);

  let source = null;
  if (demoMode) {
    if (!appState.sourceReady) drawDemoScene();
    source = demoCanvas;
  } else if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    source = video;
    appState.sourceReady = true;
  }

  if (warpRenderer) {
    const shouldUploadTexture = !demoMode || !appState.demoTextureUploaded;
    warpRenderer.render(source, appState, shouldUploadTexture);
    if (demoMode && source) appState.demoTextureUploaded = true;
  }
  drawOverlay();
  updateInterface();
  requestAnimationFrame(frame);
}

function stagePoint(event) {
  const rect = stage.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function beginDemoPull(event) {
  if (!demoMode) return;
  const point = stagePoint(event);
  const { width, height } = getStageSize();
  const center = { x: width * 0.5, y: height * 0.61 };
  if (distance(point, center) > Math.min(width, height) * 0.35) return;
  stage.setPointerCapture(event.pointerId);
  appState.grip.active = true;
  appState.grip.anchor = point;
  appState.grip.startPinch = point;
  appState.grip.rawDrag = { x: 0, y: 0 };
  appState.grip.maskCenter = center;
  appState.grip.maskRadius = { x: width * 0.34, y: height * 0.28 };
  appState.grip.effectRadius = clamp(Math.min(width, height) * 0.2, 110, 190);
}

function moveDemoPull(event) {
  if (!demoMode || !appState.grip.active) return;
  const point = stagePoint(event);
  const dx = point.x - appState.grip.startPinch.x;
  const dy = point.y - appState.grip.startPinch.y;
  const maxPull = Math.min(getStageSize().width, getStageSize().height) * 0.42;
  const length = Math.hypot(dx, dy);
  const scale = length > maxPull ? maxPull / length : 1;
  appState.grip.rawDrag = { x: dx * scale, y: dy * scale };
}

function endDemoPull(event) {
  if (!demoMode || !appState.grip.active) return;
  if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
  releaseGrip();
}

async function startCamera() {
  if (demoMode) return;
  if (!window.Hands || !window.Camera) {
    message.textContent = "手検出ライブラリを読み込めませんでした。ネットワーク接続を確認してください";
    return;
  }

  const hands = new Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
  });
  hands.setOptions({
    maxNumHands: 4,
    modelComplexity: handModel.complexity,
    minDetectionConfidence: 0.68,
    minTrackingConfidence: 0.58,
    selfieMode: false,
  });
  hands.onResults(processHands);

  const camera = new Camera(video, {
    onFrame: async () => {
      await hands.send({ image: video });
    },
    width: 960,
    height: 540,
  });
  await camera.start();
}

function formatGain(value) {
  return `${Number(value).toFixed(2)}x`;
}

function bindTuningSlider(input, output, key) {
  const update = () => {
    const value = Number(input.value);
    appState.tuning[key] = value;
    output.value = formatGain(value);
  };
  input.addEventListener("input", update);
  update();
}

maskButton.addEventListener("click", () => {
  appState.maskEnabled = !appState.maskEnabled;
  maskButton.classList.toggle("is-active", appState.maskEnabled);
  maskButton.textContent = appState.maskEnabled ? "塗り ON" : "塗り OFF";
});

demoButton.addEventListener("click", () => {
  const nextUrl = new URL(window.location.href);
  if (demoMode) nextUrl.searchParams.delete("demo");
  else nextUrl.searchParams.set("demo", "1");
  window.location.href = nextUrl.toString();
});

demoButton.classList.toggle("is-active", demoMode);
demoButton.textContent = demoMode ? "カメラ" : "デモ";
bindTuningSlider(stretchGainInput, stretchGainValue, "stretchGain");
bindTuningSlider(tensionGainInput, tensionGainValue, "tensionGain");
bindTuningSlider(widthGainInput, widthGainValue, "widthGain");
stage.addEventListener("pointerdown", beginDemoPull);
stage.addEventListener("pointermove", moveDemoPull);
stage.addEventListener("pointerup", endDemoPull);
stage.addEventListener("pointercancel", endDemoPull);
window.addEventListener("resize", resizeCanvases);

resizeCanvases();
requestAnimationFrame(frame);
startCamera().catch((error) => {
  message.textContent = `カメラを開始できませんでした: ${error.message}`;
});
