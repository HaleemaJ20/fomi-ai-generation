'use client';

import Image from 'next/image';
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findImage } from '@/lib/studio/knobs.js';
import { getLineageNodeLabel, getLineageNodeTitle } from '@/lib/studio/lineageLayout.js';
import { rankFuzzyMatches } from '@/lib/studio/fuzzyMatch.js';

const ACTIONS = [
  { id: 'fork', label: 'Fork', detail: 'Open the fork controls', keywords: 'variation knob' },
  { id: 'compare', label: 'Compare', detail: 'Compare with another version', keywords: 'difference image' },
  { id: 'promote', label: 'Promote', detail: 'Promote the selected version', keywords: 'direction' },
  { id: 'new-project', label: 'New project', detail: 'Create a project', keywords: 'create' },
  { id: 'undo', label: 'Undo', detail: 'Undo the last supported change', keywords: 'history' },
  { id: 'redo', label: 'Redo', detail: 'Redo the last supported change', keywords: 'history' },
  { id: 'toggle-inspector', label: 'Toggle inspector', detail: 'Show or hide the inspector', keywords: 'panel knobs' },
  { id: 'toggle-lineage', label: 'Toggle lineage', detail: 'Show or hide lineage', keywords: 'panel tree' },
  { id: 'reset-projects', label: 'Reset sample projects', detail: 'Restore the sample workspace', keywords: 'reset' },
  { id: 'shortcuts', label: 'Show shortcuts', detail: 'View keyboard shortcuts', keywords: 'help keys' },
  { id: 'switch-project', label: 'Switch project', detail: 'Open the project switcher', keywords: 'project' },
];

const SHORTCUTS = [
  ['F', 'Fork or focus the fork controls'],
  ['C', 'Compare the selected version'],
  ['P', 'Promote or unpromote the selected version'],
  ['[', 'Select the previous sibling version'],
  [']', 'Select the next sibling version'],
  ['Arrow Up', 'Select the parent version'],
  ['Arrow Down', 'Select the first child version'],
  ['Ctrl/Cmd + Z', 'Undo'],
  ['Ctrl/Cmd + Shift + Z or Ctrl + Y', 'Redo'],
  ['Ctrl/Cmd + K', 'Open the command palette'],
  ['?', 'Show keyboard shortcuts'],
  ['Esc', 'Close the topmost open layer'],
];

function getVisibleCommands(projects, families, activeProject, recentCommands) {
  const projectEntries = projects.map((project) => {
    const family = families.find((entry) => entry.id === project.familyId) ?? families[0];
    return {
      id: `project:${project.id}`,
      label: project.name,
      detail: family?.title ?? 'Project',
      keywords: 'switch project',
      group: 'Projects',
      type: 'project',
      targetId: project.id,
      image: family?.base,
    };
  });
  const nodeEntries = activeProject.nodes.map((node) => ({
    id: `node:${node.id}`,
    label: getLineageNodeLabel(activeProject.nodes, node, activeProject.rootNodeId),
    detail: getLineageNodeTitle(node, activeProject.rootNodeId),
    keywords: `${node.prompt} ${node.changedKnob?.knob ?? ''} ${node.changedKnob?.value ?? ''}`,
    group: 'Nodes',
    type: 'node',
    targetId: node.id,
    image: findImage(families.find((family) => family.id === activeProject.familyId), node.imageId),
  }));
  const actionEntries = ACTIONS.map((action) => ({ ...action, group: 'Actions', type: 'action' }));
  const allCommands = new Map([...actionEntries, ...projectEntries, ...nodeEntries].map((entry) => [entry.id, entry]));
  const recentEntries = recentCommands.map((id) => allCommands.get(id)).filter(Boolean);
  return { actionEntries, projectEntries, nodeEntries, recentEntries };
}

function StudioShortcutsDialog({ onClose }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialogRef.current?.querySelector('button')?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = Array.from(dialogRef.current.querySelectorAll('button:not([disabled])'));
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items[items.length - 1]?.focus();
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault();
        items[0]?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected && previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [onClose]);

  return (
    <div data-region="shortcuts-dialog" className="studio-command-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="studio-shortcuts-title" data-studio-shortcuts className="studio-command-dialog studio-shortcuts-dialog">
        <header><h2 id="studio-shortcuts-title">Keyboard shortcuts</h2><button type="button" onClick={onClose} className="st-btn">Close</button></header>
        <dl>{SHORTCUTS.map(([shortcut, description]) => <div key={shortcut}><dt>{shortcut}</dt><dd>{description}</dd></div>)}</dl>
      </section>
    </div>
  );
}

