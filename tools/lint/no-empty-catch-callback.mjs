// Flags `.catch(() => {})` and `.then(ok, () => {})`: a promise rejection dropped with no comment saying why.
const isEmptyFunction = (node, sourceCode) =>
  (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') &&
  node.body.type === 'BlockStatement' &&
  node.body.body.length === 0 &&
  sourceCode.getCommentsInside(node.body).length === 0;

export default {
  meta: { type: 'problem', schema: [], messages: { empty: 'Empty rejection handler swallows the error; add a comment inside it saying why it is safe to ignore.' } },
  create(context) {
    const { sourceCode } = context;
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== 'MemberExpression' || callee.computed || callee.property.type !== 'Identifier') return;
        const handler = callee.property.name === 'catch' ? node.arguments[0] : callee.property.name === 'then' ? node.arguments[1] : undefined;
        if (handler && isEmptyFunction(handler, sourceCode)) context.report({ node: handler, messageId: 'empty' });
      },
    };
  },
};
