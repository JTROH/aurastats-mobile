"""
Independent walker for the Compare Groups decision tree (docs/method-advisor-plan.md, section 6).
It reads the exported tree (tests/reference/decision_tree.json) and the golden scenarios
(tests/reference/advisor_cases.json), walks every case and checks the outcome.

Run from the repo root:  python3 -I tests/reference/advisor_walk.py
Refresh the tree first:  npx vite-node scripts/export-decision-tree.ts
"""
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
DEFAULTS = {"response": "continuous", "unitMatch": "same", "structure": "independent", "k": "2", "question": "difference", "comparisons": "all_pairs"}


def walk(tree, facts):
    node_id = tree["root"]
    path = []
    for _ in range(64):
        node = tree["nodes"][node_id]
        if node["kind"] != "ask":
            return node, path
        value = facts[node["fact"]]
        nxt = [b["next"] for b in node["branches"] if b["value"] == value]
        if len(nxt) != 1:
            raise ValueError(f"{node_id}: {len(nxt)} branches for {node['fact']} = {value}")
        path.append((node["fact"], value))
        node_id = nxt[0]
    raise ValueError("path too long")


def main():
    data = json.loads((HERE / "decision_tree.json").read_text())
    tree, domains = data["tree"], data["domains"]
    cases = json.loads((HERE / "advisor_cases.json").read_text())["cases"]
    failures = 0
    for c in cases:
        facts = {**DEFAULTS, **c["facts"]}
        for key, value in facts.items():
            assert value in domains[key], f"{c['id']}: {key} = {value} is not in the domain"
        node, _ = walk(tree, facts)
        want = c["expect"]
        got = {"test": node["test"]} if node["kind"] == "leaf" else {"handoff": node["id"]}
        ok = got == want
        failures += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {c['id']}: {got}")
    print(f"{len(cases) - failures}/{len(cases)} golden scenarios pass ({tree['version']})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
