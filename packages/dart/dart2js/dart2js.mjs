// Compiles a dart2wasm-generated main module from `source` which can then
// be instantiated via the `instantiate` method.
//
// `source` needs to be a `Response` object (or promise thereof) e.g. created
// via the `fetch()` JS API.
export async function compileStreaming(source) {
  const builtins = {builtins: ['js-string'], importedStringConstants: ''};
  return new CompiledApp(
      await _compileStreaming(source, builtins), builtins);
}

// Compiles a dart2wasm-generated wasm module from `bytes` which is then
// instantiable via the `instantiate` method.
export async function compile(bytes) {
  const builtins = {builtins: ['js-string'], importedStringConstants: ''};
  return new CompiledApp(await WebAssembly.compile(bytes, builtins), builtins);
}

let _isCompileStreamingSupported;
async function _compileStreaming(source, builtins) {
  _isCompileStreamingSupported ??= WebAssembly.compileStreaming(
    new Response(
      new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,2,23,1,14,119,97,115,109,58,106,115,45,115,116,114,105,110,103,4,99,97,115,116,0,0]),
      {headers: {'Content-Type': 'application/wasm'}},
    ),
    builtins,
  ).then(() => false, (e) => e instanceof WebAssembly.CompileError);
  if (await _isCompileStreamingSupported) {
    return WebAssembly.compileStreaming(source, builtins);
  }
  return WebAssembly.compile(await (await source).arrayBuffer(), builtins);
}

class CompiledApp {
  constructor(module, builtins) {
    this.module = module;
    this.builtins = builtins;
  }

