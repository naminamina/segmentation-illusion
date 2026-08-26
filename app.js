const stage = document.querySelector("#stage");
const video = document.querySelector("#camera");
const warpCanvas = document.querySelector("#warp");
const overlayCanvas = document.querySelector("#overlay");
const overlay = overlayCanvas.getContext("2d");
const message = document.querySelector("#message");
const stateDot = document.querySelector("#stateDot");
const maskButton = document.querySelector("#maskButton");
const backsideButton = document.querySelector("#backsideButton");
const mouthModeButton = document.querySelector("#mouthModeButton");
const stretchValue = document.querySelector("#stretchValue");
const stretchGainInput = document.querySelector("#stretchGain");
const tensionGainInput = document.querySelector("#tensionGain");
const widthGainInput = document.querySelector("#widthGain");
const stretchGainValue = document.querySelector("#stretchGainValue");
const tensionGainValue = document.querySelector("#tensionGainValue");
const widthGainValue = document.querySelector("#widthGainValue");

const handModel = {
  label: "FAST",
  complexity: 0,
};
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
  solidFill: "#006fff",
  edge: "#dfffea",
  baseAlpha: 0.32,
  targetAlpha: 0.4,
  glowAlpha: 0,
  glowBlur: 0,
};
const skeletonJointIndices = [0, 4, 8, 12, 16, 20];

const appState = {
  hands: [],
  bodyTargets: [],
  faceTargets: [],
  targetMode: "body",
  solidPaintEnabled: false,
  backsideEnabled: true,
  sourceReady: false,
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
    targetSnapshot: null,
    anchor: { x: 0, y: 0 },
    attachIndex: 9,
    baseIndices: [5, 9],
    attachOffset: { x: 0, y: 0 },
    startPinch: { x: 0, y: 0 },
    lastPullerPinch: { x: 0, y: 0 },
    rawDrag: { x: 0, y: 0 },
    releaseFrames: 0,
    maskCenter: { x: 0, y: 0 },
    maskRadius: { x: 160, y: 160 },
    effectRadius: 150,
  };
}

const pinchMemory = new Map();
const gripReleaseGraceFrames = 8;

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
    z: landmark.z || 0,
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

function getPalmSurfacePoints(points, palmScale) {
  const wrist = points[0];
  const indexBase = points[5];
  const middleBase = points[9];
  const ringBase = points[13];
  const pinkyBase = points[17];
  if (!wrist || !indexBase || !middleBase || !ringBase || !pinkyBase) return points;

  const knuckleCenter = {
    x: (indexBase.x + middleBase.x + ringBase.x + pinkyBase.x) / 4,
    y: (indexBase.y + middleBase.y + ringBase.y + pinkyBase.y) / 4,
  };
  const wristDirection = getVector(knuckleCenter, wrist).unit;
  const sideDirection = getVector(pinkyBase, indexBase).unit;
  const lowerReach = clamp(palmScale * 0.34, 20, 62);
  const wristWidth = clamp(distance(indexBase, pinkyBase) * 0.48, 28, 82);
  const lowerWidth = wristWidth * 0.76;
  const wristInset = lowerReach * 0.12;
  const lowerCenter = {
    x: wrist.x + wristDirection.x * lowerReach,
    y: wrist.y + wristDirection.y * lowerReach,
  };
  const lowerShoulder = {
    x: wrist.x + wristDirection.x * wristInset,
    y: wrist.y + wristDirection.y * wristInset,
  };

  return [
    ...points,
    {
      x: lowerShoulder.x + sideDirection.x * wristWidth * 0.5,
      y: lowerShoulder.y + sideDirection.y * wristWidth * 0.5,
    },
    {
      x: lowerShoulder.x - sideDirection.x * wristWidth * 0.5,
      y: lowerShoulder.y - sideDirection.y * wristWidth * 0.5,
    },
    {
      x: lowerCenter.x + sideDirection.x * lowerWidth * 0.5,
      y: lowerCenter.y + sideDirection.y * lowerWidth * 0.5,
    },
    {
      x: lowerCenter.x - sideDirection.x * lowerWidth * 0.5,
      y: lowerCenter.y - sideDirection.y * lowerWidth * 0.5,
    },
    lowerCenter,
  ];
}

