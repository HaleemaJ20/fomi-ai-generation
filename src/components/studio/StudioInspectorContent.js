'use client';

import { cloneElement, useEffect, useMemo, useRef, useState } from 'react';
import { Dice5, X } from 'lucide-react';
import { forkNodes } from '@/lib/studio/api.js';
import { getFamilyKnobs, formatValue } from '@/lib/studio/knobs.js';
import { getBranchImageIds } from './StudioForkPanel.js';
import { ratioLabel } from '@/lib/studio/models.js';

const MODEL_OPTIONS = ['Fomi Studio', 'Fomi Studio Pro', 'Fomi Imagine'];

const createdTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
};

const randomSeed = () => Math.floor(Math.random() * 1_000_000_000);

export default function StudioInspectorContent({
  node,
  image,
  project,
  family,
  forkPanel,
  forkActionRef,
  showHeader = false,
  onHide,
  dispatch,
  saveStatus,
  onMessage,
}) {
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateError, setRegenerateError] = useState('');
  const [footerPortalTarget, setFooterPortalTarget] = useState(null);
  const requestRef = useRef(null);
  const knobEntries = useMemo(() => getFamilyKnobs(family), [family]);
  const parent = node.parentId ? project.nodes.find((entry) => entry.id === node.parentId) : null;
  const savedPrompt = node.savedPrompt ?? node.prompt;
  const promptModified = Boolean(node.modified && node.savedPrompt !== undefined && node.prompt !== node.savedPrompt);
  const modelOptions = MODEL_OPTIONS.includes(node.settings?.model)
    ? MODEL_OPTIONS
    : [node.settings?.model, ...MODEL_OPTIONS].filter(Boolean);

  useEffect(() => {
    requestRef.current?.abort();
    setRegenerating(false);
    setRegenerateError('');
    return () => requestRef.current?.abort();
  }, [node.id]);

  const updatePrompt = (prompt) => {
    dispatch({ type: 'EDIT_PROMPT', payload: { projectId: project.id, nodeId: node.id, prompt } });
  };
  const updateNotes = (notes) => {
    dispatch({ type: 'EDIT_NOTES', payload: { projectId: project.id, nodeId: node.id, notes } });
  };
  const updateSettings = (settings) => {
    dispatch({ type: 'EDIT_SETTINGS', payload: { projectId: project.id, nodeId: node.id, settings } });
  };
  const revertPrompt = () => {
    dispatch({
      type: 'REVERT_NODE',
      payload: { projectId: project.id, nodeId: node.id, snapshot: { prompt: savedPrompt, modified: false } },
    });
    setRegenerateError('');
  };

  const regenerate = async () => {
    if (!promptModified || !node.prompt.trim() || regenerating) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setRegenerating(true);
    setRegenerateError('');
    try {
      const result = await forkNodes({
        projectId: project.id,
        familyId: project.familyId,
        parent: node,
        usedImageIds: getBranchImageIds(project, node),
        seed: Number.isFinite(Number(node.settings?.seed)) ? Number(node.settings.seed) : 1,
        prompt: node.prompt.trim(),
        count: 1,
      }, { signal: controller.signal });
      if (!result || controller.signal.aborted) return;
      if (!result.nodes?.length) {
        const message = result.message ?? 'No new versions were generated.';
        setRegenerateError(message);
        onMessage(message);
        return;
      }
      dispatch({ type: 'ADD_FORKED_NODES', payload: { projectId: project.id, nodes: result.nodes } });
      dispatch({ type: 'MARK_MODIFIED', payload: { projectId: project.id, nodeId: node.id, value: false } });
      onMessage(`${result.nodes.length} version created.`);
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : 'Unable to regenerate this version.';
        setRegenerateError(message);
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setRegenerating(false);
      }
    }
  };

  return (
    <div className="studio-inspector-layout">
      {showHeader ? (
        <header className="studio-inspector__header">
          <h2>Inspector</h2>
          <button type="button" className="st-btn st-btn--ghost st-btn--icon" onClick={onHide} aria-label="Hide inspector" title="Hide inspector">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
      ) : null}
      <div className="studio-inspector-scroll">
        <div className="studio-inspector__content">
          {cloneElement(forkPanel, { footerPortalTarget, forkActionRef })}

          <section className="studio-inspector-card studio-inspector-card--prompt" aria-labelledby="studio-inspector-prompt-title">
            <div className="studio-inspector-card__heading">
              <label htmlFor="studio-inspector-prompt" id="studio-inspector-prompt-title">Prompt</label>
              {promptModified ? <span className="studio-inspector-modified">Modified</span> : null}
              <span data-save-status={saveStatus} className="studio-inspector-autosave" role={saveStatus === 'error' ? 'alert' : 'status'} aria-live="polite">
                {saveStatus === 'saving' ? 'Saving' : saveStatus === 'error' ? 'Save failed' : 'Saved'}
              </span>
            </div>
            <textarea
              id="studio-inspector-prompt"
              value={node.prompt}
              rows={4}
              maxLength={4000}
              onChange={(event) => updatePrompt(event.target.value)}
              aria-describedby="studio-inspector-prompt-count"
            />
            <div className="studio-inspector-card__meta">
              <span id="studio-inspector-prompt-count">{node.prompt.length} / 4000 characters</span>
              {promptModified ? (
                <div className="studio-inspector-card__actions">
                  <button type="button" onClick={revertPrompt} className="st-btn">Revert</button>
                  <button type="button" onClick={regenerate} disabled={regenerating || !node.prompt.trim()} className="st-btn">
                    {regenerating ? 'Regenerating…' : 'Regenerate as new branch'}
                  </button>
                </div>
              ) : null}
            </div>
            {regenerateError ? <p role="alert" className="studio-inspector-error">{regenerateError}</p> : null}
          </section>

          <section className="studio-inspector-card studio-inspector-card--settings" aria-labelledby="studio-inspector-settings-title">
            <h3 id="studio-inspector-settings-title">Settings</h3>
            <label htmlFor="studio-inspector-model">Model</label>
            <select id="studio-inspector-model" value={node.settings?.model ?? MODEL_OPTIONS[0]} onChange={(event) => updateSettings({ model: event.target.value })}>
              {modelOptions.map((model) => <option key={model} value={model}>{model}</option>)}
            </select>
            <div className="studio-inspector-readonly">
              <span>Ratio</span>
              <output>{ratioLabel(image.width, image.height)}</output>
            </div>
            <label htmlFor="studio-inspector-seed">Seed</label>
            <div className="studio-inspector-seed">
              <input id="studio-inspector-seed" type="number" min="0" value={node.settings?.seed ?? 0}
                onChange={(event) => updateSettings({ seed: Math.max(0, Number(event.target.value) || 0) })} />
              <button type="button" aria-label="Randomize seed" onClick={() => updateSettings({ seed: randomSeed() })} className="st-btn">
                <Dice5 size={16} aria-hidden="true" />
              </button>
            </div>
          </section>

          <section className="studio-inspector-card studio-inspector-card--notes" aria-labelledby="studio-inspector-notes-title">
            <label htmlFor="studio-inspector-notes" id="studio-inspector-notes-title">Notes</label>
            <textarea id="studio-inspector-notes" rows={3} value={node.notes ?? ''} maxLength={2000}
              onChange={(event) => updateNotes(event.target.value)} />
          </section>

          <section className="studio-inspector-card studio-inspector-card--metadata studio-inspector-metadata" aria-label="Version details">
            <div><span>Created</span><time dateTime={node.createdAt}>{createdTime(node.createdAt)}</time></div>
            <div><span>Parent</span>{parent
              ? <button type="button" onClick={() => dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId: parent.id } })} className="st-btn">Open {parent.id === project.rootNodeId ? 'Original' : 'parent version'}</button>
              : <span>Root version</span>}</div>
          </section>

          <section className="studio-inspector-card studio-inspector-card--knobs studio-inspector-knobs" aria-labelledby="studio-inspector-knobs-title">
            <h3 id="studio-inspector-knobs-title">Knob summary</h3>
            {knobEntries.length ? (
              <dl>
                {knobEntries.map((knob) => (
                  <div key={knob.knob}><dt>{knob.label}</dt><dd>{formatValue(node.knobs?.[knob.knob] ?? 'original')}</dd></div>
                ))}
              </dl>
            ) : <p>No knobs are available for this family.</p>}
          </section>
        </div>
      </div>
      <div ref={setFooterPortalTarget} className="studio-inspector-footer" />
    </div>
  );
}
