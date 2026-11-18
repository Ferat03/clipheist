import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

if (!window.matchMedia) {
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
}

window.scrollTo = () => {};

export const createFakeContext = () => {
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  const context = {
    calls,
    font: '10px sans-serif',
    measureText: (text) => {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(context.font)?.[1] ?? 10);
      return { width: String(text).length * size * 0.6 };
    },
    fillText: record('fillText'),
    strokeText: record('strokeText'),
    drawImage: record('drawImage')
  };
  for (const name of ['save', 'restore', 'translate', 'scale', 'setTransform', 'clearRect', 'beginPath', 'moveTo', 'arcTo', 'closePath', 'fill', 'fillRect']) {
    context[name] = record(name);
  }
  return context;
};

HTMLCanvasElement.prototype.getContext = function getContext() {
  this.fakeContext ??= createFakeContext();
  return this.fakeContext;
};
HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
HTMLMediaElement.prototype.play = function play() {
  return Promise.resolve();
};
HTMLMediaElement.prototype.pause = () => {};
if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 16);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
}
