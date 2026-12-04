function eventTarget(properties = {}) {
  const listeners = new Map();
  return Object.assign(properties, {
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(callback);
    },
    removeEventListener(type, callback) {
      listeners.get(type)?.delete(callback);
    },
    dispatch(type, event) {
      for (const callback of listeners.get(type) || []) callback(event);
    },
    dispatchEvent(event) { this.dispatch(event.type, event); },
  });
}

function createWechatSurface(nativeCanvas, context, interfaceCanvas, getScreen, makeCanvas) {
  const window = eventTarget({ get devicePixelRatio() { return getScreen().ratio; } });
  const document = eventTarget({
    defaultView: window,
    hidden: false,
    querySelector: () => null,
    createElement() {
      const canvas = makeCanvas();
      canvas.style ||= {};
      canvas.setAttribute ||= () => {};
      return canvas;
    },
    createElementNS() { return this.createElement(); },
  });
  const rect = () => ({ width: getScreen().width, height: getScreen().height, left: 0, top: 0 });
  const canvas = eventTarget({
    style: {},
    ownerDocument: document,
    get width() { return nativeCanvas.width; },
    set width(value) { nativeCanvas.width = value; },
    get height() { return nativeCanvas.height; },
    set height(value) { nativeCanvas.height = value; },
    get clientWidth() { return getScreen().width; },
    get clientHeight() { return getScreen().height; },
    getBoundingClientRect: rect,
    getRootNode: () => document,
    getContext: () => context,
    setAttribute() {},
    setPointerCapture() {},
    releasePointerCapture() {},
  });
  const labels = new Map();
  const container = eventTarget({
    ownerDocument: document,
    appendChild() {},
    get clientWidth() { return getScreen().width; },
    getBoundingClientRect: rect,
    parentElement: { querySelector: () => ({ getBoundingClientRect: () => ({ top: getScreen().height - 48 }) }) },
    querySelector(selector) {
      if (!labels.has(selector)) labels.set(selector, {
        style: {}, dataset: {}, hidden: true, textContent: '', value: 0,
        querySelector: container.querySelector,
      });
      return labels.get(selector);
    },
  });
  return {
    window, document, self: window, canvas, context, container, interfaceCanvas, getScreen,
    CustomEvent: class CustomEvent {
      constructor(type, { detail }) {
        this.type = type;
        this.detail = detail;
      }
    },
    pointer(type, id, { x, y }) {
      canvas.dispatch(type, { pointerId: id, pointerType: 'touch', pageX: x, pageY: y, clientX: x, clientY: y, preventDefault() {} });
    },
  };
}

module.exports = { createWechatSurface };