  // The second argument is an options object containing:
  // `loadDeferredModules` is a JS function that takes an array of module names
  //   matching wasm files produced by the dart2wasm compiler. It also takes a
  //   callback that should be invoked for each loaded module with 2 arguments:
  //   (1) the module name, (2) the loaded module in a format supported by
  //   `WebAssembly.compile` or `WebAssembly.compileStreaming`. The callback
  //   returns a Promise that resolves when the module is instantiated.
  //   loadDeferredModules should return a Promise that resolves when all the
  //   modules have been loaded and the callback promises have resolved.
  // `loadDeferredId` is a JS function that takes load ID produced by the
  //   compiler when the `use-load-ids` option is passed. Each load ID maps to
  //   one or more wasm files as specified in the emitted JSON file. It also
  //   takes a callback that should be invoked for each loaded module with 2
  //   arguments: (1) the module name, (2) the loaded module in a format
  //   supported by `WebAssembly.compile` or `WebAssembly.compileStreaming`.
  //   The callback returns a Promise that resolves when the module is
  //   instantiated.
  //   loadDeferredId should return a Promise that resolves when all the
  //   modules have been loaded and the callback promises have resolved.
  async instantiate(additionalImports, {loadDeferredModules, loadDeferredId} = {}) {
    let dartInstance;

    // Prints to the console
    function printToConsole(value) {
      if (typeof dartPrint == "function") {
        dartPrint(value);
        return;
      }
      if (typeof console == "object" && typeof console.log != "undefined") {
        console.log(value);
        return;
      }
      if (typeof print == "function") {
        print(value);
        return;
      }

      throw "Unable to print message: " + value;
    }

    // A special symbol attached to functions that wrap Dart functions.
    const jsWrappedDartFunctionSymbol = Symbol("JSWrappedDartFunction");

    function finalizeWrapper(dartFunction, wrapped) {
      wrapped.dartFunction = dartFunction;
      wrapped[jsWrappedDartFunctionSymbol] = true;
      return wrapped;
    }

    // Imports
    const dart2wasm = {
            AB: o => {
        if (o === undefined || o === null) return 0;
        if (typeof o === 'boolean') return 1;
        return 2;
      },
      AC: (x0,x1,x2,x3) => x0.measure(x1,x2,x3),
      B: s => printToConsole(s),
      BB: x0 => x0.dotAll,
      BC: (o) => {
        const typeofValue = typeof o;
        return (typeofValue === 'object') ||
            typeofValue === 'function';
      },
      C: Function.prototype.call.bind(Number.prototype.toString),
      CB: x0 => x0.unicode,
      CC: () => globalThis.JSON,
      D: Function.prototype.call.bind(BigInt.prototype.toString),
      DB: x0 => x0.ignoreCase,
      DC: x0 => x0.clearMarks,
      E: (exn) => {
        let stackString = exn.toString();
        let frames = stackString.split('\n');
        let drop = 4;
        if (frames[0].startsWith('Error')) {
            drop += 1;
        }
        return frames.slice(drop).join('\n');
      },
      EB: x0 => x0.multiline,
      EC: x0 => x0.clearMeasures,
      F: () => new Error().stack,
      FB: (o, p, r) => o.replaceAll(p, () => r),
      FC: x0 => x0.mark,
      G: s => JSON.stringify(s),
      GB: x0 => x0.index,
      GC: x0 => x0.measure,
      H: Function.prototype.call.bind(Number.prototype.toString),
      HB: (x0,x1) => x0[x1],
      HC: () => globalThis.performance,
      I: Function.prototype.call.bind(String.prototype.indexOf),
      IB: (x0,x1) => x0.exec(x1),
      IC: () => {
        return typeof process != "undefined" &&
               Object.prototype.toString.call(process) == "[object process]" &&
               process.platform == "win32"
      },
      J: (s, p, i) => s.lastIndexOf(p, i),
      JB: x0 => x0.flags,
      JC: (o, p) => p in o,
      K: (exn) => {
        if (exn instanceof Error) {
          return exn.stack;
        } else {
          return null;
        }
      },
      KB: Function.prototype.call.bind(String.prototype.toLowerCase),
      KC: o => typeof o === 'function' && o[jsWrappedDartFunctionSymbol] === true,
      L: o => o === undefined,
      LB: Object.is,
      LC: f => f.dartFunction,
      M: o => String(o),
      MB: (d, digits) => d.toFixed(digits),
      MC: (wasmFunction,f) => finalizeWrapper(f, function(x0) { return wasmFunction(f,arguments.length,x0) }),
      N: (wasmFunction,f) => finalizeWrapper(f, function(x0,x1,x2) { return wasmFunction(f,arguments.length,x0,x1,x2) }),
      NB: (string, token) => string.split(token),
      NC: (wasmFunction,f) => finalizeWrapper(f, function(x0,x1) { return wasmFunction(f,arguments.length,x0,x1) }),
      O: () => globalThis.dart2jsReady(),
      OB: x0 => x0.pop(),
      OC: (p, s, f) => p.then(s, (e) => f(e, e === undefined)),
      P: x0 => { globalThis.dart2js = x0 },
      PB: s => s.toUpperCase(),
      PC: Function.prototype.call.bind(DataView.prototype.getFloat64),
      Q: (wasmFunction,f) => finalizeWrapper(f, function(x0,x1) { return wasmFunction(f,arguments.length,x0,x1) }),
      QB: (jsArray, jsArrayOffset, wasmArray, wasmArrayOffset, length) => {
        const setValue = dartInstance.exports.$wasmI8ArraySet;
        for (let i = 0; i < length; i++) {
          setValue(wasmArray, wasmArrayOffset + i, jsArray[jsArrayOffset + i]);
        }
      },
      QC: Function.prototype.call.bind(DataView.prototype.setFloat64),
      R: x0 => new Promise(x0),
      RB: (x0,x1) => x0.test(x1),
      RC: Function.prototype.call.bind(DataView.prototype.setFloat32),
      S: (c) =>
      queueMicrotask(() => dartInstance.exports.$invokeCallback(c)),
      SB: (decoder, codeUnits) => decoder.decode(codeUnits),
      SC: Function.prototype.call.bind(DataView.prototype.getFloat32),
      T: () => Date.now(),
      TB: (o, start, length) => new Uint8Array(o.buffer, o.byteOffset + start, length),
      TC: Function.prototype.call.bind(DataView.prototype.setUint32),
      U: (l, r) => l === r,
      UB: () => new TextDecoder("utf-8", {fatal: true}),
      UC: (o, start, length) => new Uint32Array(o.buffer, o.byteOffset + start, length),
      V: x0 => x0.random(),
      VB: () => new TextDecoder("utf-8", {fatal: false}),
      VC: Function.prototype.call.bind(DataView.prototype.getInt32),
      W: o => o,
      WB: () => {
        // On browsers return `globalThis.location.href`
        if (globalThis.location != null) {
          return globalThis.location.href;
        }
        return null;
      },
      WC: Function.prototype.call.bind(DataView.prototype.setInt32),
      X: o => {
        if (o === undefined || o === null) return 0;
        if (typeof o === 'number') return 1;
        return 2;
      },
      XB: (map, o, v) => map.set(o, v),
      XC: (o, start, length) => new Int32Array(o.buffer, o.byteOffset + start, length),
      Y: () => globalThis.Math,
      YB: (map, o) => map.get(o),
      YC: Function.prototype.call.bind(DataView.prototype.getUint16),
      Z: (x0,x1,x2) => x0.call(x1,x2),
      ZB: () => new WeakMap(),
      ZC: Function.prototype.call.bind(DataView.prototype.setUint16),
      a: (o, p, v) => o[p] = v,
      aB: x0 => x0.length,
      aC: (o, start, length) => new Uint16Array(o.buffer, o.byteOffset + start, length),
      b: (o,s,v) => o[s] = v,
      bB: s => {
        if (!/^\s*[+-]?(?:Infinity|NaN|(?:\.\d+|\d+(?:\.\d*)?)(?:[eE][+-]?\d+)?)\s*$/.test(s)) {
          return NaN;
        }
        return parseFloat(s);
      },
      bC: Function.prototype.call.bind(DataView.prototype.getInt16),
      c: () => Symbol("jsBoxedDartObjectProperty"),
      cB: s => s.trim(),
      cC: Function.prototype.call.bind(DataView.prototype.setInt16),
      d: () => ({}),
      dB: d => d.toExponential(),
      dC: (o, start, length) => new Int16Array(o.buffer, o.byteOffset + start, length),
      e: (constructor, args) => {
        const factoryFunction = constructor.bind.apply(
            constructor, [null, ...args]);
        return new factoryFunction();
      },
      eB: s => new Date(s * 1000).getTimezoneOffset() * 60,
      eC: (o, start, length) => new Uint8ClampedArray(o.buffer, o.byteOffset + start, length),
      f: x0 => new Array(x0),
      fB: (s) => +s,
      fC: Function.prototype.call.bind(DataView.prototype.getInt8),
      g: o => [o],
      gB: Date.now,
      gC: Function.prototype.call.bind(DataView.prototype.setInt8),
      h: (o0, o1) => [o0, o1],
      hB: (x0,x1) => x0.getRandomValues(x1),
      hC: (o, start, length) => new Int8Array(o.buffer, o.byteOffset + start, length),
      i: (o0, o1, o2) => [o0, o1, o2],
      iB: Function.prototype.call.bind(DataView.prototype.getUint8),
      iC: (o, i) => o[i],
      j: (o0, o1, o2, o3) => [o0, o1, o2, o3],
      jB: () => globalThis.crypto,
      jC: o => o.length,
      k: (x0,x1,x2) => { x0[x1] = x2 },
      kB: Function.prototype.call.bind(Object.getOwnPropertyDescriptor(DataView.prototype, 'byteLength').get),
      kC: o => {
        if (o === undefined) return 1;
        var type = typeof o;
        if (type === 'boolean') return 2;
        if (type === 'number') return 3;
        if (type === 'string') return 4;
        if (o instanceof Array) return 5;
        if (ArrayBuffer.isView(o)) {
          if (o instanceof Int8Array) return 6;
          if (o instanceof Uint8Array) return 7;
          if (o instanceof Uint8ClampedArray) return 8;
          if (o instanceof Int16Array) return 9;
          if (o instanceof Uint16Array) return 10;
          if (o instanceof Int32Array) return 11;
          if (o instanceof Uint32Array) return 12;
          if (o instanceof Float32Array) return 13;
          if (o instanceof Float64Array) return 14;
          if (o instanceof DataView) return 15;
        }
        if (o instanceof ArrayBuffer) return 16;
        // Feature check for `SharedArrayBuffer` before doing a type-check.
        if (globalThis.SharedArrayBuffer !== undefined &&
            o instanceof SharedArrayBuffer) {
            return 17;
        }
        if (o instanceof Promise) return 18;
        return 19;
      },
      l: o => o,
      lB: o => o.byteOffset,
      lC: x0 => x0.groups,
      m: (o, p) => o[p],
      mB: Function.prototype.call.bind(DataView.prototype.setUint8),
      mC: (a, i) => a[i],
      n: () => globalThis,
      nB: (t, s) => t.set(s),
      nC: a => a.length,
      o: () => new Map(),
      oB: (o, offsetInBytes, lengthInBytes) => {
        var dst = new ArrayBuffer(lengthInBytes);
        new Uint8Array(dst).set(new Uint8Array(o, offsetInBytes, lengthInBytes));
        return new DataView(dst);
      },
      oC: o => o instanceof Array,
      p: b => !!b,
      pB: (b, o, l) => new DataView(b, o, l),
      pC: (a, i) => a.splice(i, 1)[0],
      q: (x0,x1,x2) => ({ok: x0,log: x1,outputs: x2}),
      qB: o => o.buffer,
      qC: (a, i, v) => a[i] = v,
      r: (x0,x1,x2) => x0.set(x1,x2),
      rB: Function.prototype.call.bind(DataView.prototype.getUint32),
      rC: (a, l) => a.length = l,
      s: () => typeof dartUseDateNowForTicks !== "undefined",
      sB: l => new DataView(new ArrayBuffer(l)),
      sC: (a, i) => a.push(i),
      t: () => 1000 * performance.now(),
      tB: (x0,x1) => x0.get(x1),
      tC: (a, b) => a == b ? 0 : (a > b ? 1 : -1),
      u: (o, p, r) => o.replace(p, () => r),
      uB: (o) => new DataView(o.buffer, o.byteOffset, o.byteLength),
      uC: (a, s) => a.join(s),
      v: (x0,x1) => { x0.lastIndex = x1 },
      vB: o => {
        if (o === null || o === undefined) return 0;
        if (o instanceof Uint8Array) return 1;
        return 2;
      },
      vC: (a, i) => a.splice(i, 1),
      w: (s, m) => {
        try {
          return new RegExp(s, m);
        } catch (e) {
          return String(e);
        }
      },
      wB: x0 => x0.clearMarks(),
      wC: (a, s, e) => a.slice(s, e),
      x: o => o instanceof RegExp,
      xB: x0 => x0.clearMeasures(),
      xC: (a, l) => a.length = l,
      y: (string, times) => string.repeat(times),
      yB: (x0,x1) => x0.parse(x1),
      z: o => o,
      zB: (x0,x1,x2) => x0.mark(x1,x2),

    };

    const baseImports = {
      _: dart2wasm,
      Math: Math,
      Date: Date,
      Object: Object,
      Array: Array,
      Reflect: Reflect,
      WebAssembly: {
        JSTag: WebAssembly.JSTag,
      },
      "": new Proxy({}, { get(_, prop) { return prop; } }),

    };

    

    dartInstance = await WebAssembly.instantiate(this.module, {
      ...baseImports,
      ...additionalImports,
      
    });

    return new InstantiatedApp(this, dartInstance);
  }
}

class InstantiatedApp {
  constructor(compiledApp, instantiatedModule) {
    this.compiledApp = compiledApp;
    this.instantiatedModule = instantiatedModule;
  }

  // Call the main function with the given arguments.
  invokeMain(...args) {
    this.instantiatedModule.exports.$invokeMain(args);
  }
}
