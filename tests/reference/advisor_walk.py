"""
Independent walker for the Compare Groups decision tree and the Method Advisor root tree
(docs/method-advisor-plan.md, section 6). It reads the exported trees (tests/reference/decision_tree.json)
and the golden scenarios (tests/reference/advisor_cases.json), walks every case and checks the outcome.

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


def walk_advisor(data, answers):
    """Root tree first; a 'subtree' node continues in the Compare Groups tree. '?' takes the assumed value."""
    adv = data["advisor"]
    domains = {**adv["domains"], **data["domains"]}
    trees = {"advisor": adv["tree"], "compare": data["tree"]}
    tree, node_id = "advisor", adv["tree"]["root"]
    for _ in range(64):
        node = trees[tree]["nodes"][node_id]
        kind = node["kind"]
        if kind == "subtree":
            tree, node_id = node["tree"], trees[node["tree"]]["root"]
            continue
        if kind == "mode":
            return {"mode": node["mode"]}
        if kind == "leaf":
            return {"test": node["test"]}
        if kind == "handoff":
            return {"handoff": node["id"]}
        fact = node["fact"]
        if fact not in answers:
            raise ValueError(f"{node_id}: no answer for {fact}")
        value = answers[fact]
        if value == adv["unsure"]:
            value = adv["unsureDefaults"][fact]
        assert value in domains[fact], f"{fact} = {value} is not in the domain"
        nxt = [b["next"] for b in node["branches"] if b["value"] == value]
        if len(nxt) != 1:
            raise ValueError(f"{node_id}: {len(nxt)} branches for {fact} = {value}")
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
    adv_cases = json.loads((HERE / "advisor_cases.json").read_text())["advisorCases"]
    adv_fail = 0
    for c in adv_cases:
        got = walk_advisor(data, c["answers"])
        ok = got == c["expect"]
        adv_fail += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {c['id']}: {got}")
    print(f"{len(adv_cases) - adv_fail}/{len(adv_cases)} advisor scenarios pass ({data['advisor']['tree']['version']})")
    return 1 if failures or adv_fail else 0


if __name__ == "__main__":
    sys.exit(main())
