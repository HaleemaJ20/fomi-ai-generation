'use client';

import dynamic from 'next/dynamic';
import Image from 'next/image';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { findImage, formatValue } from '@/lib/studio/knobs.js';
import { getLineageNodeLabel, getLineageNodeTitle } from '@/lib/studio/lineageLayout.js';

const LineageMapDialog = dynamic(() => import('./LineageMapDialog.js'), { ssr: false });
const getPath = (nodes, id) => {
  const map = new Map(nodes.map((node) => [node.id, node]));
  const path = [];
  const seen = new Set();
  let node = map.get(id);
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    path.unshift(node);
    node = node.parentId ? map.get(node.parentId) : null;
  }
  return path;
};
const subtreeCount = (nodes, id) => {
  const pending = [id];
  const seen = new Set();
  while (pending.length) {
    const current = pending.pop();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    nodes.forEach((node) => { if (node.parentId === current) pending.push(node.id); });
  }
  return seen.size;
};
const behavior = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

function VersionCard({ node, project, family, selected, menu, register, selectedRef, layout = 'row' }) {
  const image = findImage(family, node.imageId) ?? family.base;
  return (
    <div className={`studio-focus-card studio-focus-card--${layout}`}>
      <button
        ref={(element) => {
          register(node.id, element);
          if (selectedRef && selected) selectedRef.current = element;
          else if (selectedRef?.current === element) selectedRef.current = null;
        }}
        type="button"
        className={`st-btn st-btn--secondary studio-focus-card__select ${selected ? 'is-selected' : ''} ${node.id === project.promotedNodeId ? 'is-promoted' : ''}`}
        aria-current={selected ? 'step' : undefined}
        aria-label={getLineageNodeTitle(node, project.rootNodeId)}
        title={getLineageNodeTitle(node, project.rootNodeId)}
        onClick={(event) => menu.select(node.id, event)}
        onContextMenu={(event) => {
          event.preventDefault();
          menu.open(node.id, event);
        }}
        onKeyDown={(event) => {
          if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
            event.preventDefault();
            menu.open(node.id, event);
          }
        }}
      >
        <Image src={image.url} alt="" width={layout === 'grid' ? 56 : 64} height={layout === 'grid' ? 56 : 64} sizes={layout === 'grid' ? '56px' : '64px'} className="studio-focus-card__image" draggable={false} />
        <span className="studio-focus-card__label">{getLineageNodeLabel(project.nodes, node, project.rootNodeId)}</span>
      </button>
      <button type="button" ref={(element) => register(`${node.id}:menu`, element)} className="st-btn st-btn--ghost st-btn--icon studio-focus-card__menu-trigger" aria-label={`Actions for ${getLineageNodeTitle(node, project.rootNodeId)}`} aria-haspopup="menu" onClick={(event) => menu.open(node.id, event)}>...</button>
    </div>
  );
}

