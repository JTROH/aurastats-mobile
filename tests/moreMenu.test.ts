// "More": the less-used analyses and cards are folded away, and nothing is lost
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MoreTools } from '../src/components/MoreTools';
import { ProjectsModal } from '../src/components/ProjectsModal';
import { ADVISOR_TREE } from '../src/core/decision';
import { MAIN_MODES, MORE_MODES, stripModes } from '../src/core/modeMenu';
import { createStarterPresets } from '../src/storage/projectStore';

describe('which analyses are in the top row', () => {
  it('every analysis the advisor can open is in the top row or under More, once', () => {
    const all = [...MAIN_MODES, ...MORE_MODES];
    expect(new Set(all).size).toBe(all.length);
    const advisor = Object.values(ADVISOR_TREE.nodes).flatMap((n) => (n.kind === 'mode' ? [n.mode] : []));
    for (const m of [...advisor, 'group' as const, ...createStarterPresets().map((p) => p.mode)]) expect(all).toContain(m);
    expect(all).toHaveLength(8);
  });

  it('an analysis from More shows in the top row only while it is in use', () => {
    expect(stripModes('group')).toEqual([...MAIN_MODES]);
    expect(stripModes('spc')).toEqual([...MAIN_MODES, 'spc']);
    expect(stripModes('doe')).toEqual([...MAIN_MODES, 'doe']);
  });
});

describe('the More section', () => {
  const html = (open: boolean, planLocked = false) =>
    renderToStaticMarkup(
      createElement(MoreTools, { open, onToggle: () => {}, activeMode: 'doe', onPickMode: () => {}, planLocked, children: createElement('p', null, 'cards') })
    );

  it('offers every analysis under More, and the cards', () => {
    const t = html(true);
    expect(t.match(/class="advisor-choice /g)).toHaveLength(MORE_MODES.length);
    expect(t).toContain('Factorial Screen (DoE)');
    expect(t).toContain('SPC &amp; Cpk');
    expect(t).toContain('<p>cards</p>');
  });

  it('is folded on wide screens until it is opened; a locked plan is pointed to', () => {
    expect(html(false)).toContain('more-body closed');
    expect(html(true)).not.toContain('more-body closed');
    expect(html(true)).not.toContain('plan is locked');
    expect(html(true, true)).toContain('Your analysis plan is locked');
  });
});

it('the new-project buttons show the main analyses first, the rest behind More', () => {
  const noop = () => {};
  const t = renderToStaticMarkup(createElement(ProjectsModal, { projects: [], activeId: '', onSelect: noop, onCreateNew: noop, onDelete: noop, onClose: noop }));
  expect(t).toContain('Sample Size');
  expect(t).toContain('More');
  expect(t).not.toContain('SPC');
  expect(t).not.toContain('Factorial');
});
