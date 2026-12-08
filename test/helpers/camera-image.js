// A decoded browser-image double. Empty-image decode clears the old current
// request; assigning a new stream supplies new synthetic pixels independently
// of the backend status response. Tests may withhold either decode separately.
function cameraImage(image = {}, {width = 640, height = 360} = {}) {
  const descriptor = Object.getOwnPropertyDescriptor(image, 'src');
  let source = descriptor?.get ? descriptor.get.call(image) : image.src || '';
  image.naturalWidth ??= width; image.naturalHeight ??= height;
  image.style ||= {}; image.after ||= () => {};
  image.ownerDocument ||= {createElement() {
    return {style: {}, dataset: {}, hidden: false, setAttribute() {}, remove() {},
      getContext: () => ({drawImage() { if (image.failDecode) throw Error('Synthetic decode failure'); }})};
  }};
  image.decode ||= () => image.pendingReset || Promise.resolve();
  Object.defineProperty(image, 'src', {configurable: true,
    get() { return descriptor?.get ? descriptor.get.call(image) : source; },
    set(value) {
      source = value;
      if (value.startsWith('data:image/gif;')) {
        image.naturalWidth = 1; image.naturalHeight = 1;
      } else if (image.canDecodeLive !== false) {
        image.naturalWidth = width; image.naturalHeight = height;
      }
      descriptor?.set?.call(image, value);
    },
  });
  return image;
}
module.exports = {cameraImage};