export default function LineageFocusPanel({
  project, family, currentNodeId, dispatch, previewRef, onMessage, layout = 'desktop',
  open = true, onToggle, onClose, onFocusFork, lineageHeight = 232, onResize,
  view = 'focus', onViewChange, compareMode = 'slider', portalTarget,
}) {
  const [mapOpen, setMapOpen] = useState(false);
  const [menuNodeId, setMenuNodeId] = useState(null);
  const [menuPosition, setMenuPosition] = useState({ left: 8, top: 8 });
  const [compareA, setCompareA] = useState(null);
  const [deleteId, setDeleteId] = useState(null);
  const [rewind, setRewind] = useState(0);
  const [expandedPath, setExpandedPath] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState(() => new Set());
  const [announcement, setAnnouncement] = useState('');
  const [menuBounds, setMenuBounds] = useState(null);
  const pathRef = useRef(null);
  const selectedRef = useRef(null);
  const menuRef = useRef(null);
  const triggerRefs = useRef(new Map());
  const dialogRef = useRef(null);
  const restoreRef = useRef(null);
  const resizeRef = useRef(null);
  const path = useMemo(() => getPath(project.nodes, currentNodeId), [project.nodes, currentNodeId]);
  const selected = path[path.length - 1] ?? project.nodes[0];
  const parent = selected?.parentId ? project.nodes.find((node) => node.id === selected.parentId) : null;
  const forks = useMemo(() => project.nodes.filter((node) => node.parentId === currentNodeId), [project.nodes, currentNodeId]);
  const siblings = useMemo(() => parent ? project.nodes.filter((node) => node.parentId === parent.id && node.id !== currentNodeId) : [], [project.nodes, parent, currentNodeId]);
  const index = Math.min(rewind, Math.max(0, path.length - 1));
  const menuNode = project.nodes.find((node) => node.id === menuNodeId);
  const deleteNode = project.nodes.find((node) => node.id === deleteId);
  const isPhone = layout === 'phone';

  useEffect(() => setRewind(Math.max(path.length - 1, 0)), [currentNodeId, path.length]);
  useEffect(() => {
    if (path.length <= 5 || expandedPath) selectedRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: behavior() });
  }, [currentNodeId, path.length, expandedPath]);
  const register = useCallback((id, element) => {
    if (element) triggerRefs.current.set(id, element);
    else triggerRefs.current.delete(id);
  }, []);
  const select = useCallback((id, event) => {
    if (event?.shiftKey) {
      if (compareA && compareA !== id) {
        dispatch({ type: 'OPEN_COMPARE', payload: { projectId: project.id, aId: compareA, bId: id, mode: compareMode } });
        setCompareA(null);
        setAnnouncement('');
      } else {
        setCompareA(id);
        setAnnouncement('Shift-click another version to compare.');
      }
      return;
    }
    dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId: id } });
  }, [compareA, compareMode, dispatch, project.id]);
  const openMenu = useCallback((id, event) => {
    event.stopPropagation();
    triggerRefs.current.set(`${id}:menu`, event.currentTarget);
    setMenuBounds(event.currentTarget.getBoundingClientRect());
    setMenuNodeId(id);
  }, []);
  const closeMenu = useCallback((restore) => {
    const trigger = triggerRefs.current.get(`${menuNodeId}:menu`);
    setMenuNodeId(null);
    if (restore && trigger?.isConnected) trigger.focus();
  }, [menuNodeId]);
  const closeMap = useCallback(() => setMapOpen(false), []);

  useEffect(() => {
    if (!menuNodeId) return undefined;
    menuRef.current?.querySelector('button')?.focus();
    const position = () => {
      const box = menuRef.current?.getBoundingClientRect();
      const anchor = menuBounds;
      if (!box || !anchor || isPhone) return;
      const margin = 8;
      setMenuPosition({
        left: Math.max(margin, Math.min(anchor.left, window.innerWidth - box.width - margin)),
        top: box.bottom > window.innerHeight - margin
          ? Math.max(margin, anchor.top - box.height - margin)
          : Math.min(anchor.bottom + margin, window.innerHeight - box.height - margin),
      });
    };
    const frame = window.requestAnimationFrame(position);
    const outside = (event) => { if (!menuRef.current?.contains(event.target)) closeMenu(true); };
    const keys = (event) => {
      const items = Array.from(menuRef.current?.querySelectorAll('button') ?? []);
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation(); closeMenu(true);
      } else if (isPhone && event.key === 'Tab' && items.length) {
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); event.stopImmediatePropagation(); items[items.length - 1].focus(); }
        else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); event.stopImmediatePropagation(); items[0].focus(); }
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && items.length) {
        event.preventDefault();
        const i = items.indexOf(document.activeElement);
        items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', keys);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keys); };
  }, [menuNodeId, menuBounds, closeMenu, isPhone]);

  useEffect(() => {
    if (!deleteId) return undefined;
    restoreRef.current = triggerRefs.current.get(`${deleteId}:menu`);
    dialogRef.current?.querySelector('button')?.focus();
    const keys = (event) => {
      const items = Array.from(dialogRef.current?.querySelectorAll('button') ?? []);
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); setDeleteId(null); }
      else if (event.key === 'Tab' && items.length) {
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); event.stopImmediatePropagation(); items[items.length - 1].focus(); }
        else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); event.stopImmediatePropagation(); items[0].focus(); }
      }
    };
    document.addEventListener('keydown', keys);
    return () => { document.removeEventListener('keydown', keys); if (restoreRef.current?.isConnected) restoreRef.current.focus(); };
  }, [deleteId]);
  useEffect(() => {
    if (!compareA) return undefined;
    const keys = (event) => { if (event.key === 'Escape') { event.stopImmediatePropagation(); setCompareA(null); setAnnouncement('Comparison cancelled.'); } };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [compareA]);

  const act = (action) => {
    const node = menuNode;
    closeMenu(action !== 'delete');
    if (!node) return;
    if (action === 'fork') { select(node.id); onFocusFork(); }
    else if (action === 'compare') {
      select(node.id);
      dispatch({ type: 'OPEN_COMPARE', payload: { projectId: project.id, aId: node.id, bId: null, mode: compareMode } });
    }
    else if (action === 'promote') {
      dispatch({ type: 'PROMOTE', payload: { projectId: project.id, nodeId: project.promotedNodeId === node.id ? null : node.id } });
      onMessage(project.promotedNodeId === node.id ? 'Promotion removed.' : 'Version promoted.');
    } else if (action === 'delete' && node.id !== project.rootNodeId) setDeleteId(node.id);
  };
  const scrub = (step, commit) => {
    const next = Math.max(0, Math.min(path.length - 1, step));
    const node = path[next];
    setRewind(next);
    if (!node) return;
    previewRef.current?.showNode(node);
    const text = node.changedKnob ? `${formatValue(node.changedKnob.knob)} ${formatValue(node.changedKnob.value)}` : 'Original';
    setAnnouncement(`Step ${next + 1} of ${path.length}: ${text}`);
    if (commit) {
      dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId: node.id } });
      previewRef.current?.clear();
    }
  };
  const focusFork = () => onFocusFork();
  const pathNodes = path.length > 5 && !expandedPath ? [...path.slice(0, 2), null, ...path.slice(-2)] : path;
  const pathItems = pathNodes.map((node, i) => {
    if (!node) return <button key="more-path" className="st-btn studio-focus-path__expand" onClick={() => setExpandedPath(true)} aria-label={`Show ${path.length - 4} hidden versions`}>+{path.length - 4}</button>;
    const next = pathNodes[i + 1];
    const nextIndex = next ? path.findIndex((entry) => entry.id === next.id) : path.findIndex((entry) => entry.id === node.id) + 1;
    const edge = path[nextIndex];
    const knobTitle = edge?.changedKnob ? `${formatValue(edge.changedKnob.knob)}: ${formatValue(edge.changedKnob.value)}` : 'Variation';
    return (
      <div className="studio-focus-path__item" key={node.id}>
        <VersionCard node={node} project={project} family={family} selected={node.id === currentNodeId} menu={{ select, open: openMenu }} register={register} selectedRef={selectedRef} layout="path" />
        {i < pathNodes.length - 1 ? <span className="studio-focus-path__connector" title={knobTitle} role="img" aria-label={knobTitle}><ArrowRight size={12} aria-hidden="true" />{edge?.changedKnob ? formatValue(edge.changedKnob.value) : 'Variation'}</span> : null}
      </div>
    );
  });
  const menu = menuNode && portalTarget ? createPortal(
    <div className={`studio-lineage-action-backdrop ${isPhone ? 'is-phone' : ''}`}>
      {isPhone ? <button className="st-btn studio-lineage-action-backdrop__scrim" aria-label="Close version actions" onClick={() => closeMenu(true)} /> : null}
      <div ref={menuRef} role={isPhone ? 'dialog' : 'menu'} aria-modal={isPhone ? 'true' : undefined} aria-label={`Actions for ${getLineageNodeTitle(menuNode, project.rootNodeId)}`} className={`studio-lineage-actions ${isPhone ? 'is-sheet' : 'is-menu'}`} style={isPhone ? undefined : menuPosition}>
        {['fork', 'compare', 'promote', ...(menuNode.id === project.rootNodeId ? [] : ['delete'])].map((action) => (
          <button key={action} type="button" role={isPhone ? undefined : 'menuitem'} onClick={() => act(action)} className="st-btn">
            {action === 'fork' ? 'Fork from here' : action === 'compare' ? 'Compare with...' : action === 'promote' ? (project.promotedNodeId === menuNode.id ? 'Remove promotion' : 'Promote') : 'Delete'}
          </button>
        ))}
        {isPhone ? <button type="button" onClick={() => closeMenu(true)} className="st-btn">Cancel</button> : null}
      </div>
    </div>, portalTarget,
  ) : null;
  const deleteDialog = deleteNode && portalTarget ? createPortal(
    <div className="studio-lineage-dialog-backdrop"><section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="lineage-delete-title" className="studio-lineage-delete-dialog">
      <h3 id="lineage-delete-title">Delete this version?</h3>
      <p>This will delete {subtreeCount(project.nodes, deleteId)} version{subtreeCount(project.nodes, deleteId) === 1 ? '' : 's'} in this branch. You can undo this action.</p>
      <div><button type="button" onClick={() => setDeleteId(null)} className="st-btn">Cancel</button><button type="button" onClick={() => {
        dispatch({ type: 'DELETE_NODE', payload: { projectId: project.id, nodeId: deleteId } });
        onMessage(`Deleted ${subtreeCount(project.nodes, deleteId)} versions.`, true);
        setDeleteId(null);
      }} className="st-btn">Delete</button></div>
    </section></div>, portalTarget,
  ) : null;

  const beginResize = (event) => {
    const workspace = event.currentTarget.closest('.studio-workspace');
    if (!workspace) return;
    const height = parseFloat(getComputedStyle(workspace).getPropertyValue('--lineage-height')) || lineageHeight;
    resizeRef.current = { y: event.clientY, height, workspace };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const resizeMove = (event) => {
    if (!resizeRef.current) return;
    const { y, height, workspace } = resizeRef.current;
    workspace.style.setProperty('--lineage-height', `${Math.max(160, Math.min(innerHeight * 0.5, height + y - event.clientY))}px`);
  };
  const endResize = (event) => {
    if (!resizeRef.current) return;
    const { y, height } = resizeRef.current;
    resizeRef.current = null;
    onResize?.(Math.max(160, Math.min(innerHeight * 0.5, height + y - event.clientY)));
  };

  return (
    <section className={`studio-lineage-focus ${isPhone ? 'is-phone' : ''}`} aria-label="Version lineage" data-comparing={compareA ? 'true' : undefined}>
      {!isPhone && onResize && open ? <div className="studio-lineage-resize-handle" role="separator" aria-label="Resize lineage panel" aria-orientation="horizontal" aria-valuemin={160} aria-valuemax={Math.floor(typeof window === 'undefined' ? 450 : window.innerHeight * 0.5)} aria-valuenow={Math.round(lineageHeight)} tabIndex={0}
        onPointerDown={beginResize} onPointerMove={resizeMove} onPointerUp={endResize} onPointerCancel={endResize}
        onKeyDown={(event) => {
          if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          onResize?.(Math.max(160, Math.min(window.innerHeight * 0.5, lineageHeight + (event.key === 'ArrowUp' ? 16 : -16))));
        }} /> : null}
      <header className="studio-focus-header">
        <div className="studio-focus-header__title"><h2>Lineage</h2><span>{project.nodes.length} versions</span></div>
        <div className="studio-lineage-segmented" role="group" aria-label="Lineage view">
          <button type="button" aria-pressed={view === 'focus'} className={'st-btn ' + (view === 'focus' ? 'is-active' : '')} onClick={() => onViewChange?.('focus')}>Focus</button>
          <button type="button" aria-pressed="false" onClick={() => { onViewChange?.('focus'); setMapOpen(true); }} className="st-btn">Map</button>
        </div>
        {onToggle ? <button type="button" className="st-btn studio-focus-header__close" onClick={onToggle}>{open ? 'Collapse' : 'Expand'}</button> : null}
        {onClose ? <button type="button" className="st-btn studio-focus-header__close" onClick={onClose}>Close</button> : null}
      </header>
      {open ? <div className="studio-focus-content">
        <div className="studio-focus-path-row"><h3>Path</h3><div className="studio-focus-path" ref={pathRef}>{pathItems}</div></div>
        {path.length > 1 ? <div className="studio-focus-rewind">
          <span className="studio-focus-rewind__label">Step {index + 1} of {path.length}</span>
          <button type="button" aria-label="Previous version" disabled={index === 0} onClick={() => scrub(index - 1, true)} className="st-btn"><ArrowLeft size={16} aria-hidden="true" /></button>
          <div className="studio-focus-rewind__range">
            <input type="range" min="0" max={path.length - 1} step="1" value={index} role="slider" aria-valuemin={0} aria-valuemax={path.length - 1} aria-valuenow={index} list="studio-lineage-rewind-ticks" aria-label="Rewind selected version"
            aria-valuetext={`Step ${index + 1} of ${path.length}: ${path[index]?.changedKnob ? `${formatValue(path[index].changedKnob.knob)} ${formatValue(path[index].changedKnob.value)}` : 'Original'}`}
            onChange={(event) => scrub(Number(event.target.value), false)} onPointerUp={() => scrub(index, true)}
            onKeyUp={(event) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) scrub(index, true); }} />
            <span className="studio-focus-rewind__ticks" aria-hidden="true">{path.map((node, step) => <span key={node.id} style={{ left: `${path.length > 1 ? step / (path.length - 1) * 100 : 0}%` }} />)}</span>
            <datalist id="studio-lineage-rewind-ticks">{path.map((node, step) => <option key={node.id} value={step} />)}</datalist>
          </div>
          <button type="button" aria-label="Next version" disabled={index === path.length - 1} onClick={() => scrub(index + 1, true)} className="st-btn"><ArrowRight size={16} aria-hidden="true" /></button>
        </div> : null}
        <div className={`studio-focus-row ${forks.length ? '' : 'studio-focus-row--empty'}`}><h3>Forks from here <span>({forks.length})</span></h3>
          {forks.length ? <div className="studio-focus-cards">{forks.map((node) => <VersionCard key={node.id} node={node} project={project} family={family} selected={false} menu={{ select, open: openMenu }} register={register} layout={isPhone ? 'grid' : 'row'} />)}</div>
            : <div className="studio-focus-empty"><span>No forks yet. Arm a knob and fork.</span><button type="button" className="st-btn st-btn--secondary st-btn--sm" onClick={focusFork}>Open knobs</button></div>}
        </div>
        {siblings.length ? <div className="studio-focus-row studio-focus-row--alternatives"><h3>Alternatives <span>({siblings.length})</span></h3><div className="studio-focus-cards">
          {siblings.map((node) => <VersionCard key={node.id} node={node} project={project} family={family} selected={false} menu={{ select, open: openMenu }} register={register} layout={isPhone ? 'grid' : 'row'} />)}
        </div></div> : null}
      </div> : null}
      <p className="studio-visually-hidden" role="status" aria-live="polite">{announcement}</p>
      {menu}{deleteDialog}
      {mapOpen ? <LineageMapDialog project={project} family={family} currentNodeId={currentNodeId}
        onSelectNode={select} onOpenNodeMenu={openMenu} onClose={closeMap}
        collapsedIds={collapsedIds} onSetCollapsedIds={setCollapsedIds} portalTarget={portalTarget} /> : null}
    </section>
  );
}