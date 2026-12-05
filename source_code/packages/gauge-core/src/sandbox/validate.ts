/**
 * Static validation of renderer source before it is stored, exported, or
 * executed.
 *
 * This is defence in depth, not the only defence: the worker strips these
 * globals at runtime and a hard timeout terminates runaway frames. But a
 * *static* rejection is what lets the import path and the AI proposal path
 * refuse dangerous code up front with a precise message instead of relying
 * on runtime behaviour.
 *
 * Rules:
 *  - Parse as a classic script (no `import`/`export` — a renderer is a
 *    function body, not a module).
 *  - Reject references to host/network/storage globals (fetch, eval,
 *    Function, WebSocket, localStorage, document, globalThis, …).
 *  - Reject reflection escape hatches: `.constructor`, `.__proto__`,
 *    `.prototype`.
 *  - Enforce the source-size budget.
 */

import { parse, type Node } from 'acorn';
import { MAX_RENDERER_SOURCE_BYTES } from './limits';

export interface SandboxDiagnostic {
  message: string;
  line?: number;
  column?: number;
}

export interface SandboxValidation {
  ok: boolean;
  diagnostics: SandboxDiagnostic[];
}

/**
 * Identifiers a renderer may never reference. Deliberately strict: a
 * drawing function needs none of them, and a wider allow-list is how
 * sandboxes leak.
 */
export const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set([
  'eval',
  'Function',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Worker',
  'SharedWorker',
  'importScripts',
  'import',
  'require',
  'module',
  'exports',
  'process',
  'globalThis',
  'window',
  'document',
  'self',
  'top',
  'parent',
  'opens',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'navigator',
  'postMessage',
  'onmessage',
  'setTimeout',
  'setInterval',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  // Image loading is an asset-id operation now (`sink.drawImageAsset`), so a
  // painter has no business constructing decoders or object URLs of its own.
  'Image',
  'createImageBitmap',
  'OffscreenCanvas',
  'ImageBitmap',
  'Blob',
  'File',
  'FileReader',
  'URL',
]);

/** Member names that expose the prototype chain / function constructor. */
export const FORBIDDEN_MEMBERS: ReadonlySet<string> = new Set([
  'constructor',
  '__proto__',
  'prototype',
]);

interface AcornNode {
  type?: string;
  loc?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

function lineCol(node: unknown): { line?: number; column?: number } {
  const loc = (node as AcornNode | undefined)?.loc;
  if (!loc) return {};
  return { line: loc.start.line, column: loc.start.column + 1 };
}

/**
 * Validate renderer source. Returns every problem found (not just the
 * first) so an editor or an AI retry loop can fix them in one pass.
 */
export function validatePainterSource(source: string): SandboxValidation {
  const diagnostics: SandboxDiagnostic[] = [];

  if (typeof source !== 'string' || source.trim().length === 0) {
    return { ok: false, diagnostics: [{ message: 'renderer source is empty' }] };
  }
  if (source.length > MAX_RENDERER_SOURCE_BYTES) {
    diagnostics.push({
      message: `source is ${source.length} bytes; the budget is ${MAX_RENDERER_SOURCE_BYTES}`,
    });
  }

  let ast: Node;
  try {
    ast = parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      locations: true,
      allowAwaitOutsideFunction: false,
      allowReturnOutsideFunction: false,
    });
  } catch (e) {
    const err = e as { message?: string; loc?: { line: number; column: number } };
    return {
      ok: false,
      diagnostics: [
        {
          message: `syntax error: ${err.message ?? String(e)}`,
          line: err.loc?.line,
          column: err.loc ? err.loc.column + 1 : undefined,
        },
      ],
    };
  }

  walk(ast, (node) => {
    const type = node.type;

    if (type === 'Identifier') {
      const name = (node as unknown as { name: string }).name;
      if (FORBIDDEN_GLOBALS.has(name)) {
        diagnostics.push({ message: `"${name}" is not allowed in a renderer`, ...lineCol(node) });
      }
      return;
    }

    if (type === 'MemberExpression') {
      const member = node as unknown as {
        computed: boolean;
        property: { type: string; name?: string };
      };
      if (!member.computed && member.property.type === 'Identifier' && member.property.name) {
        if (FORBIDDEN_MEMBERS.has(member.property.name)) {
          diagnostics.push({
            message: `.${member.property.name} is not allowed (reflection escape)`,
            ...lineCol(node),
          });
        }
      }
      return;
    }

    if (type === 'ImportExpression') {
      diagnostics.push({ message: 'dynamic import() is not allowed', ...lineCol(node) });
    }
    if (type === 'WithStatement') {
      diagnostics.push({ message: 'with statements are not allowed', ...lineCol(node) });
    }
  });

  return { ok: diagnostics.length === 0, diagnostics };
}

/** Depth-first traversal over an acorn AST (generic, schema-free). */
function walk(node: unknown, visit: (node: AcornNode) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  const n = node as AcornNode;
  if (typeof n.type === 'string') visit(n);
  for (const key of Object.keys(n)) {
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    walk(n[key], visit);
  }
}