function createEllipsePoints(center, axis, normal, radiusAlong, radiusAcross, count = 12) {
  const points = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    points.push({
      x: center.x + axis.x * Math.cos(angle) * radiusAlong + normal.x * Math.sin(angle) * radiusAcross,
      y: center.y + axis.y * Math.cos(angle) * radiusAlong + normal.y * Math.sin(angle) * radiusAcross,
    });
  }
  return points;
}

function createSurfaceTarget({ key, type, label, points, surfacePoints, palmScale, layerRank = 99 }) {
  const hull = convexHull(surfacePoints);
  return {
    key,
    type,
    label,
    points,
    surfacePoints,
    hull,
    bounds: getBounds(hull),
    palmScale,
    layerRank,
  };
}

function getAverageZ(points) {
  if (!points.length) return 0;
  return points.reduce((sum, point) => sum + (point.z || 0), 0) / points.length;
}

function rankHandsByLayer(hands) {
  const ranked = [...hands].sort((a, b) => {
    const areaA = a.bounds.radius.x * a.bounds.radius.y;
    const areaB = b.bounds.radius.x * b.bounds.radius.y;
    const areaDelta = areaB - areaA;
    if (Math.abs(areaDelta) > 320) return areaDelta;
    return a.depthHint - b.depthHint;
  });
  ranked.forEach((hand, index) => {
    hand.layerRank = index;
  });
}

function getFaceTargetsByType(type) {
  return appState.faceTargets.filter((target) => target.type === type);
}

function getStretchTargets() {
  if (appState.targetMode === "mouth") {
    return getFaceTargetsByType("mouth");
  }
  return [
    ...appState.hands,
    ...appState.bodyTargets,
    ...appState.faceTargets.filter((target) => target.type !== "mouth"),
  ];
}

function getAllDetectedTargets() {
  return [...appState.hands, ...appState.bodyTargets, ...appState.faceTargets];
}

function getTargetByKey(key) {
  return getAllDetectedTargets().find((target) => target.key === key) || null;
}

function getDrawableTargets(activeGrips) {
  const targets = getStretchTargets();
  const seen = new Set(targets.map((target) => target.key));
  for (const grip of activeGrips) {
    if (grip.active && grip.targetSnapshot && !seen.has(grip.targetSnapshot.key)) {
      targets.push(grip.targetSnapshot);
      seen.add(grip.targetSnapshot.key);
    }
  }
  return targets;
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
  const surfacePoints = target.surfacePoints || target.points;
  const attachIndex = getNearestPointIndex(point, surfacePoints);
  const attachPoint = surfacePoints[attachIndex];
  const baseIndices = getNearestPointPair(
    point,
    surfacePoints,
    Math.max(12, target.palmScale * 0.16),
  );
  grip.attachIndex = attachIndex;
  grip.baseIndices = baseIndices;
  grip.attachOffset = {
    x: point.x - attachPoint.x,
    y: point.y - attachPoint.y,
  };
  grip.anchor = point;
}

