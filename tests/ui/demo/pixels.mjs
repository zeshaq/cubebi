function checkImage(image, name) {
  if (!image || typeof image !== 'object') throw new TypeError(`${name} must be an image object`);
  const { width, height, data } = image;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new TypeError(`${name} dimensions must be positive integers`);
  }
  if (!(data instanceof Uint8Array) || data.length !== width * height * 4) {
    throw new TypeError(`${name} data must be a Uint8Array of length width * height * 4`);
  }
  return image;
}

export function comparePixels(actual, expected, options = {}) {
  const { tolerance = 12, maxFraction = 0.02 } = options ?? {};
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new TypeError('tolerance must be a finite number >= 0');
  if (!Number.isFinite(maxFraction) || maxFraction < 0 || maxFraction > 1) throw new TypeError('maxFraction must be a finite number between 0 and 1');
  checkImage(actual, 'actual');
  checkImage(expected, 'expected');
  if (actual.width !== expected.width || actual.height !== expected.height) {
    throw new Error(`dimension mismatch: ${actual.width}x${actual.height} vs ${expected.width}x${expected.height}`);
  }
  let changed = 0;
  for (let i = 0; i < actual.data.length; i += 4) {
    if (Math.abs(actual.data[i] - expected.data[i]) > tolerance ||
        Math.abs(actual.data[i + 1] - expected.data[i + 1]) > tolerance ||
        Math.abs(actual.data[i + 2] - expected.data[i + 2]) > tolerance ||
        Math.abs(actual.data[i + 3] - expected.data[i + 3]) > tolerance) {
      changed++;
    }
  }
  const fraction = changed / (actual.width * actual.height);
  return { ok: fraction <= maxFraction, changed, fraction };
}
