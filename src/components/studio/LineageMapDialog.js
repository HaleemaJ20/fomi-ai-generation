'use client';

import Image from 'next/image';
import { createPortal } from 'react-dom';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useModalScrollLock from '@/hooks/useModalScrollLock.js';
import { findImage } from '@/lib/studio/knobs.js';
import { getLineageLayout, getLineageNodeLabel, getLineageNodeTitle, LINEAGE_NODE_HEIGHT, LINEAGE_NODE_WIDTH } from '@/lib/studio/lineageLayout.js';

const MIN_SCALE = 0.6;
const MAX_SCALE = 2.5;

const MapNode = memo(function MapNode({ entry, label, title, image, selected, focused, onSelect, onFocusNode, onHover, onClearHover, onKeyDown, onMenu, onToggle, setRef }) {
  const { node, x, y, depth, posInSet, setSize, childCount, expanded } = entry;
  return (
    <div className="studio-lineage-map-node" role="none" style={{ left: x, top: y, width: LINEAGE_NODE_WIDTH, height: LINEAGE_NODE_HEIGHT }}>
      <button id={`lineage-map-node-${node.id}`} ref={(element) => setRef(node.id, element)} type="button" role="treeitem" aria-level={depth + 1}
        aria-posinset={posInSet} aria-setsize={setSize} aria-selected={selected}
        aria-expanded={childCount ? expanded : undefined} tabIndex={focused ? 0 : -1}
        aria-label={title} title={title} className={`st-btn studio-lineage-map-node__card ${selected ? 'is-selected' : ''}`}
        onFocus={() => { onFocusNode(node.id); onHover(node.id); }} onBlur={() => onClearHover(node.id)}
        onMouseEnter={() => onHover(node.id)} onMouseLeave={() => onClearHover(node.id)}
        onClick={(event) => onSelect(node.id, true, event)} onKeyDown={(event) => onKeyDown(event, entry)}
        onContextMenu={(event) => { event.preventDefault(); onMenu(node.id, event); }}>
        <Image src={image.url} alt="" width={60} height={60} sizes="60px" className="studio-lineage-map-node__thumbnail" draggable={false} />
        <span className="studio-lineage-map-node__label">{label}</span>
      </button>
      {childCount ? <button type="button" className="st-btn studio-lineage-map-node__branch-toggle" tabIndex={-1}
        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label} branch`} onClick={() => onToggle(node.id, expanded)}>{expanded ? '−' : '+'}</button> : null}
      <button type="button" ref={(element) => setRef(`${node.id}:menu`, element)} className="st-btn studio-lineage-map-node__menu"
        aria-label={`Actions for ${title}`} aria-haspopup="menu" onClick={(event) => onMenu(node.id, event)}>...</button>
    </div>
  );
});

export default function LineageMapDialog({ project, family, currentNodeId, onSelectNode, onOpenNodeMenu, onClose, collapsedIds, onSetCollapsedIds, portalTarget }) {
  useModalScrollLock(true);
  const [orientation, setOrientation] = useState('horizontal');
  const [hoveredId, setHoveredId] = useState(currentNodeId);
  const [focusedId, setFocusedId] = useState(currentNodeId);
  const viewportRef = useRef(null);
  const worldRef = useRef(null);
  const dialogRef = useRef(null);
  const nodeRefs = useRef(new Map());
  const transformRef = useRef({ scale: 1, x: 0, y: 0 });
  const pointersRef = useRef(new Map());
  const dragRef = useRef(null);
  const pinchRef = useRef(null);
  const initializedRef = useRef(false);
  const restoreFocusRef = useRef(null);
  const layout = useMemo(() => getLineageLayout(project.nodes, project.rootNodeId, collapsedIds, orientation), [project.nodes, project.rootNodeId, collapsedIds, orientation]);
  const selectedPosition = layout.nodes.find((entry) => entry.node.id === currentNodeId) ?? layout.nodes[0];
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const connectorLabels = useMemo(() => {
    const pathIds = new Set();
    let node = project.nodes.find((entry) => entry.id === currentNodeId);
    while (node && !pathIds.has(node.id)) {
      pathIds.add(node.id);
      node = project.nodes.find((entry) => entry.id === node.parentId);
    }

    const labels = layout.connectors
      .filter(({ to }) => pathIds.has(to.node.id) || to.node.id === hoveredId)
      .map(({ from, to }) => {
        const vertical = orientation === 'vertical';
        const text = to.node.changedKnob ? getLineageNodeLabel(project.nodes, to.node, project.rootNodeId) : 'Variation';
        return {
          from,
          to,
          text,
          title: getLineageNodeTitle(to.node, project.rootNodeId),
          selectedPath: pathIds.has(to.node.id),
          left: vertical ? from.centerX : (from.x + LINEAGE_NODE_WIDTH + to.x) / 2,
          top: vertical ? (from.y + LINEAGE_NODE_HEIGHT + to.y) / 2 : (from.centerY + to.centerY) / 2,
          width: Math.max(42, text.length * 7 + 18),
        };
      })
      .sort((left, right) => Number(right.selectedPath) - Number(left.selectedPath));

    return labels.filter((label, index) => {
      if (label.selectedPath) return true;
      return !labels.slice(0, index).some((other) => (
        Math.abs(label.left - other.left) < (label.width + other.width) / 2 + 8
        && Math.abs(label.top - other.top) < 28
      ));
    });
  }, [currentNodeId, hoveredId, layout.connectors, orientation, project.nodes, project.rootNodeId]);

  const applyTransform = useCallback((scale, x, y, smooth = false) => {
    const boundedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
    transformRef.current = { scale: boundedScale, x, y };
    const world = worldRef.current;
    if (world) {
      world.style.setProperty('--lineage-map-scale', String(boundedScale));
      world.style.setProperty('--lineage-map-x', `${x}px`);
      world.style.setProperty('--lineage-map-y', `${y}px`);
      world.classList.toggle('is-smooth', smooth);
    }
  }, []);

  const centerSelected = useCallback((scale = transformRef.current.scale, smooth = true) => {
    const viewport = viewportRef.current;
    if (!viewport || !selectedPosition) return;
    applyTransform(scale, viewport.clientWidth / 2 - selectedPosition.centerX * scale, viewport.clientHeight / 2 - selectedPosition.centerY * scale, smooth);
  }, [applyTransform, selectedPosition]);

  const fitAll = useCallback((smooth = true) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scale = Math.max(MIN_SCALE, Math.min(1, (viewport.clientWidth - 80) / layout.width, (viewport.clientHeight - 80) / layout.height));
    applyTransform(scale, (viewport.clientWidth - layout.width * scale) / 2, (viewport.clientHeight - layout.height * scale) / 2, smooth && !reducedMotion());
  }, [applyTransform, layout.width, layout.height]);

  const zoomCenter = useCallback((factor) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const current = transformRef.current;
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, current.scale * factor));
    const x = viewport.clientWidth / 2;
    const y = viewport.clientHeight / 2;
    const worldX = (x - current.x) / current.scale;
    const worldY = (y - current.y) / current.scale;
    applyTransform(scale, x - worldX * scale, y - worldY * scale);
  }, [applyTransform]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const resize = () => setOrientation(viewport.clientWidth < viewport.clientHeight ? 'vertical' : 'horizontal');
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    resize();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!portalTarget) return undefined;
    restoreFocusRef.current = document.activeElement;
    dialogRef.current?.querySelector('button')?.focus();
    const keydown = (event) => {
      if (event.key === 'Escape') {
        if (document.querySelector('.studio-lineage-actions, .studio-lineage-delete-dialog')) return;
        event.preventDefault(); event.stopImmediatePropagation(); onClose();
      } else if (event.key === 'Tab' && dialogRef.current) {
        const items = Array.from(dialogRef.current.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])'));
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); event.stopImmediatePropagation(); items[items.length - 1]?.focus(); }
        else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); event.stopImmediatePropagation(); items[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (restoreFocusRef.current?.isConnected) restoreFocusRef.current.focus();
    };
  }, [onClose, portalTarget]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const wheel = (event) => {
      event.preventDefault();
      const bounds = viewport.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      const current = transformRef.current;
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, current.scale * (event.deltaY < 0 ? 1.12 : 0.89)));
      const worldX = (x - current.x) / current.scale;
      const worldY = (y - current.y) / current.scale;
      applyTransform(scale, x - worldX * scale, y - worldY * scale);
    };
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => viewport.removeEventListener('wheel', wheel);
  }, [applyTransform]);

  useEffect(() => {
    if (!selectedPosition) return undefined;
    if (!initializedRef.current) {
      initializedRef.current = true;
      if (project.nodes.length <= 12) fitAll(false);
      else centerSelected(MIN_SCALE, false);
    } else centerSelected(transformRef.current.scale, !reducedMotion());
    return undefined;
  }, [currentNodeId, project.nodes.length, selectedPosition, fitAll, centerSelected]);

  const setRef = useCallback((id, element) => {
    if (element) nodeRefs.current.set(id, element);
    else nodeRefs.current.delete(id);
  }, []);
  const focusNode = useCallback((id) => {
    setHoveredId(id);
    setFocusedId(id);
    nodeRefs.current.get(id)?.focus();
  }, []);
  const hoverNode = useCallback((id) => setHoveredId(id), []);
  const clearHover = useCallback((id) => {
    if (document.activeElement?.id === `lineage-map-node-${id}`) return;
    setHoveredId((current) => current === id ? currentNodeId : current);
  }, [currentNodeId]);
  const toggleBranch = useCallback((id, expanded) => {
    onSetCollapsedIds((current) => {
      const next = new Set(current);
      if (expanded) next.add(id); else next.delete(id);
      return next;
    });
  }, [onSetCollapsedIds]);
  const nodeKeyDown = useCallback((event, entry) => {
    const { node, parentId, childCount, expanded } = entry;
    const siblings = layout.nodes.filter((item) => item.parentId === parentId);
    const siblingIndex = siblings.findIndex((item) => item.node.id === node.id);
    let target = null;
    if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      target = siblings[(siblingIndex + (event.key === 'ArrowDown' ? 1 : -1) + siblings.length) % siblings.length]?.node.id;
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (childCount && expanded) toggleBranch(node.id, true); else target = parentId;
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (childCount && !expanded) toggleBranch(node.id, false);
      else target = layout.nodes.find((item) => item.parentId === node.id)?.node.id;
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault(); target = layout.nodes[event.key === 'Home' ? 0 : layout.nodes.length - 1]?.node.id;
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); onSelectNode(node.id);
    } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault(); onOpenNodeMenu(node.id, event);
    }
    if (target) focusNode(target);
  }, [layout.nodes, toggleBranch, focusNode, onSelectNode, onOpenNodeMenu]);

  const pointerDown = (event) => {
    if (event.button !== 0 || event.target.closest('button')) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 1) {
      dragRef.current = { x: event.clientX, y: event.clientY, originX: transformRef.current.x, originY: transformRef.current.y };
    } else if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      pinchRef.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: transformRef.current.scale };
      dragRef.current = null;
    }
  };
  const pointerMove = (event) => {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2 && pinchRef.current) {
      const [a, b] = Array.from(pointers.values());
      const bounds = viewportRef.current.getBoundingClientRect();
      const cx = (a.x + b.x) / 2 - bounds.left;
      const cy = (a.y + b.y) / 2 - bounds.top;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const current = transformRef.current;
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, pinchRef.current.scale * distance / pinchRef.current.distance));
      const wx = (cx - current.x) / current.scale;
      const wy = (cy - current.y) / current.scale;
      applyTransform(scale, cx - wx * scale, cy - wy * scale);
    } else if (dragRef.current) {
      applyTransform(transformRef.current.scale, dragRef.current.originX + event.clientX - dragRef.current.x, dragRef.current.originY + event.clientY - dragRef.current.y);
    }
  };
  const pointerUp = (event) => {
    pointersRef.current.delete(event.pointerId);
    if (!pointersRef.current.size) { dragRef.current = null; pinchRef.current = null; }
    else if (pointersRef.current.size === 1) {
      pinchRef.current = null;
      const [point] = Array.from(pointersRef.current.values());
      dragRef.current = { x: point.x, y: point.y, originX: transformRef.current.x, originY: transformRef.current.y };
    }
  };
  const canvasKeyDown = (event) => {
    if (event.target !== event.currentTarget) return;
    const vectors = { ArrowLeft: [28, 0], ArrowRight: [-28, 0], ArrowUp: [0, 28], ArrowDown: [0, -28] };
    if (vectors[event.key]) {
      event.preventDefault();
      const [x, y] = vectors[event.key];
      applyTransform(transformRef.current.scale, transformRef.current.x + x, transformRef.current.y + y);
    }
  };
  const collapseAll = () => onSetCollapsedIds(new Set(project.nodes.filter((node) => project.nodes.some((child) => child.parentId === node.id)).map((node) => node.id)));
  if (!portalTarget) return null;

  return createPortal(
    <div className="studio-lineage-map-backdrop">
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="studio-map-title" className="studio-lineage-map-dialog">
        <header className="studio-lineage-map-dialog__header"><h2 id="studio-map-title">Lineage map</h2>
          <div className="studio-lineage-map-dialog__actions">
            <button type="button" onClick={() => fitAll()} className="st-btn">Fit all</button>
            <button type="button" onClick={() => centerSelected(transformRef.current.scale, !reducedMotion())} className="st-btn">Center on selected</button>
            <button type="button" onClick={collapseAll} className="st-btn">Collapse all branches</button>
            <button type="button" onClick={() => onSetCollapsedIds(new Set())} className="st-btn">Expand all</button>
            <button type="button" aria-label="Zoom in" onClick={() => zoomCenter(1.2)} className="st-btn">+</button>
            <button type="button" aria-label="Zoom out" onClick={() => zoomCenter(1 / 1.2)} className="st-btn">−</button>
            <button type="button" onClick={onClose} className="st-btn">Close</button>
          </div>
        </header>
        <div ref={viewportRef} className={`studio-lineage-map-viewport is-${orientation}`} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
          <div className="studio-lineage-map-tree" role="tree" aria-label="Version lineage tree map" aria-owns={layout.nodes.map((entry) => `lineage-map-node-${entry.node.id}`).join(' ')} tabIndex={0} onKeyDown={canvasKeyDown}>
            <div ref={worldRef} className="studio-lineage-map-world" role="none" style={{ width: layout.width, height: layout.height }}>
              <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} className="studio-lineage-map-connectors" aria-hidden="true">
                {layout.connectors.map(({ from, to }) => {
                  const vertical = orientation === 'vertical';
                  const sx = vertical ? from.centerX : from.x + LINEAGE_NODE_WIDTH;
                  const sy = vertical ? from.y + LINEAGE_NODE_HEIGHT : from.centerY;
                  const ex = vertical ? to.centerX : to.x;
                  const ey = vertical ? to.y : to.centerY;
                  const bend = vertical ? sy + (ey - sy) / 2 : sx + (ex - sx) / 2;
                  return <path key={`${from.node.id}:${to.node.id}`} d={vertical ? `M ${sx} ${sy} C ${sx} ${bend}, ${ex} ${bend}, ${ex} ${ey}` : `M ${sx} ${sy} C ${bend} ${sy}, ${bend} ${ey}, ${ex} ${ey}`} className="studio-lineage-map-connector" />;
                })}
              </svg>
              {connectorLabels.map(({ from, to, text, title, left, top }) => (
                <span key={`label:${from.node.id}:${to.node.id}`} className="studio-lineage-map-label" style={{ left, top }} title={title}>
                  {text}
                </span>
              ))}
              {layout.nodes.map((entry) => {
                const image = findImage(family, entry.node.imageId) ?? family.base;
                return <MapNode key={entry.node.id} entry={entry} label={getLineageNodeLabel(project.nodes, entry.node, project.rootNodeId)}
                  title={getLineageNodeTitle(entry.node, project.rootNodeId)} image={image} selected={entry.node.id === currentNodeId}
                  focused={entry.node.id === focusedId} setRef={setRef} onFocusNode={setFocusedId} onHover={hoverNode} onClearHover={clearHover} onKeyDown={nodeKeyDown} onMenu={onOpenNodeMenu} onToggle={toggleBranch}
                  onSelect={(id, select, event) => { setHoveredId(id); if (select) onSelectNode(id, event); }} />;
              })}
            </div>
          </div>
        </div>
        <footer className="studio-lineage-map-dialog__footer"><span>{project.nodes.length} versions</span>
          <button type="button" onClick={() => { onSelectNode(currentNodeId); onClose(); }} className="st-btn">Show on stage</button>
        </footer>
      </section>
    </div>, portalTarget,
  );
}