function getGripAnchorOnHand(hand, grip = appState.grip) {
  const surfacePoints = hand.surfacePoints || hand.points;
  const attachPoint = surfacePoints[grip.attachIndex] || hand.bounds.center;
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
  const surfacePoints = hand.surfacePoints || hand.points;
  const basePoints = grip.baseIndices.map((index) => surfacePoints[index] || contact);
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
  if (grip.lastPullerPinch) {
    return {
      x: contact.x + (grip.lastPullerPinch.x - contact.x) * appState.tuning.stretchGain,
      y: contact.y + (grip.lastPullerPinch.y - contact.y) * appState.tuning.stretchGain,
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
  const surfacePoints = getPalmSurfacePoints(points, palmScale);
  const pinchDistance = distance(points[4], points[8]);
  const pinchRatio = pinchDistance / Math.max(1, palmScale);
  const wasPinching = pinchMemory.get(key) || false;
  const pinching = pinchRatio < (wasPinching ? 0.58 : 0.42);
  pinchMemory.set(key, pinching);
  const pinch = {
    x: (points[4].x + points[8].x) / 2,
    y: (points[4].y + points[8].y) / 2,
  };
  const hull = convexHull(surfacePoints);
  return {
    key,
    type: "hand",
    label,
    points,
    surfacePoints,
    hull,
    bounds: getBounds(hull),
    palmScale,
    depthHint: getAverageZ(points),
    layerRank: 99,
    pinch,
    pinchRatio,
    pinching,
  };
}

function makeElbowTarget(landmarks, side, elbowIndex, shoulderIndex, wristIndex) {
  const elbowLandmark = landmarks[elbowIndex];
  const shoulderLandmark = landmarks[shoulderIndex];
  const wristLandmark = landmarks[wristIndex];
  const visible =
    elbowLandmark &&
    shoulderLandmark &&
    wristLandmark &&
    (elbowLandmark.visibility ?? 1) > 0.48 &&
    (shoulderLandmark.visibility ?? 1) > 0.38 &&
    (wristLandmark.visibility ?? 1) > 0.32;
  if (!visible) return null;

  const elbow = toScreenPoint(elbowLandmark);
  const shoulder = toScreenPoint(shoulderLandmark);
  const wrist = toScreenPoint(wristLandmark);
  const armVector = getVector(shoulder, wrist);
  const upperLength = distance(shoulder, elbow);
  const lowerLength = distance(elbow, wrist);
  const scale = clamp((upperLength + lowerLength) * 0.34, 34, 112);
  const along = armVector.unit;
  const across = armVector.normal;
  const jointPoints = createEllipsePoints(elbow, along, across, scale * 0.44, scale * 0.34, 12);
  const surfacePoints = [
    ...jointPoints,
    {
      x: elbow.x + along.x * scale * 0.66,
      y: elbow.y + along.y * scale * 0.66,
    },
    {
      x: elbow.x - along.x * scale * 0.66,
      y: elbow.y - along.y * scale * 0.66,
    },
  ];

  return createSurfaceTarget({
    key: `elbow-${side}`,
    type: "elbow",
    label: side === "left" ? "左肘" : "右肘",
    points: [elbow, shoulder, wrist],
    surfacePoints,
    palmScale: scale,
    layerRank: 30,
  });
}

function describePoseTargets(landmarks) {
  if (!landmarks?.length) return [];
  return [
    makeElbowTarget(landmarks, "left", 13, 11, 15),
    makeElbowTarget(landmarks, "right", 14, 12, 16),
  ].filter(Boolean);
}

function getFacePoint(landmarks, index) {
  return landmarks[index] ? toScreenPoint(landmarks[index]) : null;
}

function createMouthTarget(landmarks, faceScale) {
  const mouthIndices = [
    61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40,
    185, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81,
    80, 191,
  ];
  const mouthPoints = mouthIndices.map((index) => getFacePoint(landmarks, index)).filter(Boolean);
  const upperLip = getFacePoint(landmarks, 13);
  const lowerLip = getFacePoint(landmarks, 14);
  const leftMouth = getFacePoint(landmarks, 61) || getFacePoint(landmarks, 78);
  const rightMouth = getFacePoint(landmarks, 291) || getFacePoint(landmarks, 308);
  if (!upperLip || !lowerLip || !leftMouth || !rightMouth || mouthPoints.length < 8) return null;

  const mouthAxis = getVector(leftMouth, rightMouth);
  const mouthWidth = distance(leftMouth, rightMouth);
  const mouthBounds = getBounds(mouthPoints);
  const mouthHeight = Math.max(distance(upperLip, lowerLip), mouthBounds.radius.y * 2);
  const padding = clamp(faceScale * 0.032, 8, 24);
  const surfacePoints = [
    ...expandPolygon(mouthPoints, mouthBounds.center, padding),
    ...createEllipsePoints(
      mouthBounds.center,
      mouthAxis.unit,
      mouthAxis.normal,
      clamp(mouthWidth * 0.62, 34, 90),
      clamp(Math.max(mouthHeight * 1.1, faceScale * 0.08), 20, 60),
      14,
    ),
  ];

  return createSurfaceTarget({
    key: "mouth-0",
    type: "mouth",
    label: "口まわり",
    points: mouthPoints,
    surfacePoints,
    palmScale: clamp(Math.max(mouthWidth, mouthHeight * 3), 44, 150),
    layerRank: 20,
  });
}

function createChinTarget(landmarks, faceScale) {
  const chinIndices = [152, 148, 176, 149, 150, 136, 172, 377, 400, 378, 379, 365, 397];
  const chinPoints = chinIndices.map((index) => getFacePoint(landmarks, index)).filter(Boolean);
  const chin = getFacePoint(landmarks, 152);
  if (!chin || chinPoints.length < 4) return null;

  const leftJaw = getFacePoint(landmarks, 172) || getFacePoint(landmarks, 234);
  const rightJaw = getFacePoint(landmarks, 397) || getFacePoint(landmarks, 454);
  const jawVector = leftJaw && rightJaw ? getVector(leftJaw, rightJaw) : { unit: { x: 1, y: 0 }, normal: { x: 0, y: 1 } };
  const expanded = expandPolygon(
    chinPoints,
    getBounds(chinPoints).center,
    clamp(faceScale * 0.018, 4, 12),
  );
  const surfacePoints = [
    ...expanded,
    ...createEllipsePoints(
      chin,
      jawVector.unit,
      jawVector.normal,
      clamp(faceScale * 0.08, 18, 42),
      clamp(faceScale * 0.055, 12, 32),
      10,
    ),
  ];

  return createSurfaceTarget({
    key: "chin-0",
    type: "chin",
    label: "顎",
    points: chinPoints,
    surfacePoints,
    palmScale: clamp(faceScale * 0.24, 42, 140),
    layerRank: 20,
  });
}

function describeFaceTargets(landmarks) {
  if (!landmarks?.length) return [];
  const leftFace = getFacePoint(landmarks, 234);
  const rightFace = getFacePoint(landmarks, 454);
  const faceScale = leftFace && rightFace ? distance(leftFace, rightFace) : 220;
  return [createChinTarget(landmarks, faceScale), createMouthTarget(landmarks, faceScale)].filter(
    Boolean,
  );
}

function drawEstimatedHandFill(hand, alpha, blur = 0, fill = handMaskStyle.fill) {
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
  overlay.fillStyle = fill;
  overlay.strokeStyle = fill;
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

function getTargetFill(target, emphasized = false) {
  if (target.type === "mouth") return emphasized ? "#ff8fbd" : "rgba(255, 143, 189, 0.72)";
  if (target.type === "chin") return emphasized ? "#65f7ff" : "rgba(101, 247, 255, 0.5)";
  if (target.type === "elbow") return emphasized ? "#baffd7" : "rgba(186, 255, 215, 0.46)";
  return handMaskStyle.fill;
}

function drawEstimatedSurfaceFill(target, emphasized) {
  if (target.type === "hand") {
    const alpha = emphasized ? handMaskStyle.targetAlpha : handMaskStyle.baseAlpha;
    drawEstimatedHandFill(target, alpha, 0);
    return;
  }

  overlay.save();
  overlay.globalAlpha = emphasized ? 0.42 : 0.24;
  overlay.fillStyle = getTargetFill(target, emphasized);
  overlay.strokeStyle = emphasized ? "rgba(223, 255, 234, 0.74)" : "rgba(223, 255, 234, 0.32)";
  overlay.lineJoin = "round";
  overlay.beginPath();
  target.hull.forEach((point, index) => {
    if (index === 0) overlay.moveTo(point.x, point.y);
    else overlay.lineTo(point.x, point.y);
  });
  overlay.closePath();
  overlay.fill();
  overlay.lineWidth = emphasized ? 2.5 : 1.5;
  overlay.setLineDash(emphasized ? [] : [6, 7]);
  overlay.stroke();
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

function getBacksidePalette(target) {
  if (target.type === "mouth") {
    return { accent: "255, 143, 189", edge: "255, 206, 225" };
  }
  if (target.type === "elbow") {
    return { accent: "186, 255, 215", edge: "225, 255, 239" };
  }
  return { accent: "25, 230, 255", edge: "207, 252, 255" };
}

function traceBacksideOpening(base, tip, baseWidth, pullRatio) {
  const vector = getVector(base.contact, tip);
  const center = {
    x: base.contact.x + vector.unit.x * clamp(baseWidth * 0.08, 2, 6),
    y: base.contact.y + vector.unit.y * clamp(baseWidth * 0.08, 2, 6),
  };
  const angle = Math.atan2(vector.normal.y, vector.normal.x);
  const depth = clamp(baseWidth * (0.18 + pullRatio * 0.18), 7, 24);
  overlay.beginPath();
  overlay.ellipse(center.x, center.y, baseWidth * 1.04, depth, angle, 0, Math.PI * 2);
}

function drawScreenBackPull(target, base, tip, tipWidth, baseWidth, tension, pullRatio) {
  const palette = getBacksidePalette(target);
  const vector = getVector(base.contact, tip);
  const { width, height } = getStageSize();

  overlay.save();
  overlay.shadowBlur = 24;
  overlay.shadowColor = "rgba(0, 0, 0, 0.9)";
  overlay.fillStyle = "rgba(0, 3, 5, 0.94)";
  traceBacksideOpening(base, tip, baseWidth, pullRatio);
  overlay.fill();
  overlay.restore();

  overlay.save();
  overlay.shadowBlur = 28;
  overlay.shadowOffsetX = -vector.unit.x * 8;
  overlay.shadowOffsetY = -vector.unit.y * 8;
  overlay.shadowColor = "rgba(0, 0, 0, 0.88)";
  overlay.fillStyle = "rgba(1, 5, 7, 0.96)";
  traceElasticPatch(base, tip, tipWidth, tension);
  overlay.fill();
  overlay.restore();

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    overlay.save();
    traceElasticPatch(base, tip, tipWidth, tension);
    overlay.clip();
    overlay.globalAlpha = 0.58;
    overlay.filter = "brightness(0.3) contrast(1.45) saturate(0.7) hue-rotate(155deg)";
    overlay.translate(width, 0);
    overlay.scale(-1, 1);
    overlay.drawImage(video, 0, 0, width, height);
    overlay.restore();
  }

  overlay.save();
  const depthGradient = overlay.createLinearGradient(base.contact.x, base.contact.y, tip.x, tip.y);
  depthGradient.addColorStop(0, "rgba(0, 2, 4, 0.92)");
  depthGradient.addColorStop(0.28, `rgba(${palette.accent}, 0.12)`);
  depthGradient.addColorStop(0.72, "rgba(5, 13, 17, 0.34)");
  depthGradient.addColorStop(1, `rgba(${palette.accent}, 0.34)`);
  overlay.fillStyle = depthGradient;
  traceElasticPatch(base, tip, tipWidth, tension);
  overlay.fill();
  overlay.restore();

  overlay.save();
  traceElasticPatch(base, tip, tipWidth, tension);
  overlay.clip();
  overlay.lineCap = "round";
  for (let index = 1; index <= 7; index += 1) {
    const amount = index / 8;
    const center = {
      x: base.contact.x + vector.x * amount,
      y: base.contact.y + vector.y * amount,
    };
    const halfWidth = mix(baseWidth * 0.92, tipWidth * 0.9, amount);
    overlay.beginPath();
    overlay.moveTo(center.x + vector.normal.x * halfWidth, center.y + vector.normal.y * halfWidth);
    overlay.lineTo(center.x - vector.normal.x * halfWidth, center.y - vector.normal.y * halfWidth);
    overlay.strokeStyle = `rgba(${palette.edge}, ${0.04 + amount * 0.08})`;
    overlay.lineWidth = index % 2 === 0 ? 1.4 : 0.8;
    overlay.stroke();
  }
  overlay.restore();

  overlay.save();
  overlay.lineJoin = "round";
  overlay.strokeStyle = `rgba(${palette.edge}, 0.68)`;
  overlay.lineWidth = clamp(baseWidth * 0.07, 1.5, 4);
  overlay.shadowBlur = 12;
  overlay.shadowColor = `rgba(${palette.accent}, 0.42)`;
  traceElasticPatch(base, tip, tipWidth, tension);
  overlay.stroke();
  overlay.restore();

  overlay.save();
  traceBacksideOpening(base, tip, baseWidth, pullRatio);
  overlay.strokeStyle = "rgba(0, 0, 0, 0.92)";
  overlay.lineWidth = clamp(baseWidth * 0.24, 5, 13);
  overlay.stroke();
  traceBacksideOpening(base, tip, baseWidth, pullRatio);
  overlay.strokeStyle = `rgba(${palette.edge}, 0.72)`;
  overlay.lineWidth = clamp(baseWidth * 0.07, 1.5, 4);
  overlay.shadowBlur = 14;
  overlay.shadowColor = `rgba(${palette.accent}, 0.5)`;
  overlay.stroke();
  overlay.restore();
}

function drawElasticMaskPull(target, grip = appState.grip, solid = false) {
  if (!grip.active || target.key !== grip.targetKey) return;

  const contact = getGripAnchorOnHand(target, grip);
  const tip = getGripTip(contact, grip);
  const drag = { x: tip.x - contact.x, y: tip.y - contact.y };
  const pullLength = Math.hypot(drag.x, drag.y);
  if (pullLength < 3) return;

  const base = getGripBaseOnHand(target, tip, grip);
  const tension = appState.tuning.tensionGain;
  const widthGain = appState.tuning.widthGain;
  const pullRatio = clamp(pullLength / Math.max(80, target.palmScale * 1.25), 0, 1);
  const baseWidth = clamp(distance(base.left, base.right) * 0.55 * widthGain, 16, 64);
  const tipWidth = clamp(baseWidth * (0.66 - tension * 0.08 - pullRatio * (0.1 + tension * 0.08)), 8, 38);

  if (appState.backsideEnabled) {
    drawScreenBackPull(target, base, tip, tipWidth, baseWidth, tension, pullRatio);
    return;
  }

  overlay.save();
  if (solid) {
    overlay.globalAlpha = 1;
    overlay.fillStyle = handMaskStyle.solidFill;
  } else {
    const gradient = overlay.createLinearGradient(base.contact.x, base.contact.y, tip.x, tip.y);
    gradient.addColorStop(0, "rgba(25, 230, 255, 0.72)");
    gradient.addColorStop(0.55, "rgba(25, 230, 255, 0.5)");
    gradient.addColorStop(1, "rgba(25, 230, 255, 0.2)");
    overlay.fillStyle = gradient;
  }
  traceElasticPatch(base, tip, tipWidth, tension);
  overlay.fill();
  overlay.restore();

  if (solid) return;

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

function drawSurfaceMask(target, emphasized) {
  const solid = appState.solidPaintEnabled;
  const activeGrips = appState.grips.length ? appState.grips : [appState.grip];
  if (solid) {
    if (target.type === "hand") drawEstimatedHandFill(target, 1, 0, handMaskStyle.solidFill);
    else drawEstimatedSurfaceFill(target, true);
    for (const grip of activeGrips) {
      drawElasticMaskPull(target, grip, true);
    }
    return;
  }
  drawEstimatedSurfaceFill(target, emphasized);

  overlay.save();
  overlay.globalAlpha = emphasized ? 0.32 : 0.22;
  overlay.setLineDash([8, 7]);
  overlay.lineWidth = 1.5;
  overlay.strokeStyle = handMaskStyle.edge;
  overlay.beginPath();
  target.hull.forEach((point, index) => {
    if (index === 0) overlay.moveTo(point.x, point.y);
    else overlay.lineTo(point.x, point.y);
  });
  overlay.closePath();
  overlay.stroke();
  overlay.restore();

  for (const grip of activeGrips) {
    drawElasticMaskPull(target, grip, false);
  }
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
  grip.targetSnapshot = null;
  grip.releaseFrames = 0;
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
  grip.lastPullerPinch = { ...puller.pinch };
  grip.releaseFrames = 0;
  grip.targetSnapshot = target;
  updateMaskFromHand(target, grip);
}

function resolveGripPuller(grip, hands, usedPullers) {
  const current = hands.find((hand) => hand.key === grip.pullerKey);
  if (current) return current;

  const lastPinch = grip.lastPullerPinch || grip.startPinch;
  let best = null;
  let bestDistance = Infinity;
  for (const hand of hands) {
    if (!hand.pinching || usedPullers.has(hand.key)) continue;
    const currentDistance = distance(lastPinch, hand.pinch);
    const threshold = Math.max(90, hand.palmScale * 1.8);
    if (currentDistance <= threshold && currentDistance < bestDistance) {
      best = hand;
      bestDistance = currentDistance;
    }
  }
  if (best) {
    grip.pullerKey = best.key;
  }
  return best;
}

function createGripFromCandidate(puller, target) {
  const grip = createGrip();
  grip.active = true;
  grip.pullerKey = puller.key;
  grip.targetKey = target.key;
  grip.targetSnapshot = target;
  attachGripToTarget(puller.pinch, target, grip);
  grip.startPinch = { ...puller.pinch };
  grip.lastPullerPinch = { ...puller.pinch };
  grip.releaseFrames = 0;
  grip.rawDrag = { x: 0, y: 0 };
  updateMaskFromHand(target, grip);
  return grip;
}

function refreshPrimaryGrip() {
  appState.grip = appState.grips[0] || createGrip();
  appState.visualDrag = appState.grip.active ? { ...appState.grip.rawDrag } : { x: 0, y: 0 };
}

function updateGrips(hands, targets = getStretchTargets()) {
  const activeGrips = [];
  const usedPullers = new Set();
  const usedTargets = new Set();

  for (const grip of appState.grips) {
    const puller = resolveGripPuller(grip, hands, usedPullers);
    const target = targets.find((candidate) => candidate.key === grip.targetKey) || grip.targetSnapshot;
    if (!target) continue;
    if (!puller || !puller.pinching) {
      grip.releaseFrames += 1;
      if (grip.releaseFrames <= gripReleaseGraceFrames) {
        activeGrips.push(grip);
        if (puller) usedPullers.add(puller.key);
        usedTargets.add(grip.targetKey);
      }
      continue;
    }

    updateGripDrag(grip, puller, target);
    activeGrips.push(grip);
    usedPullers.add(grip.pullerKey);
    usedTargets.add(grip.targetKey);
  }

  const candidates = [];
  for (const puller of hands) {
    if (!puller.pinching) continue;
    if (usedPullers.has(puller.key) || usedTargets.has(puller.key)) continue;
    for (const target of targets) {
      if (puller.key === target.key) continue;
      if (usedPullers.has(target.key) || usedTargets.has(target.key)) continue;
      const contactDistance = distanceToHull(puller.pinch, target.hull);
      const threshold = Math.max(24, target.palmScale * 0.38);
      if (contactDistance <= threshold) {
        const layerPriority = puller.layerRank ?? 99;
        const score = contactDistance + layerPriority * 7 + (target.type === "hand" ? 0 : 4);
        candidates.push({ puller, target, layerPriority, score });
      }
    }
  }

  candidates.sort((a, b) => a.layerPriority - b.layerPriority || a.score - b.score);
  const maxGrips = Math.max(1, Math.min(4, hands.length));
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
  const hands = landmarks.map((handLandmarks, index) =>
    describeHand(handLandmarks, handedness[index], index),
  );
  rankHandsByLayer(hands);
  appState.hands = hands;
  updateGrips(appState.hands, getStretchTargets());
}

function processPose(results) {
  appState.bodyTargets = describePoseTargets(results.poseLandmarks || []);
}

function processFace(results) {
  const faceLandmarks = results.multiFaceLandmarks?.[0] || [];
  appState.faceTargets = describeFaceTargets(faceLandmarks);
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
  const target = getTargetByKey(grip.targetKey) || grip.targetSnapshot;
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
  const targets = getDrawableTargets(activeGrips);

  for (const target of targets) {
    drawSurfaceMask(target, targetKeys.has(target.key));
  }

  if (!appState.solidPaintEnabled) {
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
}

function updateInterface() {
  const target = getTargetByKey(appState.grip.targetKey) || appState.grip.targetSnapshot;
  const contact = target ? getGripAnchorOnHand(target, appState.grip) : null;
  const activeGripCount = appState.grips.length || (appState.grip.active ? 1 : 0);
  const pullLength =
    appState.grip.active && contact
      ? distance(contact, getGripTip(contact, appState.grip))
      : Math.hypot(appState.visualDrag.x, appState.visualDrag.y) * appState.tuning.stretchGain;
  const stretch = 1 + pullLength / Math.max(100, appState.grip.effectRadius * 1.08);
  stretchValue.textContent = `${stretch.toFixed(2)}×`;

  stateDot.classList.toggle("is-ready", !appState.grip.active && appState.hands.length > 0);
  stateDot.classList.toggle("is-grabbed", activeGripCount > 0);
  stage.classList.toggle("is-guide-visible", activeGripCount === 0);

  if (appState.hands.length === 0) {
    message.textContent = "手をかざしてみよう";
  } else if (activeGripCount > 0) {
    message.textContent = "";
  } else if (appState.targetMode === "mouth") {
    message.textContent = "口まわりだけをつまんで伸ばしてみよう";
  } else {
    message.textContent = "手・肘・顎をつまんで伸ばしてみよう";
  }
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

  const source = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA ? video : null;
  if (source) {
    appState.sourceReady = true;
  }

  if (warpRenderer) {
    warpRenderer.render(source, appState, true);
  }
  drawOverlay();
  updateInterface();
  requestAnimationFrame(frame);
}

async function startCamera() {
  if (!window.Hands || !window.Pose || !window.FaceMesh || !window.Camera) {
    message.textContent = "検出ライブラリを読み込めませんでした。ネットワーク接続を確認してください";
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

  const pose = new Pose({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`,
  });
  pose.setOptions({
    modelComplexity: 0,
    smoothLandmarks: true,
    enableSegmentation: false,
    minDetectionConfidence: 0.55,
    minTrackingConfidence: 0.5,
    selfieMode: false,
  });
  pose.onResults(processPose);

  const faceMesh = new FaceMesh({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
  });
  faceMesh.setOptions({
    maxNumFaces: 1,
    refineLandmarks: false,
    minDetectionConfidence: 0.55,
    minTrackingConfidence: 0.5,
    selfieMode: false,
  });
  faceMesh.onResults(processFace);

  let frameIndex = 0;
  const camera = new Camera(video, {
    onFrame: async () => {
      frameIndex += 1;
      await hands.send({ image: video });
      if (frameIndex % 2 === 0) {
        await pose.send({ image: video });
      }
      if (frameIndex % 3 === 0) {
        await faceMesh.send({ image: video });
      }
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

function updateMouthModeButton() {
  const mouthMode = appState.targetMode === "mouth";
  mouthModeButton.classList.toggle("is-active", mouthMode);
  mouthModeButton.textContent = mouthMode ? "口モード ON" : "口モード OFF";
}

function setTargetMode(mode) {
  appState.targetMode = mode;
  appState.grips = [];
  appState.grip = createGrip();
  appState.visualDrag = { x: 0, y: 0 };
  updateMouthModeButton();
}

maskButton.addEventListener("click", () => {
  appState.solidPaintEnabled = !appState.solidPaintEnabled;
  maskButton.classList.toggle("is-active", appState.solidPaintEnabled);
  maskButton.textContent = appState.solidPaintEnabled ? "塗り ON" : "塗り OFF";
});

backsideButton.addEventListener("click", () => {
  appState.backsideEnabled = !appState.backsideEnabled;
  backsideButton.classList.toggle("is-active", appState.backsideEnabled);
  backsideButton.textContent = appState.backsideEnabled ? "裏面 ON" : "裏面 OFF";
});

mouthModeButton.addEventListener("click", () => {
  setTargetMode(appState.targetMode === "mouth" ? "body" : "mouth");
});

bindTuningSlider(stretchGainInput, stretchGainValue, "stretchGain");
bindTuningSlider(tensionGainInput, tensionGainValue, "tensionGain");
bindTuningSlider(widthGainInput, widthGainValue, "widthGain");
updateMouthModeButton();
window.addEventListener("resize", resizeCanvases);

resizeCanvases();
requestAnimationFrame(frame);
startCamera().catch((error) => {
  message.textContent = `カメラを開始できませんでした: ${error.message}`;
});
