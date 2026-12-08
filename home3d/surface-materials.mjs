// Procedural approximations, not materials reconstructed from a household photo.
// Every material owns its maps; disposing the material releases all of them.
const PROFILES = Object.freeze({
  fabric: { tile: [0.22, 0.22], roughness: 0.91, bumpScale: 0.0007, color: '#b9b0a4' },
  stone: { tile: [2.4, 2.4], roughness: 0.30, bumpScale: 0.00012, color: '#d5d1c7' },
  wood: { tile: [0.22, 1.8], roughness: 0.56, bumpScale: 0.0004, color: '#aa8158' },
});
const SIZE = 256;
const TAU = Math.PI * 2;
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
const grain = (x, y) => {
  let n = Math.imul(x + 73, 374761393) ^ Math.imul(y + 19, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295 - 0.5;
};

// Tileable smooth noise avoids straight procedural stripes and seams at repeats.
function mineral(u, v, cells, seed = 0) {
  const px = u * cells, py = v * cells, x = Math.floor(px), y = Math.floor(py);
  const smooth = t => t * t * (3 - 2 * t);
  const sx = smooth(px - x), sy = smooth(py - y);
  const at = (a, b) => grain((a % cells) + seed * 31, (b % cells) + seed * 17);
  const a = at(x, y) * (1 - sx) + at(x + 1, y) * sx;
  const b = at(x, y + 1) * (1 - sx) + at(x + 1, y + 1) * sx;
  return a * (1 - sy) + b * sy;
}
const pixelCache = new Map(); // At most the three fixed profiles, no GPU ownership.

// Pure, bounded and deterministic, also usable in CPU validation without a DOM.
export function surfacePixels(surface) {
  if (!PROFILES[surface]) throw new RangeError('Unsupported surface');
  const color = new Uint8ClampedArray(SIZE * SIZE * 4);
  const roughness = new Uint8ClampedArray(color.length);
  const bump = new Uint8ClampedArray(color.length);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE, noise = grain(x, y);
      let shade, height, rough;
      if (surface === 'fabric') {
        const threadX = Math.sin(TAU * u * 61), threadY = Math.sin(TAU * v * 61);
        const weave = threadX * threadY;
        const yarn = mineral(u, v, 16, 1);
        // Fine crossed yarns with slight thickness variation, rather than a flat gloss.
        shade = 246 + weave * 2.5 + yarn * 9 + noise * 2;
        height = 128 + weave * 23 + (threadX + threadY) * 9 + yarn * 18;
        rough = 239 + weave * 5 + yarn * 14;
      } else if (surface === 'stone') {
        const cloud = mineral(u, v, 4, 2) + mineral(u, v, 13, 3) * .28;
        const warp = mineral(u, v, 8, 4);
        const vein = Math.pow(Math.max(0, 1 - Math.abs(cloud + warp * .32) * 25), 3);
        const fine = mineral(u, v, 31, 9);
        // Irregular muted mineral veins: no repeated diagonal marble ribbons.
        shade = 248 + cloud * 8 - vein * 6 + fine * 2 + noise * 2;
        height = 128 - vein * 7 + warp * 5 + fine * 3 + noise * 2;
        rough = 235 + vein * 7 + cloud * 10 + fine * 5 + noise * 2;
      } else {
        const bend = .18 * Math.sin(TAU * v) + .08 * Math.sin(TAU * v * 3);
        const fiber = Math.sin(TAU * (u * 19 + bend + mineral(u, v, 8, 5) * .24));
        const latewood = Math.pow((fiber + 1) / 2, 9);
        const growth = mineral(u, v, 4, 6), pores = mineral(u, v, 32, 7);
        // Quiet fine grain and broad tonal variation preserve the requested finish color.
        shade = 246 - latewood * 12 + growth * 10 + pores * 3 + noise * 2;
        height = 128 - latewood * 15 + pores * 8 + noise * 4;
        rough = 230 + latewood * 9 + growth * 14 + pores * 6;
      }
      const offset = (y * SIZE + x) * 4;
      for (const [pixels, value] of [[color, shade], [roughness, rough], [bump, height]]) {
        pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = byte(value);
        pixels[offset + 3] = 255;
      }
    }
  }
  return { width: SIZE, height: SIZE, color, roughness, bump };
}

export function createSurfaceMaterial(THREE, { surface = 'fabric', color, widthMeters = 1, depthMeters = 1, textureSize = SIZE } = {}) {
  const profile = PROFILES[surface];
  if (!profile) throw new RangeError('Unsupported surface');
  for (const value of [widthMeters, depthMeters]) {
    if (!Number.isFinite(value) || value <= 0 || value > 1000) throw new RangeError('Surface dimensions must be positive meters');
  }
  if (![128,256].includes(textureSize)) throw new RangeError('Unsupported surface resolution');
  const options = { color: color ?? profile.color, roughness: profile.roughness, metalness: 0, bumpScale: profile.bumpScale };
  if (surface === 'fabric') Object.assign(options, { sheen: 0.32, sheenRoughness: 0.95, sheenColor: color ?? profile.color });
  const Material = surface === 'fabric' ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const material = new Material(options);
  const repeat = [widthMeters / profile.tile[0], depthMeters / profile.tile[1]];
  material.userData.surface = { kind: surface, widthMeters, depthMeters, tileMeters: [...profile.tile], repeat, textureSize, procedural: true };
  if (typeof document === 'undefined' || !document.createElement) return material;
  let pixels = pixelCache.get(surface);
  if (!pixels) { pixels = surfacePixels(surface); pixelCache.set(surface, pixels); }
  const owned = [];
  try {
    for (const [key, channel] of [['map', 'color'], ['roughnessMap', 'roughness'], ['bumpMap', 'bump']]) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = textureSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      const image = ctx.createImageData(textureSize, textureSize);
      if (textureSize === pixels.width) image.data.set(pixels[channel]);
      else for(let y=0;y<textureSize;y++)for(let x=0;x<textureSize;x++)for(let c=0;c<4;c++){
        const i=((y*2)*pixels.width+x*2)*4+c;
        image.data[(y*textureSize+x)*4+c]=(pixels[channel][i]+pixels[channel][i+4]+pixels[channel][i+pixels.width*4]+pixels[channel][i+pixels.width*4+4])/4;
      }
      ctx.putImageData(image, 0, 0);
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(...repeat);
      // Mip filtering keeps fine weave/grain stable while orbiting the full house.
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      if (key === 'map') texture.colorSpace = THREE.SRGBColorSpace;
      material[key] = texture;
      owned.push(texture);
    }
    // Existing disposeTree may already dispose map. Texture.dispose is safe to
    // repeat; this handler also covers standalone disposal and the other maps.
    const release = () => {
      for (const texture of owned) texture.dispose();
      owned.length = 0;
      material.removeEventListener('dispose', release);
    };
    material.addEventListener('dispose', release);
  } catch {
    for (const texture of owned) texture.dispose();
    material.map = material.roughnessMap = material.bumpMap = null;
  }
  return material;
}
