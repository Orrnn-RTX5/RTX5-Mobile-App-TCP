// ============================================================================
// FILE: tests/helpers/productionModule.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a Node.js test helper (`loadProductionModule`) that executes a
//   real production TypeScript module inside an isolated VM sandbox while
//   replacing its external imports with test-supplied dependencies (`scope`).
//
//   Why this is needed:
//     - Several production modules import React Native, Expo, singleton
//       network clients, or global session stores that cannot be loaded
//       directly in a plain Node.js unit/integration test process.
//     - Instead of duplicating production logic in tests, `loadProductionModule`:
//         1. Reads the `.ts` source file from disk and parses it into a
//            TypeScript AST (`ts.createSourceFile`).
//         2. Strips all top-level `import` declarations (`!ts.isImportDeclaration`)
//            so external module resolution is bypassed at the import boundary.
//         3. Transpiles the remaining TypeScript statements into CommonJS
//            JavaScript (`ES2022` target) via `ts.transpileModule`.
//         4. Executes the compiled code inside a fresh `node:vm` context
//            (`runInNewContext`) populated with standard built-in globals plus
//            the caller's injected `scope` bindings, and returns `exports`.
//
//   Note: This is a pure Node.js test-infrastructure utility and does not
//   directly render or run in the mobile UI.
// ============================================================================

// Synchronous file reader from Node's built-in filesystem module.
import { readFileSync } from 'node:fs';

// Isolated V8 virtual machine context runner from Node's built-in `vm` module.
import { runInNewContext } from 'node:vm';

// TypeScript compiler API used to parse AST statements and transpile TypeScript to CommonJS.
import ts from 'typescript';

/** Execute production logic while replacing external effects at the import boundary. */
// Loads and runs a production TypeScript `file` in a sandboxed VM context with injected `scope` dependencies.
export function loadProductionModule<T>(file: string, scope: Record<string, unknown>): T {
  // Read the TypeScript source file from disk as UTF-8 text and parse it into a syntax tree (AST) with parent pointers (`true`).
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

  // Filter out all top-level `import` statements, join the remaining source statements, and transpile them to CommonJS ES2022 code.
  const code = ts.transpileModule(source.statements.filter(statement => !ts.isImportDeclaration(statement))

    // Extract the exact original source text of each non-import top-level AST statement and join with newlines.
    .map(statement => statement.getText(source)).join('\n'), {
    // Configure the TypeScript transpiler to emit ES2022 JavaScript using CommonJS `exports` assignments.
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  // Create the empty CommonJS `exports` object that the transpiled module will populate.
  const exports = {};

  // Execute the transpiled CommonJS code in a fresh VM sandbox with `exports`, standard runtime globals, and the caller's `scope` overrides.
  runInNewContext(code, {
    exports,
    console,
    Headers,
    Response,
    URL,
    AbortController,
    Error,
    TypeError,
    Date,
    installAndroidKeyboardGlideCoalescedSubscribe: () => ({
      flushNow: () => {},
      getDeferredCount: () => 0,
      reset: () => {},
    }),
    ...scope,
  });

  // Return the populated `exports` object cast to the expected module type `T`.
  return exports as T;
}
