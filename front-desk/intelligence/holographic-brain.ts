import * as T from 'three';

const shellVertex = `
  varying vec3 p;
  varying vec3 n;
  varying vec3 viewRay;
  void main() {
    p = position;
    n = normalize(normalMatrix * normal);
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.);
    viewRay = -viewPosition.xyz;
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const shellFragment = `
  varying vec3 p;
  varying vec3 n;
  varying vec3 viewRay;
  void main() {
    vec3 normal = normalize(n);
    float facing = abs(dot(normal, normalize(viewRay)));
    float rim = pow(1. - facing, 3.);
    float key = max(0., dot(normal, normalize(vec3(-.6, .85, .3))));
    float fill = max(0., dot(normal, normalize(vec3(.8, .1, .25))));
    vec3 violet = mix(vec3(.28, .57, 1.), vec3(1., .39, .83), smoothstep(-1.9, 2., p.x));
    vec3 color = violet * (.15 + key * .34 + fill * .18 + rim * .68);
    gl_FragColor = vec4(color, .55 + rim * .35);
    #include <colorspace_fragment>
  }
`;

// The long axis runs left to right, with both hemispheres visible from an
// oblique side view. Warped folds give the outer surface its own silhouette.
function cortex(p: T.Vector3, hemisphere: number) {
  const { x, y, z } = p;
  const foldAxis = y * 25 + x * 7 + 2.1 * Math.sin(x * 5 + z * 3) + 1.45 * Math.sin(z * 10 - y * 4);
  const grooves = Math.pow(.5 + .5 * Math.sin(foldAxis), 5);
  const secondary = Math.pow(.5 + .5 * Math.sin(x * 27 - y * 12 + 2.4 * Math.sin(z * 8)), 6);
  const radius = 1 - grooves * .105 - secondary * .044 + .029 * Math.sin(x * 9 + z * 13);
  const temporal = Math.exp(-((x + .17) ** 2 * 5 + (y + .65) ** 2 * 10));
  p.set(
    x * 2.24 * radius + .09 * y,
    y * 1.46 * radius + .32 - .31 * temporal + .11 * x,
    (z > -.14 ? (z + .14) * 1.08 * radius : (z + .14) * .08) * hemisphere + hemisphere * .11,
  );
}

function cerebellum(p: T.Vector3) {
  const { x, y, z } = p;
  const ridge = 1 - .084 * Math.pow(.5 + .5 * Math.sin(y * 38 + z * 3 + x * x * 7), 4);
  p.set(1.07 + x * .91 * ridge, -.92 + y * .57 * ridge - x * .12, z * .70 * ridge);
}

function surface(radius: number, distort: (point: T.Vector3) => void) {
  const geometry = new T.SphereGeometry(radius, 100, 76);
  const positions = geometry.getAttribute('position');
  const point = new T.Vector3();
  for (let index = 0; index < positions.count; index++) {
    distort(point.fromBufferAttribute(positions, index));
    positions.setXYZ(index, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function addFibers(root: T.Group) {
  const segments: number[] = [];
  // Layered tracts arc under the cortex, curve around the cerebellum and
  // converge near the stem. These are part of the static holographic material.
  for (let index = 0; index < 26; index++) {
    const angle = index * 2.399963;
    const depth = Math.sin(angle) * .52;
    const offset = Math.cos(angle) * .25;
    const tract = new T.CatmullRomCurve3([
      new T.Vector3(-1.73 + offset, -.36, depth),
      new T.Vector3(-1.00 + offset, .03, depth * 1.4 + .37),
      new T.Vector3(-.32 + offset, .64, depth + .72),
      new T.Vector3(.61 + offset, .34, depth * 1.2 + .59),
      new T.Vector3(.58 + offset * .7, -.48, depth + .40),
      new T.Vector3(.19 + offset * .4, -1.16, depth * .54 + .18),
      new T.Vector3(.47 + offset * .3, -1.83, depth * .25),
    ]);
    const points = tract.getPoints(32);
    for (let step = 1; step < points.length; step++) segments.push(...points[step - 1].toArray(), ...points[step].toArray());
  }
  const geometry = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(segments, 3));
  root.add(new T.LineSegments(geometry, new T.LineBasicMaterial({
    color: '#d9a3ff', transparent: true, opacity: .27, blending: T.AdditiveBlending, depthWrite: false,
  })));
}

function addStardust(root: T.Group, surfaces: T.BufferGeometry[]) {
  const positions: number[] = [], colors: number[] = [];
  const blue = new T.Color('#79caff');
  const pink = new T.Color('#f5afff');
  const point = new T.Vector3(), normal = new T.Vector3(), tint = new T.Color();
  for (const geometry of surfaces) {
    const samples = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    for (let index = 11; index < samples.count; index += 5) {
      const picked = index * 367 % samples.count;
      point.fromBufferAttribute(samples, picked);
      normal.fromBufferAttribute(normals, picked);
      point.addScaledVector(normal, .019 + (index % 9) * .003);
      positions.push(...point.toArray());
      colors.push(...tint.copy(blue).lerp(pink, T.MathUtils.smoothstep(point.x, -1.7, 1.8)).toArray());
    }
  }
  const geometry = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    .setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    uniforms: { pixelRatio: { value: Math.min(devicePixelRatio, 1.5) } },
    vertexShader: `
      uniform float pixelRatio;
      varying vec3 tint;
      attribute vec3 color;
      void main() {
        tint = color;
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * viewPosition;
        gl_PointSize = clamp(21. / -viewPosition.z, 1., 3.5) * pixelRatio;
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      void main() {
        float glow = max(0., 1. - length(gl_PointCoord - .5) * 2.);
        gl_FragColor = vec4(tint, glow * .9);
        #include <colorspace_fragment>
      }
    `,
  });
  root.add(new T.Points(geometry, material));
}

export function createHolographicBrain() {
  const root = new T.Group();
  const shell = new T.ShaderMaterial({
    vertexShader: shellVertex, fragmentShader: shellFragment, transparent: true,
  });
  const surfaces = [surface(1, point => cortex(point, 1)), surface(1, point => cortex(point, -1)), surface(1, cerebellum)];
  // Mirroring the far hemisphere reverses its winding.
  const far = surfaces[1];
  const triangles = far.index!;
  for (let index = 0; index < triangles.count; index += 3) {
    const middle = triangles.getX(index + 1);
    triangles.setX(index + 1, triangles.getX(index + 2));
    triangles.setX(index + 2, middle);
  }
  far.computeVertexNormals();
  const stem = new T.TubeGeometry(new T.CatmullRomCurve3([
    new T.Vector3(.19, -.39, -.01),
    new T.Vector3(.08, -.91, .08),
    new T.Vector3(.17, -1.46, .12),
    new T.Vector3(.43, -1.83, .04),
  ]), 36, .24, 18);
  const positions = stem.getAttribute('position');
  for (let index = 0; index < positions.count; index++) {
    const y = positions.getY(index);
    const taper = T.MathUtils.smoothstep(y, -1.86, -1.27);
    positions.setZ(index, positions.getZ(index) * (.44 + .56 * taper));
    positions.setX(index, .33 + (positions.getX(index) - .33) * (.58 + .42 * taper));
  }
  stem.computeVertexNormals();
  for (const geometry of [...surfaces, stem]) root.add(new T.Mesh(geometry, shell));
  addFibers(root);
  addStardust(root, surfaces);
  root.rotation.set(.10, -.23, -.08);
  root.scale.setScalar(1.18);
  return root;
}
