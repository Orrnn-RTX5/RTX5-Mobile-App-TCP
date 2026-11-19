// =============================================================================
// FILE: drawingMeta.test.ts
//
// Tests the "Add object" menu of the Objects screen (the screen that lists the drawings on a
// chart). The menu must offer the important drawing tools: brush, text, patterns, pitchfork and
// smiley.
//
// How it checks: it reads the drawing info file as plain text, cuts out the list of tools for the
// Add object menu, and searches it for each tool name.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Rule: the Add object tool list contains these five tools, so the user can add them from the
// Objects screen.
test('add object menu exposes important drawing tools', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/features/chart/ObjectsScreen/drawingMeta.ts'), 'utf8');

  // Cut out only the Add object tool list.
  const addObjectTools = source.slice(
    source.indexOf('export const ADD_OBJECT_TOOLS'),
    source.indexOf('export function buildLegacyDrawingDescription'),
  );

  assert.match(addObjectTools, /'brush'/);
  assert.match(addObjectTools, /'text'/);
  assert.match(addObjectTools, /'patterns'/);
  assert.match(addObjectTools, /'pitchfork'/);
  assert.match(addObjectTools, /'smiley'/);
});
