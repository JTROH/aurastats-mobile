// Writes the Compare Groups decision tree and the Method Advisor root tree to tests/reference/decision_tree.json,
// so that an independent walker (tests/reference/advisor_walk.py) can check the golden scenarios against the same data.
// Run: npx vite-node scripts/export-decision-tree.ts   (tests/advisor.golden.test.ts fails when the file is stale)
import { writeFileSync } from 'fs';
import { exportedTrees } from '../src/core/decision';

const data = exportedTrees();
writeFileSync('tests/reference/decision_tree.json', JSON.stringify(data, null, 1) + '\n');
console.log(
  `wrote tests/reference/decision_tree.json (${data.tree.version}, ${Object.keys(data.tree.nodes).length} nodes; ${data.advisor.tree.version}, ${Object.keys(data.advisor.tree.nodes).length} nodes)`
);