export default function StudioCommandOverlay({
  project,
  projects,
  families,
  recentCommands,
  showPalette,
  showShortcuts,
  onClosePalette,
  onCloseShortcuts,
  onRun,
  portalTarget,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const paletteRef = useRef(null);
  const inputRef = useRef(null);
  const previousFocusRef = useRef(null);
  const commands = useMemo(
    () => getVisibleCommands(projects, families, project, recentCommands),
    [projects, families, project, recentCommands],
  );
  const groups = useMemo(() => {
    const match = (entries) => rankFuzzyMatches(query, entries, (entry) => `${entry.label} ${entry.detail} ${entry.keywords ?? ''}`);
    return [
      { name: 'Recent', entries: match(commands.recentEntries) },
      { name: 'Actions', entries: match(commands.actionEntries) },
      { name: 'Projects', entries: match(commands.projectEntries) },
      { name: 'Nodes', entries: match(commands.nodeEntries) },
    ].filter((group) => group.entries.length);
  }, [commands, query]);
  const visibleEntries = useMemo(() => groups.flatMap((group) => group.entries), [groups]);
  const selectedIndex = Math.min(activeIndex, Math.max(visibleEntries.length - 1, 0));
  const activeOptionId = visibleEntries.length ? `studio-command-option-${selectedIndex}` : undefined;

  useEffect(() => {
    if (!showPalette || !portalTarget) return undefined;
    previousFocusRef.current = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus();
    };
  }, [portalTarget, showPalette]);

  useEffect(() => setActiveIndex(0), [query, showPalette]);

  const runSelected = (entry = visibleEntries[selectedIndex]) => {
    if (!entry) return;
    onRun(entry);
  };

  const handlePaletteKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClosePalette();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (visibleEntries.length) {
        setActiveIndex((current) => (current + (event.key === 'ArrowDown' ? 1 : -1) + visibleEntries.length) % visibleEntries.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runSelected();
    } else if (event.key === 'Tab' && paletteRef.current) {
      const items = Array.from(paletteRef.current.querySelectorAll('input:not([disabled]), button:not([disabled])'));
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items[items.length - 1]?.focus();
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault();
        items[0]?.focus();
      }
    }
  };

  if (!portalTarget || (!showPalette && !showShortcuts)) return null;

  return createPortal(
    <>
      {showPalette ? (
        <div data-region="command-palette" className="studio-command-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClosePalette(); }}>
          <section ref={paletteRef} role="dialog" aria-modal="true" aria-labelledby="studio-command-title" data-studio-palette className="studio-command-dialog" onKeyDown={handlePaletteKeyDown}>
            <header><h2 id="studio-command-title">Command palette</h2><button type="button" onClick={onClosePalette} aria-label="Close command palette" className="st-btn">Close</button></header>
            <label htmlFor="studio-command-search">Search actions, projects, and versions</label>
            <input ref={inputRef} id="studio-command-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded={visibleEntries.length > 0}
              aria-controls="studio-command-results" aria-activedescendant={activeOptionId} value={query} onChange={(event) => setQuery(event.target.value)} />
            <div id="studio-command-results" role="listbox" aria-label="Command results" className="studio-command-results">
              {groups.map((group) => {
                const groupStart = visibleEntries.indexOf(group.entries[0]);
                return (
                  <div key={group.name} role="group" aria-label={group.name}>
                    <h3>{group.name}</h3>
                    {group.entries.map((entry, localIndex) => {
                      const index = groupStart + localIndex;
                      const image = entry.image;
                      return (
                        <button key={entry.id} id={`studio-command-option-${index}`} type="button" role="option" aria-selected={index === selectedIndex}
                          className={`st-btn studio-command-option ${index === selectedIndex ? 'is-active' : ''}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => runSelected(entry)}>
                          {image ? <Image src={image.url} alt="" width={36} height={36} sizes="36px" /> : <span className="studio-command-option__icon" aria-hidden="true">⌘</span>}
                          <span className="studio-command-option__text"><strong>{entry.label}</strong><small>{entry.detail}</small></span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              {!visibleEntries.length ? <p className="studio-command-empty">No matching commands.</p> : null}
            </div>
            <p className="studio-command-hint"><kbd>↑</kbd><kbd>↓</kbd> navigate <kbd>Enter</kbd> run <kbd>Esc</kbd> close</p>
          </section>
        </div>
      ) : null}
      {showShortcuts ? <StudioShortcutsDialog onClose={onCloseShortcuts} /> : null}
    </>,
    portalTarget,
  );
}
