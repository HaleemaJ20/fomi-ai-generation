'use client';

import Image from 'next/image';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findImage, formatValue } from '@/lib/studio/knobs.js';
import {
  getLineageLayout,
  LINEAGE_NODE_HEIGHT,
  LINEAGE_NODE_WIDTH,
} from '@/lib/studio/lineageLayout.js';

const getNodeLabel = (node) =>
  node.changedKnob
    ? `${formatValue(node.changedKnob.knob)}: ${formatValue(node.changedKnob.value)}`
    : 'Original';

const getSubtreeSize = (nodes, nodeId) => {
  const childrenById = new Map(nodes.map((node) => [node.id, []]));
  nodes.forEach((node) => {
    if (node.parentId && childrenById.has(node.parentId)) {
      childrenById.get(node.parentId).push(node.id);
    }
  });

  const pending = [nodeId];
  const visited = new Set();
  while (pending.length) {
    const currentId = pending.pop();
    if (!currentId || visited.has(currentId)) {
      continue;
    }
    visited.add(currentId);
    pending.push(...(childrenById.get(currentId) ?? []));
  }
  return visited.size;
};

const LineageNode = memo(function LineageNode({
  entry,
  image,
  selected,
  promoted,
  focused,
  onSelect,
  onNodeKeyDown,
  onOpenMenu,
  onToggleBranch,
  setNodeRef,
}) {
  const { node, x, y, depth, posInSet, setSize, childCount, expanded } = entry;
  const label = getNodeLabel(node);

  return (
    <div
      className="studio-lineage-node"
      style={{ left: x, top: y, width: LINEAGE_NODE_WIDTH, height: LINEAGE_NODE_HEIGHT }}
    >
      <button
        ref={(element) => setNodeRef(node.id, element)}
        type="button"
        role="treeitem"
        aria-level={depth + 1}
        aria-posinset={posInSet}
        aria-setsize={setSize}
        aria-selected={selected}
        aria-expanded={childCount ? expanded : undefined}
        tabIndex={focused ? 0 : -1}
        onFocus={() => onSelect(node.id, false)}
        onClick={(event) => onSelect(node.id, true, event)}
        onKeyDown={(event) => onNodeKeyDown(event, entry)}
        onContextMenu={(event) => {
          event.preventDefault();
          onOpenMenu(node.id, event);
        }}
        className={`st-btn studio-lineage-node__select ${selected ? 'is-selected' : ''} ${promoted ? 'is-promoted' : ''}`}
        aria-label={`${label}${promoted ? ', promoted' : ''}`}
      >
        {image ? (
          <Image
            src={image.url}
            alt=""
            width={64}
            height={64}
            sizes="64px"
            className="studio-lineage-node__thumbnail"
            draggable={false}
          />
        ) : (
          <span className="studio-lineage-node__thumbnail studio-lineage-node__placeholder" aria-hidden="true" />
        )}
        <span className="studio-lineage-node__label">{label}</span>
        {promoted ? <span className="studio-lineage-node__promoted">Promoted</span> : null}
      </button>
      {childCount ? (
        <button
          type="button"
          className="st-btn studio-lineage-node__toggle"
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label} branch`}
          onClick={() => onToggleBranch(node.id, expanded)}
          tabIndex={-1}
        >
          {expanded ? '−' : '+'}
        </button>
      ) : null}
      <button
        type="button"
        ref={(element) => setNodeRef(`${node.id}:menu`, element)}
        className="st-btn studio-lineage-node__menu-trigger"
        aria-label={`Actions for ${label}`}
        aria-haspopup="menu"
        onClick={(event) => onOpenMenu(node.id, event)}
        tabIndex={-1}
      >
        ...
      </button>
    </div>
  );
});

const LineageConnectors = memo(function LineageConnectors({ connectors, width, height }) {
  return (
    <div className="studio-lineage-canvas__connectors" aria-hidden="true">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {connectors.map(({ from, to }) => {
          const startX = from.x + LINEAGE_NODE_WIDTH;
          const startY = from.centerY;
          const endX = to.x;
          const endY = to.centerY;
          const bendX = startX + (endX - startX) / 2;
          return (
            <path
              key={`${from.node.id}:${to.node.id}`}
              d={`M ${startX} ${startY} C ${bendX} ${startY}, ${bendX} ${endY}, ${endX} ${endY}`}
              className="studio-lineage-connector"
            />
          );
        })}
      </svg>
      {connectors.map(({ from, to, label }) => (
        <span
          key={`label:${from.node.id}:${to.node.id}`}
          className="studio-lineage-connector-label"
          style={{
            left: from.x + LINEAGE_NODE_WIDTH + (to.x - from.x - LINEAGE_NODE_WIDTH) / 2,
            top: (from.centerY + to.centerY) / 2,
          }}
        >
          {label}
        </span>
      ))}
    </div>
  );
});

export default function LineagePanel({
  project,
  family,
  currentNodeId,
  dispatch,
  previewRef,
  onMessage,
  open = true,
  onToggle,
}) {
  const [collapsedIds, setCollapsedIds] = useState(() => new Set());
  const [focusedNodeId, setFocusedNodeId] = useState(currentNodeId);
  const [rewindIndex, setRewindIndex] = useState(0);
  const [menuNodeId, setMenuNodeId] = useState(null);
  const [deleteNodeId, setDeleteNodeId] = useState(null);
  const [compareAId, setCompareAId] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [zoom, setZoom] = useState(1);
  const [menuPosition, setMenuPosition] = useState({ left: 12, top: 12 });
  const scrollRef = useRef(null);
  const nodeRefs = useRef(new Map());
  const menuRef = useRef(null);
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);

  const layout = useMemo(
    () => getLineageLayout(project.nodes, project.rootNodeId, collapsedIds),
    [collapsedIds, project.nodes, project.rootNodeId],
  );
  const visibleNodeIds = useMemo(() => new Set(layout.nodes.map((entry) => entry.node.id)), [layout.nodes]);
  const effectiveFocusedNodeId = visibleNodeIds.has(focusedNodeId)
    ? focusedNodeId
    : layout.nodes[0]?.node.id ?? null;
  const nodePositionById = useMemo(
    () => new Map(layout.nodes.map((entry) => [entry.node.id, entry])),
    [layout.nodes],
  );
  const path = useMemo(() => {
    const nodeById = new Map(project.nodes.map((node) => [node.id, node]));
    const result = [];
    let node = nodeById.get(currentNodeId) ?? null;
    const visited = new Set();
    while (node && !visited.has(node.id)) {
      visited.add(node.id);
      result.unshift(node);
      node = node.parentId ? nodeById.get(node.parentId) ?? null : null;
    }
    return result;
  }, [currentNodeId, project.nodes]);
  const selectedPathIndex = Math.max(0, path.findIndex((node) => node.id === currentNodeId));
  const activeRewindIndex = Math.min(rewindIndex, Math.max(path.length - 1, 0));
  const scaledWidth = layout.width * zoom;
  const scaledHeight = layout.height * zoom;

  useEffect(() => {
    setRewindIndex(selectedPathIndex);
  }, [selectedPathIndex, currentNodeId]);

  useEffect(() => {
    if (!menuNodeId) {
      return undefined;
    }

    menuRef.current?.querySelector('button')?.focus();
    const onPointerDown = (event) => {
      if (!menuRef.current?.contains(event.target)) {
        setMenuNodeId(null);
      }
    };
    const onKeyDown = (event) => {
      const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? []);
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuNodeId(null);
        nodeRefs.current.get(`${menuNodeId}:menu`)?.focus();
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && items.length) {
        event.preventDefault();
        const index = items.indexOf(document.activeElement);
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuNodeId]);

  useEffect(() => {
    if (!deleteNodeId) {
      return undefined;
    }

    returnFocusRef.current = nodeRefs.current.get(`${deleteNodeId}:menu`)
      ?? nodeRefs.current.get(deleteNodeId);
    const dialog = dialogRef.current;
    dialog?.querySelector('button')?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDeleteNodeId(null);
        return;
      }

      if (event.key !== 'Tab' || !dialog) {
        return;
      }
      const focusable = Array.from(dialog.querySelectorAll('button:not([disabled])'));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (returnFocusRef.current?.isConnected) {
        returnFocusRef.current.focus();
      }
    };
  }, [deleteNodeId]);

  useEffect(() => {
    if (!compareAId) {
      return undefined;
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setCompareAId(null);
        setAnnouncement('Comparison cancelled.');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [compareAId]);

  const setNodeRef = useCallback((nodeId, element) => {
    if (element) {
      nodeRefs.current.set(nodeId, element);
    } else {
      nodeRefs.current.delete(nodeId);
    }
  }, []);

  const openMenu = useCallback((nodeId, event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(bounds.left, window.innerWidth - 220));
    const top = Math.max(8, Math.min(bounds.bottom, window.innerHeight - 190));
    setMenuPosition({ left, top });
    setMenuNodeId(nodeId);
  }, []);

  const selectNode = useCallback((nodeId, shouldSelect, event) => {
    setFocusedNodeId(nodeId);
    if (!shouldSelect) {
      return;
    }
    if (compareAId && compareAId !== nodeId) {
      dispatch({ type: 'OPEN_COMPARE', payload: { aId: compareAId, bId: nodeId, mode: 'side-by-side' } });
      setAnnouncement('Comparison selected.');
      onMessage('Comparison ready. The selected version is now on stage.');
      setCompareAId(null);
    }
    dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId } });
    if (event?.shiftKey && compareAId && compareAId !== nodeId) {
      event.preventDefault();
    }
  }, [compareAId, dispatch, onMessage, project.id]);

  const toggleBranch = useCallback((nodeId, expanded) => {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (expanded) {
        next.add(nodeId);
      } else {
        next.delete(nodeId);
      }
      return next;
    });
    if (expanded && nodePositionById.has(focusedNodeId)) {
      const focused = nodePositionById.get(focusedNodeId);
      if (focused.parentId === nodeId) {
        setFocusedNodeId(nodeId);
        nodeRefs.current.get(nodeId)?.focus();
      }
    }
  }, [focusedNodeId, nodePositionById]);

  const focusNode = useCallback((nodeId) => {
    if (!nodeId) {
      return;
    }
    setFocusedNodeId(nodeId);
    nodeRefs.current.get(nodeId)?.focus();
  }, []);

  const handleNodeKeyDown = useCallback((event, entry) => {
    const { node, parentId, childCount, expanded } = entry;
    const siblings = layout.nodes.filter((item) => item.parentId === parentId);
    const siblingIndex = siblings.findIndex((item) => item.node.id === node.id);
    let targetId = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      targetId = siblings[(siblingIndex + (event.key === 'ArrowDown' ? 1 : -1) + siblings.length) % siblings.length]?.node.id;
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (childCount && expanded) {
        toggleBranch(node.id, true);
      } else {
        targetId = parentId;
      }
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (childCount && !expanded) {
        toggleBranch(node.id, false);
      } else {
        targetId = layout.nodes.find((item) => item.parentId === node.id)?.node.id;
      }
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      targetId = layout.nodes[event.key === 'Home' ? 0 : layout.nodes.length - 1]?.node.id;
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectNode(node.id, true, event);
    } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      openMenu(node.id, event);
    }
    if (targetId) {
      focusNode(targetId);
    }
  }, [focusNode, layout.nodes, openMenu, selectNode, toggleBranch]);

  const commitRewind = useCallback(() => {
    const node = path[activeRewindIndex];
    if (!node) {
      return;
    }
    dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId: node.id } });
    previewRef.current?.clear();
  }, [activeRewindIndex, dispatch, path, previewRef, project.id]);

  const previewRewind = (event) => {
    const index = Number(event.target.value);
    const node = path[index];
    setRewindIndex(index);
    if (node) {
      previewRef.current?.showNode(node);
      setAnnouncement(`Step ${index + 1} of ${path.length}`);
    }
  };

  const fitTree = () => {
    const viewport = scrollRef.current;
    if (!viewport) {
      return;
    }
    const availableWidth = Math.max(1, viewport.clientWidth - 24);
    const availableHeight = Math.max(1, viewport.clientHeight - 24);
    setZoom(Math.min(1, availableWidth / layout.width, availableHeight / layout.height));
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    viewport.scrollTo({ left: 0, top: 0, behavior });
  };

  const chooseMenuAction = (action) => {
    const nodeId = menuNodeId;
    const node = project.nodes.find((item) => item.id === nodeId);
    setMenuNodeId(null);
    if (!node) {
      return;
    }

    if (action === 'fork') {
      dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId } });
    } else if (action === 'compare') {
      dispatch({ type: 'SELECT_NODE', payload: { projectId: project.id, nodeId } });
      setCompareAId(nodeId);
      setAnnouncement('Choose another version to compare. Press Escape to cancel.');
    } else if (action === 'promote') {
      dispatch({
        type: 'PROMOTE',
        payload: { projectId: project.id, nodeId: project.promotedNodeId === nodeId ? null : nodeId },
      });
      onMessage(project.promotedNodeId === nodeId ? 'Promotion removed.' : 'Version promoted.');
    } else if (action === 'delete' && node.id !== project.rootNodeId) {
      setDeleteNodeId(nodeId);
    }
  };

  const confirmDelete = () => {
    const node = project.nodes.find((item) => item.id === deleteNodeId);
    if (!node || node.id === project.rootNodeId) {
      setDeleteNodeId(null);
      return;
    }
    const affectedCount = getSubtreeSize(project.nodes, node.id);
    dispatch({ type: 'DELETE_NODE', payload: { projectId: project.id, nodeId: node.id } });
    onMessage(`Deleted ${affectedCount} version${affectedCount === 1 ? '' : 's'}.`, true);
    setDeleteNodeId(null);
  };

  const activeMenuNode = project.nodes.find((node) => node.id === menuNodeId);
  const deleteNode = project.nodes.find((node) => node.id === deleteNodeId);
  const deleteAffectedCount = deleteNode ? getSubtreeSize(project.nodes, deleteNode.id) : 0;

  return (
    <section className="studio-lineage-panel" aria-label="Version lineage">
      <header className="studio-lineage-panel__header">
        <div className="studio-lineage-panel__title">
          <h2>Lineage</h2>
          <span>{project.nodes.length} versions</span>
        </div>
        {open ? (
          <>
            <div className="studio-lineage-panel__rewind">
              <label htmlFor="studio-lineage-rewind">REWIND</label>
              <input
                id="studio-lineage-rewind"
                type="range"
                min="0"
                max={Math.max(path.length - 1, 0)}
                step="1"
                value={activeRewindIndex}
                onChange={previewRewind}
                onPointerUp={commitRewind}
                onKeyUp={(event) => {
                  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                    commitRewind();
                  }
                }}
                disabled={path.length < 2}
                role="slider"
                aria-valuetext={`Step ${activeRewindIndex + 1} of ${path.length}`}
              />
              <span aria-hidden="true">{activeRewindIndex + 1}/{path.length}</span>
            </div>
            <button type="button" className="st-btn studio-lineage-panel__fit" onClick={fitTree}>
              Fit
            </button>
          </>
        ) : null}
        {onToggle ? (
          <button
            type="button"
            className="st-btn studio-lineage-panel__toggle"
            onClick={onToggle}
            aria-expanded={open}
          >
            {open ? 'Collapse' : 'Expand'}
          </button>
        ) : null}
        {compareAId ? (
          <div className="studio-lineage-panel__compare-prompt">
            <span>Choose B by selecting another node. Esc cancels.</span>
            <button type="button" onClick={() => setCompareAId(null)} className="st-btn">Cancel</button>
          </div>
        ) : null}
      </header>

      {open ? <div
        ref={scrollRef}
        className="studio-lineage-scroll"
        role="tree"
        aria-label="Version lineage tree"
        aria-multiselectable="false"
      >
        <div
          className="studio-lineage-canvas"
          style={{ width: scaledWidth, height: scaledHeight }}
        >
          <div
            className="studio-lineage-canvas__scaled"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${zoom})`,
            }}
          >
            <LineageConnectors
              connectors={layout.connectors}
              width={layout.width}
              height={layout.height}
            />
            {layout.nodes.map((entry) => {
              const image = findImage(family, entry.node.imageId) ?? family.base;
              return (
                <LineageNode
                  key={entry.node.id}
                  entry={entry}
                  image={image}
                  selected={entry.node.id === currentNodeId}
                  promoted={entry.node.id === project.promotedNodeId}
                  focused={entry.node.id === effectiveFocusedNodeId}
                  onSelect={selectNode}
                  onNodeKeyDown={handleNodeKeyDown}
                  onOpenMenu={openMenu}
                  onToggleBranch={toggleBranch}
                  setNodeRef={setNodeRef}
                />
              );
            })}
          </div>
        </div>
      </div> : null}

      <p className="studio-visually-hidden" role="status" aria-live="polite">{announcement}</p>

      {activeMenuNode ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${getNodeLabel(activeMenuNode)}`}
          className="studio-lineage-menu"
          style={{ left: menuPosition.left, top: menuPosition.top }}
        >
          <button type="button" role="menuitem" onClick={() => chooseMenuAction('fork')} className="st-btn">Fork from here</button>
          <button type="button" role="menuitem" onClick={() => chooseMenuAction('compare')} className="st-btn">Compare with...</button>
          <button type="button" role="menuitem" onClick={() => chooseMenuAction('promote')} className="st-btn">
            {project.promotedNodeId === activeMenuNode.id ? 'Remove promotion' : 'Promote'}
          </button>
          {activeMenuNode.id !== project.rootNodeId ? (
            <button type="button" role="menuitem" onClick={() => chooseMenuAction('delete')} className="st-btn">Delete</button>
          ) : null}
        </div>
      ) : null}

      {deleteNode ? (
        <div className="studio-lineage-dialog-backdrop">
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="studio-lineage-delete-title"
            className="studio-lineage-delete-dialog"
          >
            <h3 id="studio-lineage-delete-title">Delete this version?</h3>
            <p>
              This will delete {deleteAffectedCount} version
              {deleteAffectedCount === 1 ? '' : 's'} in this branch.
              You can undo this action.
            </p>
            <div>
              <button type="button" onClick={() => setDeleteNodeId(null)} className="st-btn">Cancel</button>
              <button type="button" onClick={confirmDelete} className="st-btn">Delete</button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
