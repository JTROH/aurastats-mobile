// Writes the Compare Groups decision tree to tests/reference/decision_tree.json, so that an independent
// walker (tests/reference/advisor_walk.py) can check the golden scenarios against the same data.
// Run: npx vite-node scripts/export-decision-tree.ts   (tests/advisor.golden.test.ts fails when the file is stale)
import { writeFileSync } from 'fs';
import { COMPARE_TREE, FACT_DOMAINS } from '../src/core/decision';

writeFileSync('tests/reference/decision_tree.json', JSON.stringify({ tree: COMPARE_TREE, domains: FACT_DOMAINS }, null, 1) + '\n');
console.log(`wrote tests/reference/decision_tree.json (${COMPARE_TREE.version}, ${Object.keys(COMPARE_TREE.nodes).length} nodes)`);
