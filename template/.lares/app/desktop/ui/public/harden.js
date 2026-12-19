/*
 * Lares: freeze the JavaScript intrinsics before any other script runs (desktop app and `lares serve`).
 * Loaded by index.html as the first, classic (non-module) script. Prototype pollution then fails everywhere.
 *
 * Freezing alone breaks ordinary code through the "override mistake": assigning `x.toString = …` on an
 * object whose inherited `toString` is frozen throws in strict mode (d3-color and d3-format, used by Vega,
 * do this). As in SES (ses/src/enable-property-overrides.js, Apache-2.0), the properties in SES's
 * enablement list become accessors: reading gives the original value, and assigning on a derived object
 * defines an own property there, while the shared prototype itself stays unchanged. Only that list is tamed.
 * The level is SES's "severe" list (moderate plus every property of Object.prototype, %TypedArray%.prototype,
 * Map.prototype and Set.prototype): "moderate" leaves Object.prototype.constructor frozen, which d3-color assigns.
 *
 * Third-party notice. The enablement list and the override-taming technique below are adapted from SES 2.3.0
 * (https://github.com/endojs/endo/tree/master/packages/ses), files src/enablements.js and
 * src/enable-property-overrides.js:
 *   Copyright 2018 Endo Contributors
 *   src/enable-property-overrides.js is itself adapted from SES/Caja, Copyright (C) 2011 Google Inc.
 *   Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in
 *   compliance with the License. A copy is in licenses/Apache-2.0.txt (the app root) and at
 *   http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing,
 *   software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
 *   CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing
 *   permissions and limitations under the License.
 * Changed by The Lares Authors: rewritten as one standalone classic script; the "severe" list plus Array.prototype.forEach and values for Vega Facet and Impute is
 * expressed as plain arrays; the freeze, the checks and the reporting are Lares' own. SES has no NOTICE file.
 * See THIRD-PARTY-NOTICES.md (the app root).
 */
(() => {
  // biome-ignore lint/suspicious/noRedundantUseStrict: a classic script (not a module) needs strict mode to fail loudly
  "use strict";
  const { defineProperty, getOwnPropertyDescriptor, getOwnPropertyDescriptors, getPrototypeOf, freeze, hasOwn } =
    Object;
  const ownKeys = Reflect.ownKeys;

  const IteratorPrototype = getPrototypeOf(getPrototypeOf([][Symbol.iterator]()));
  const Generator = getPrototypeOf(function* () {});
  const TypedArray = getPrototypeOf(Uint8Array);
  const errors = [Error, TypeError, SyntaxError, RangeError, URIError, EvalError, ReferenceError];
  if (typeof AggregateError === "function") errors.push(AggregateError);

  // SES 2.3.0 enablements, "severe" level: a list of properties, or "*" for every own property.
  const enablements = [
    [Object.prototype, "*", "Object.prototype"],
    [Function.prototype, ["toString", "constructor", "bind"], "Function.prototype"],
    [Error.prototype, ["name", "constructor", "message", "toString"], "Error.prototype"],
    [IteratorPrototype, ["toString", "constructor", Symbol.toStringTag, Symbol.iterator], "%IteratorPrototype%"],
    [Array.prototype, ["toString", "push", "concat", "forEach", "values", Symbol.iterator], "Array.prototype"],
    [TypeError.prototype, ["constructor", "message", "name"], "TypeError.prototype"],
    [SyntaxError.prototype, ["message", "name"], "SyntaxError.prototype"],
    [RangeError.prototype, ["message", "name"], "RangeError.prototype"],
    [URIError.prototype, ["message", "name"], "URIError.prototype"],
    [EvalError.prototype, ["message", "name"], "EvalError.prototype"],
    [ReferenceError.prototype, ["message", "name"], "ReferenceError.prototype"],
    ...(typeof AggregateError === "function"
      ? [[AggregateError.prototype, ["message", "name"], "AggregateError.prototype"]]
      : []),
    [Promise.prototype, ["constructor"], "Promise.prototype"],
    [TypedArray.prototype, "*", "%TypedArray%.prototype"],
    [Generator, ["constructor", "name", "toString"], "%Generator%"],
    [Map.prototype, "*", "Map.prototype"],
    [Set.prototype, "*", "Set.prototype"],
  ];

  function enable(path, obj, prop) {
    const desc = getOwnPropertyDescriptor(obj, prop);
    if (desc === undefined || !("value" in desc) || !desc.configurable) return;
    const { value } = desc;
    const { get, set } = getOwnPropertyDescriptor(
      {
        get [prop]() {
          return value;
        },
        set [prop](newValue) {
          if (obj === this) throw TypeError(`Cannot assign to read only property '${String(prop)}' of '${path}'`);
          if (hasOwn(this, prop)) this[prop] = newValue;
          else defineProperty(this, prop, { value: newValue, writable: true, enumerable: true, configurable: true });
        },
      },
      prop,
    );
    defineProperty(get, "originalValue", { value, writable: false, enumerable: false, configurable: false });
    defineProperty(obj, prop, { get, set, enumerable: desc.enumerable, configurable: desc.configurable });
  }

  for (const [obj, props, path] of enablements) {
    for (const prop of props === "*" ? ownKeys(getOwnPropertyDescriptors(obj)) : props) enable(path, obj, prop);
  }

  // The intrinsics: constructors and their prototypes (and the iterator and generator prototypes).
  const intrinsics = [
    Object,
    Function,
    Array,
    String,
    Number,
    Boolean,
    Symbol,
    BigInt,
    Date,
    RegExp,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Proxy,
    Reflect,
    JSON,
    Math,
    ArrayBuffer,
    DataView,
    TypedArray,
    Atomics,
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
    BigInt64Array,
    BigUint64Array,
    ...errors,
  ];
  for (const intrinsic of intrinsics) {
    if (intrinsic === undefined) continue;
    if (typeof intrinsic === "function" && intrinsic.prototype !== undefined) freeze(intrinsic.prototype);
    freeze(intrinsic);
  }
  freeze(IteratorPrototype);
  freeze(Generator);
  freeze(getPrototypeOf(Generator));
})();
