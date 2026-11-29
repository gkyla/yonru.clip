import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, it, expect } from 'vitest';

function getPropertyName(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
  ) {
    return name.text;
  }
  return null;
}

function findObjectProperty(
  obj: ts.ObjectLiteralExpression,
  key: string
): ts.Expression | null {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && getPropertyName(prop.name) === key) {
      return prop.initializer;
    }
  }
  return null;
}

function readOptimizeDepsInclude(configPath: string): string[] {
  const sourceText = fs.readFileSync(configPath, 'utf-8');
  const sourceFile = ts.createSourceFile(
    configPath,
    sourceText,
    ts.ScriptTarget.Latest,
    true
  );

  let rootConfig: ts.ObjectLiteralExpression | null = null;
  for (const statement of sourceFile.statements) {
    if (!ts.isExportAssignment(statement)) continue;
    const expr = statement.expression;
    if (
      ts.isCallExpression(expr) &&
      expr.arguments.length > 0 &&
      expr.arguments[0] &&
      ts.isObjectLiteralExpression(expr.arguments[0])
    ) {
      rootConfig = expr.arguments[0];
      break;
    }
    if (ts.isObjectLiteralExpression(expr)) {
      rootConfig = expr;
      break;
    }
  }

  if (!rootConfig) return [];
  const viteExpr = findObjectProperty(rootConfig, 'vite');
  if (!viteExpr || !ts.isObjectLiteralExpression(viteExpr)) return [];

  const optimizeDepsExpr = findObjectProperty(viteExpr, 'optimizeDeps');
  if (!optimizeDepsExpr || !ts.isObjectLiteralExpression(optimizeDepsExpr)) {
    return [];
  }

  const includeExpr = findObjectProperty(optimizeDepsExpr, 'include');
  if (!includeExpr || !ts.isArrayLiteralExpression(includeExpr)) return [];

  const entries: string[] = [];
  for (const element of includeExpr.elements) {
    if (ts.isStringLiteralLike(element)) {
      entries.push(element.text);
    }
  }
  return entries;
}

describe('Vite optimizeDeps editor pre-bundling config', () => {
  it('includes all lazy /editor runtime dependencies in nuxt.config.ts', () => {
    const configPath = path.resolve(
      import.meta.dirname,
      '../../nuxt.config.ts'
    );
    const included = readOptimizeDepsInclude(configPath);

    const requiredEditorDeps = [
      '@remotion/player',
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'remotion',
      'vue-konva'
    ];

    for (const dep of requiredEditorDeps) {
      expect(included).toContain(dep);
    }
  });
});
