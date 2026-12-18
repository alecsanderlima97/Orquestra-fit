import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

test('a regra aceita todos os campos que a ativação grava no aluno', () => {
  const source = readFileSync('functions/src/index.ts', 'utf8');
  const ast = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let studentDataNode;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'studentData' &&
        ts.isObjectLiteralExpression(node.initializer)) {
      studentDataNode = node.initializer;
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(studentDataNode, 'não encontrou a gravação do aluno na ativação do backend');

  const savedFields = new Set();
  function collectObjectFields(node) {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
          const name = property.name?.getText(ast);
          if (name) savedFields.add(name.replace(/^['"]|['"]$/g, ''));
        }
        if (ts.isSpreadAssignment(property)) collectObjectFields(property.expression);
      }
    } else if (ts.isConditionalExpression(node)) {
      collectObjectFields(node.whenTrue);
      collectObjectFields(node.whenFalse);
    }
    ts.forEachChild(node, (child) => {
      if (ts.isObjectLiteralExpression(child) || ts.isConditionalExpression(child)) collectObjectFields(child);
    });
  }
  collectObjectFields(studentDataNode);

  const rules = readFileSync('firestore.rules', 'utf8');
  const invitedStudentRule = rules.match(/function invitedStudentData\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(invitedStudentRule, 'não encontrou a regra de ativação do aluno');
  const allowedList = invitedStudentRule.match(/request\.resource\.data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/)?.[1];
  assert.ok(allowedList, 'não encontrou a lista de campos permitidos');
  const allowedFields = new Set([...allowedList.matchAll(/'([^']+)'/g)].map((match) => match[1]));
  assert.deepEqual([...savedFields].filter((field) => !allowedFields.has(field)), []);
});
