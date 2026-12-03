import { test, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import ts from 'typescript';
import path from 'node:path';

function callsIn(node: ts.Node, helpers = new Map<string, number>()) {
  let shared = 0;
  let count = 0;
  function visit(child: ts.Node) {
    if (ts.isCallExpression(child)) {
      const callee = child.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'assert'
      )
        count++;
      else if (ts.isPropertyAccessExpression(callee) && /^to[A-Z]/.test(callee.name.text)) {
        let receiver: ts.Expression = callee.expression;
        while (ts.isPropertyAccessExpression(receiver) || ts.isCallExpression(receiver))
          receiver = receiver.expression;
        if (ts.isIdentifier(receiver) && receiver.text === 'expect') count++;
      } else if (ts.isIdentifier(callee)) {
        const assertions = helpers.get(callee.text) ?? 0;
        if (assertions > 0) {
          count += assertions;
          shared++;
        }
      }
    }
    ts.forEachChild(child, visit);
  }
  visit(node);
  return { total: count, shared };
}

function assertionCount(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const helpers = new Map<string, number>();
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const module = statement.moduleSpecifier.text;
    const bindings = statement.importClause?.namedBindings;
    if (module !== '../support/brand.mts' || !bindings || !ts.isNamedImports(bindings)) continue;
    const helperFile = path.resolve(path.dirname(file), module);
    const helperTree = ts.createSourceFile(
      helperFile,
      readFileSync(helperFile, 'utf8'),
      ts.ScriptTarget.Latest,
    );
    for (const binding of bindings.elements) {
      const name = (binding.propertyName ?? binding.name).text;
      if (name !== 'assertProductBrand') continue;
      const definition = helperTree.statements.find(
        (item) => ts.isFunctionDeclaration(item) && item.name?.text === name,
      );
      if (definition) helpers.set(binding.name.text, callsIn(definition).total);
    }
  }
  return callsIn(tree, helpers);
}

test('共享断言只按实际调用计数', () => {
  const file = 'tests/e2e/fixture.mjs';
  expect(
    assertionCount(
      file,
      'expect(actual).toBe(value); await expect(actual).rejects.toThrow(); other.toBe(value);',
    ),
  ).toEqual({ total: 2, shared: 0 });
  const imports = "import { assertProductBrand as check } from '../support/brand.mts';";
  expect(assertionCount(file, imports + '/* assert.ok() */')).toEqual({ total: 0, shared: 0 });
  expect(assertionCount(file, imports + 'check(page); check(page);')).toEqual({
    total: 2,
    shared: 2,
  });
});

test('旧用例迁移清单无遗漏或重复入口，原断言数量没有减少', () => {
  const inventory: {
    files: {
      old: string;
      current: string;
      assertions: number;
      brandChecks?: number;
      additionalCoverage?: string[];
    }[];
  } = JSON.parse(readFileSync('tests/migration-map.json', 'utf8'));
  expect(inventory.files).toHaveLength(103);
  expect(new Set(inventory.files.map((file) => file.old)).size).toBe(inventory.files.length);
  expect(new Set(inventory.files.map((file) => file.current)).size).toBe(inventory.files.length);
  for (const file of inventory.files) {
    expect(existsSync(file.current), file.current).toBe(true);
    expect(existsSync(file.old), `旧入口不应残留：${file.old}`).toBe(false);
    const counts = file.current.endsWith('.ps1')
      ? { total: 0, shared: 0 }
      : assertionCount(file.current, readFileSync(file.current, 'utf8'));
    for (const source of file.additionalCoverage ?? []) {
      counts.total += assertionCount(source, readFileSync(source, 'utf8')).total;
    }
    expect(counts.total, file.current).toBeGreaterThanOrEqual(file.assertions);
    if (file.brandChecks)
      expect(counts.shared, file.current).toBeGreaterThanOrEqual(file.brandChecks);
  }
});
