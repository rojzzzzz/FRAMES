// Layer rules for src/. A failure names the rule and the offending import; fix the import, not the rule.
// Run with `npm run check:deps`. Layers: src/domain (pure rules), src/server (Node), src/client (React).
const ownLayer = (layer) => ({ path: `^src/${layer}/` });

module.exports = {
  forbidden: [
    {
      name: 'domain-stays-pure',
      comment: 'src/domain imports only src/domain: no server, client, Node built-ins, React or other packages.',
      severity: 'error',
      from: ownLayer('domain'),
      to: { pathNot: '^src/domain/' },
    },
    {
      name: 'client-not-server',
      comment: 'The client never imports the server. Share through src/domain.',
      severity: 'error',
      from: ownLayer('client'),
      to: ownLayer('server'),
    },
    {
      name: 'server-not-client',
      comment: 'The server never imports the client. Share through src/domain.',
      severity: 'error',
      from: ownLayer('server'),
      to: ownLayer('client'),
    },
    {
      name: 'src-not-proofs',
      comment: 'Product code never imports proofs/ (scratch demonstrations).',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^proofs/' },
    },
    {
      name: 'no-new-cycles',
      comment: 'No runtime import cycles (`import type` cycles are erased and fine), except board <-> agent-review, documented in CONTEXT.md.',
      severity: 'error',
      from: { pathNot: '^src/domain/(board|agent-review)\.ts$' },
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
  ],
  allowedSeverity: 'error',
  options: {
    parser: 'swc',
    doNotFollow: { path: 'node_modules' },
  },
};
