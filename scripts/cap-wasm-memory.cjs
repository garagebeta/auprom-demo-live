// DEMO (auprom-demo-live): load with `node --require` so this runs before PGlite.
// PGlite's WASM memory defaults to maximum=32768 pages (2 Gi), which OOMs a
// Render free instance (512 Mi). The module declares an initial of 2048 pages
// (128 Mi); keep that and cap growth there. Other Memory allocations are left alone.
const Native = WebAssembly.Memory;
if (!Native.__demoCap) {
  function Capped(descriptor) {
    const desc = descriptor ?? { initial: 0 };
    const next =
      desc.maximum === 32768
        ? { ...desc, initial: Math.max(desc.initial ?? 2048, 2048), maximum: 2048 }
        : desc;
    return new Native(next);
  }
  Object.setPrototypeOf(Capped, Native);
  Capped.prototype = Native.prototype;
  Capped.__demoCap = true;
  WebAssembly.Memory = Capped;
}
