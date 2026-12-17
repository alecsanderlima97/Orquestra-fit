import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

test('a regra aceita todos os campos que a ativação grava no aluno', () => {
  const source = readFileSync('components/auth/academy-gate.tsx', 'utf8');
  const ast = ts.createSourceFile('academy-gate.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let savedFields = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'batch.set' &&
        node.arguments[0]?.getText(ast).includes('"students"') &&
        ts.isObjectLiteralExpression(node.arguments[1])) {
      savedFields = node.arguments[1].properties.filter(ts.isPropertyAssignment).map((property) => property.name.getText(ast));
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(savedFields.length > 0, 'não encontrou a gravação do aluno na ativação');

  const rules = readFileSync('firestore.rules', 'utf8');
  const invitedStudentRule = rules.match(/function invitedStudentData\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(invitedStudentRule, 'não encontrou a regra de ativação do aluno');
  const allowedList = invitedStudentRule.match(/request\.resource\.data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/)?.[1];
  assert.ok(allowedList, 'não encontrou a lista de campos permitidos');
  const allowedFields = new Set([...allowedList.matchAll(/'([^']+)'/g)].map((match) => match[1]));
  assert.deepEqual(savedFields.filter((field) => !allowedFields.has(field)), []);
});
