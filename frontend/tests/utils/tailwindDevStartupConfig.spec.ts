import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, it, expect } from 'vitest';

function getPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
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

function readRootNuxtConfig(configPath: string): ts.ObjectLiteralExpression {
  const sourceText = fs.readFileSync(configPath, 'utf-8');
  const sourceFile = ts.createSourceFile(
    configPath,
    sourceText,
    ts.ScriptTarget.Latest,
    true
  );

  for (const statement of sourceFile.statements) {
    if (!ts.isExportAssignment(statement)) continue;
    const expr = statement.expression;
    if (
      ts.isCallExpression(expr) &&
      expr.arguments.length > 0 &&
      expr.arguments[0] &&
      ts.isObjectLiteralExpression(expr.arguments[0])
    ) {
      return expr.arguments[0];
    }
  }
  throw new Error('Could not find defineNuxtConfig({...}) in nuxt.config.ts');
}

describe('Tailwind dev startup config in nuxt.config.ts', () => {
  const configPath = path.resolve(import.meta.dirname, '../../nuxt.config.ts');

  it('loads ui-fonts.css without duplicating main.css in top-level css', () => {
    const rootConfig = readRootNuxtConfig(configPath);
    const cssExpr = findObjectProperty(rootConfig, 'css');
    if (!cssExpr || !ts.isArrayLiteralExpression(cssExpr)) {
      throw new Error('Expected top-level css property to be an array');
    }

    const cssEntries: string[] = [];
    for (const el of cssExpr.elements) {
      if (ts.isStringLiteralLike(el)) {
        cssEntries.push(el.text);
      }
    }

    expect(cssEntries).toContain('@yonru/remotion/ui-fonts.css');
    expect(cssEntries).not.toContain('~/assets/css/main.css');
  });

  it('points tailwindcss.cssPath to main.css with injectPosition last and disables viewer and exposeConfig', () => {
    const rootConfig = readRootNuxtConfig(configPath);
    const twExpr = findObjectProperty(rootConfig, 'tailwindcss');
    if (!twExpr || !ts.isObjectLiteralExpression(twExpr)) {
      throw new Error('Expected tailwindcss property to be an object');
    }

    const cssPathExpr = findObjectProperty(twExpr, 'cssPath');
    if (!cssPathExpr || !ts.isArrayLiteralExpression(cssPathExpr)) {
      throw new Error(
        'Expected tailwindcss.cssPath to be a [path, options] tuple'
      );
    }

    const [first, second] = cssPathExpr.elements;
    if (!first || !ts.isStringLiteralLike(first)) {
      throw new Error('Expected tailwindcss.cssPath[0] to be a string');
    }
    expect(first.text).toBe('~/assets/css/main.css');

    if (!second || !ts.isObjectLiteralExpression(second)) {
      throw new Error(
        'Expected tailwindcss.cssPath[1] to be an options object'
      );
    }
    const injectPos = findObjectProperty(second, 'injectPosition');
    if (!injectPos || !ts.isStringLiteralLike(injectPos)) {
      throw new Error('Expected injectPosition to be a string');
    }
    expect(injectPos.text).toBe('last');

    const viewerExpr = findObjectProperty(twExpr, 'viewer');
    expect(viewerExpr?.kind).toBe(ts.SyntaxKind.FalseKeyword);

    const exposeConfigExpr = findObjectProperty(twExpr, 'exposeConfig');
    expect(exposeConfigExpr?.kind).toBe(ts.SyntaxKind.FalseKeyword);
  });
});
