/**
 * 基于 React Flow 的全屏测试树编辑器：拖拽布局、撤销重做、右键菜单与导出入口。
 */
import { Button, Descriptions, Input, Menu, Modal, Space, Tooltip, message } from "antd";
import {
  ArrowLeft,
  Download,
  Expand,
  FoldHorizontal,
  Maximize,
  Plus,
  Redo2,
  RefreshCcw,
  Save,
  Trash2,
  Undo2
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type NodeProps,
  type ReactFlowInstance,
  type Node,
  type Edge
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { TreeNode } from "../types";
import { treeToFlow, type MindmapNodeData } from "../utils/flow";
import {
  addChildById,
  addSiblingById,
  deleteNodeById,
  ensureTreeIds,
  getNodeById,
  getPathNamesById,
  joinScenarioExpected,
  splitScenarioExpected,
  updateNodeById
} from "../utils/tree";

interface Props {
  open: boolean;
  tree: TreeNode | null;
  onChange: (tree: TreeNode) => void;
  onClose: () => void;
  onExportExcel: () => void;
}

type MenuState = { x: number; y: number; id: string } | null;

export default function MindMapEditor(props: Props) {
  if (!props.open || !props.tree) return null;
  return (
    <ReactFlowProvider>
      <MindMapEditorInner {...props} tree={props.tree} />
    </ReactFlowProvider>
  );
}

function MindMapEditorInner({ tree, onChange, onClose, onExportExcel }: Props & { tree: TreeNode }) {
  // 编辑器维护一份草稿树，保存/增删改时再同步给主页面。
  const [draftTree, setDraftTree] = useState<TreeNode>(() => ensureTreeIds(tree));
  const [selectedId, setSelectedId] = useState<string>((tree.id || ensureTreeIds(tree).id) as string);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [past, setPast] = useState<TreeNode[]>([]);
  const [future, setFuture] = useState<TreeNode[]>([]);
  const [contextMenu, setContextMenu] = useState<MenuState>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const flowRef = useRef<ReactFlowInstance | null>(null);

  const commit = useCallback(
    (next: TreeNode, nextSelectedId = selectedId) => {
      // 所有结构变更都走 commit，统一处理撤销栈、选中节点、本地暂存。
      const normalized = ensureTreeIds(next);
      setPast((items) => [...items.slice(-30), draftTree]);
      setFuture([]);
      setDraftTree(normalized);
      setSelectedId(nextSelectedId);
      onChange(normalized);
      localStorage.setItem("fridge-testpoint-tree", JSON.stringify(normalized));
    },
    [draftTree, onChange, selectedId]
  );

  const save = useCallback(() => {
    onChange(draftTree);
    localStorage.setItem("fridge-testpoint-tree", JSON.stringify(draftTree));
    message.success("导图已保存");
  }, [draftTree, onChange]);

  const undo = useCallback(() => {
    // 撤销/重做只管理树结构，不管理右键菜单或折叠状态这类视图状态。
    setPast((items) => {
      const previous = items[items.length - 1];
      if (!previous) return items;
      setFuture((next) => [draftTree, ...next]);
      setDraftTree(previous);
      onChange(previous);
      return items.slice(0, -1);
    });
  }, [draftTree, onChange]);

  const redo = useCallback(() => {
    setFuture((items) => {
      const nextTree = items[0];
      if (!nextTree) return items;
      setPast((prev) => [...prev, draftTree]);
      setDraftTree(nextTree);
      onChange(nextTree);
      return items.slice(1);
    });
  }, [draftTree, onChange]);

  const fitView = useCallback(() => {
    window.setTimeout(() => flowRef.current?.fitView({ padding: 0.22, duration: 280, minZoom: 0.46, maxZoom: 1.08 }), 0);
  }, []);

  const createSiblingAndEdit = useCallback(() => {
    const result = selectedId === draftTree.id ? addChildById(draftTree, selectedId) : addSiblingById(draftTree, selectedId);
    commit(result.tree, result.newId);
    setEditingId(result.newId);
    fitView();
  }, [commit, draftTree, selectedId]);

  const createChildAndEdit = useCallback(() => {
    const result = addChildById(draftTree, selectedId);
    setCollapsedIds((ids) => {
      const next = new Set(ids);
      next.delete(selectedId);
      return next;
    });
    commit(result.tree, result.newId);
    setEditingId(result.newId);
    fitView();
  }, [commit, draftTree, fitView, selectedId]);

  const deleteNodeWithConfirm = useCallback(
    (id: string) => {
      // 删除有子节点的分支需要二次确认，避免误删整组测试点。
      if (id === draftTree.id) {
        message.warning("根节点不能删除");
        return;
      }
      const node = getNodeById(draftTree, id);
      const remove = () => {
        commit(deleteNodeById(draftTree, id), draftTree.id);
        fitView();
      };
      if (node?.children?.length) {
        Modal.confirm({
          title: "删除节点",
          content: "该节点包含子节点，删除后其所有子节点也会被删除。",
          okText: "确认删除",
          cancelText: "取消",
          okButtonProps: { danger: true },
          onOk: remove
        });
        return;
      }
      remove();
    },
    [commit, draftTree, fitView]
  );

  const deleteSelected = useCallback(() => {
    if (selectedId === draftTree.id) {
      message.warning("根节点不能删除");
      return;
    }
    deleteNodeWithConfirm(selectedId);
  }, [deleteNodeWithConfirm, draftTree.id, selectedId]);

  const setNodeName = useCallback(
    (id: string, name: string) => {
      commit(updateNodeById(draftTree, id, (node) => (node.name = name)), id);
    },
    [commit, draftTree]
  );

  const collapseAll = () => {
    const ids = new Set<string>();
    const walk = (node: TreeNode, isRoot: boolean) => {
      if (!isRoot && node.children?.length && node.id) ids.add(node.id);
      node.children?.forEach((child) => walk(child, false));
    };
    walk(draftTree, true);
    setCollapsedIds(ids);
    fitView();
  };

  const expandAll = () => {
    setCollapsedIds(new Set());
    fitView();
  };

  const toggleCollapse = useCallback(
    (id: string) => {
      setCollapsedIds((ids) => {
        const next = new Set(ids);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      fitView();
    },
    [fitView]
  );

  const { nodes, edges } = useMemo(() => treeToFlow(draftTree, collapsedIds), [draftTree, collapsedIds]);
  const highlightedEdges = useMemo(
    // 高亮与当前节点相连的边，帮助用户在大图里定位上下文。
    (): Edge[] =>
      edges.map((edge) => {
        const related = edge.source === selectedId || edge.target === selectedId;
        return {
          ...edge,
          style: {
            ...(edge.style || {}),
            stroke: related ? "#3b82f6" : "#a8b6c8",
            strokeWidth: related ? 2.2 : 1.45
          },
          zIndex: related ? 3 : 0
        };
      }),
    [edges, selectedId]
  );
  const flowNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        selected: node.id === selectedId,
        data: {
          ...node.data,
          editing: node.id === editingId,
          selected: node.id === selectedId,
          onStartEdit: () => setEditingId(node.id),
          onToggleCollapse: () => toggleCollapse(node.id),
          onCommit: (name: string, nextAction?: "child") => {
            setEditingId(null);
            const renamed = updateNodeById(draftTree, node.id, (target) => (target.name = name));
            if (nextAction === "child") {
              const result = addChildById(renamed, node.id);
              setCollapsedIds((ids) => {
                const next = new Set(ids);
                next.delete(node.id);
                return next;
              });
              commit(result.tree, result.newId);
              setEditingId(result.newId);
              fitView();
              return;
            }
            commit(renamed, node.id);
          },
          onCancel: () => setEditingId(null)
        }
      })),
    [commit, draftTree, editingId, fitView, nodes, selectedId, toggleCollapse]
  );

  const selectedNode = getNodeById(draftTree, selectedId);

  useEffect(() => {
    fitView();
  }, [draftTree.id, fitView]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";
      if (event.key === "Escape" && !editingId) {
        onClose();
        return;
      }
      if (isTyping) return;
      if (event.ctrlKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      } else if (event.ctrlKey && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      } else if (event.ctrlKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        save();
      } else if (event.key === "Enter") {
        event.preventDefault();
        createSiblingAndEdit();
      } else if (event.key === "Tab") {
        event.preventDefault();
        createChildAndEdit();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        fitView();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createChildAndEdit, createSiblingAndEdit, deleteSelected, editingId, fitView, onClose, redo, save, undo]);

  const updateLeaf = (scenario: string, expected: string) => {
    setNodeName(selectedId, joinScenarioExpected(scenario, expected));
  };

  return (
    <Modal open footer={null} closable={false} width="100vw" className="mindmap-fullscreen-modal" styles={{ body: { padding: 0 } }}>
      <div className="mindmap-editor">
        <div className="mindmap-toolbar">
          <Space wrap>
            <Button icon={<ArrowLeft size={16} />} onClick={onClose}>
              返回
            </Button>
            <Button icon={<Save size={16} />} onClick={save}>
              保存
            </Button>
            <Button icon={<Undo2 size={16} />} disabled={!past.length} onClick={undo}>
              撤销
            </Button>
            <Button icon={<Redo2 size={16} />} disabled={!future.length} onClick={redo}>
              重做
            </Button>
            <Button icon={<Plus size={16} />} onClick={createSiblingAndEdit}>
              新增同级节点
            </Button>
            <Button icon={<Plus size={16} />} onClick={createChildAndEdit}>
              新增子节点
            </Button>
            <Button danger icon={<Trash2 size={16} />} onClick={deleteSelected}>
              删除节点
            </Button>
            <Button icon={<Expand size={16} />} onClick={expandAll}>
              展开全部
            </Button>
            <Button icon={<FoldHorizontal size={16} />} onClick={collapseAll}>
              折叠全部
            </Button>
            <Button icon={<Maximize size={16} />} onClick={fitView}>
              适应屏幕
            </Button>
            <Button icon={<RefreshCcw size={16} />} onClick={fitView}>
              重新布局
            </Button>
            <Button type="primary" icon={<Download size={16} />} onClick={onExportExcel}>
              导出 Excel
            </Button>
          </Space>
          <span className="shortcut-hint">Enter 同级 / Tab 子级 / Delete 删除 / Ctrl+S 保存 / F 适应 / Esc 退出</span>
        </div>

        <div className="mindmap-editor-body">
          <div className="mindmap-canvas">
            <ReactFlow
              nodes={flowNodes as Node[]}
              edges={highlightedEdges}
              nodeTypes={{ mindmapNode: MindmapFlowNode }}
              fitView
              minZoom={0.3}
              maxZoom={2}
              onInit={(instance) => {
                flowRef.current = instance;
                fitView();
              }}
              onNodeClick={(_, node) => setSelectedId(node.id)}
              onNodeDoubleClick={(_, node) => {
                setSelectedId(node.id);
                setEditingId(node.id);
              }}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                setSelectedId(node.id);
                setContextMenu({ x: event.clientX, y: event.clientY, id: node.id });
              }}
              onPaneClick={(event) => {
                setContextMenu(null);
                if (event.detail === 2) setSelectedId(draftTree.id as string);
              }}
              nodesDraggable={false}
              panOnDrag
              zoomOnScroll
            >
              <Background gap={22} size={1} color="#dde7f3" />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeStrokeWidth={3} />
            </ReactFlow>
            {contextMenu && (
              <div className="node-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }}>
                <Menu
                  selectable={false}
                  onClick={({ key }) => {
                    const id = contextMenu.id;
                    setContextMenu(null);
                    if (key === "edit") setEditingId(id);
                    if (key === "sibling") {
                      const result = addSiblingById(draftTree, id);
                      commit(result.tree, result.newId);
                      setEditingId(result.newId);
                    }
                    if (key === "child") {
                      const result = addChildById(draftTree, id);
                      commit(result.tree, result.newId);
                      setEditingId(result.newId);
                    }
                    if (key === "delete") {
                      deleteNodeWithConfirm(id);
                    }
                    if (key === "copy") navigator.clipboard.writeText(getNodeById(draftTree, id)?.name || "");
                  }}
                  items={[
                    { key: "edit", label: "编辑节点" },
                    { key: "sibling", label: "新增同级节点" },
                    { key: "child", label: "新增子节点" },
                    { key: "delete", label: "删除节点", danger: true },
                    { key: "copy", label: "复制节点文本" }
                  ]}
                />
              </div>
            )}
          </div>

          <NodeDetailPanel tree={draftTree} node={selectedNode} selectedId={selectedId} onNameChange={setNodeName} onLeafChange={updateLeaf} />
        </div>
      </div>
    </Modal>
  );
}

function MindmapFlowNode({ data }: NodeProps) {
  // 自定义节点负责展示名称、风险标签和展开状态，编辑输入在节点内部完成。
  const nodeData = data as MindmapNodeData & {
    editing?: boolean;
    selected?: boolean;
    onStartEdit?: () => void;
    onToggleCollapse?: () => void;
    onCommit?: (name: string, nextAction?: "child") => void;
    onCancel?: () => void;
  };
  const [draft, setDraft] = useState(nodeData.name);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    setDraft(nodeData.name);
    committedRef.current = false;
  }, [nodeData.name, nodeData.editing]);
  useEffect(() => {
    if (!nodeData.editing) return;
    window.setTimeout(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      if (draft === "新节点") input.select();
      else input.setSelectionRange(input.value.length, input.value.length);
    }, 0);
  }, [draft, nodeData.editing]);

  const commit = (nextAction?: "child") => {
    if (committedRef.current) return;
    committedRef.current = true;
    const value = draft.trim();
    if (value) nodeData.onCommit?.(value, nextAction);
    else nodeData.onCancel?.();
  };

  const cancel = () => {
    committedRef.current = true;
    nodeData.onCancel?.();
  };

  if (nodeData.editing) {
    return (
      <textarea
        ref={inputRef}
        className="mindmap-node-input"
        style={{ width: nodeData.width }}
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            commit();
          }
          if (event.key === "Tab") {
            event.preventDefault();
            commit("child");
          }
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
      />
    );
  }

  return (
    <Tooltip title={nodeData.name} mouseEnterDelay={0.4}>
      <div
        className={`mindmap-node level-${nodeData.level} ${nodeData.isLeaf ? "leaf-node" : ""} ${nodeData.selected ? "selected" : ""}`}
        style={{ width: nodeData.width, minHeight: nodeData.estimatedHeight }}
        onDoubleClick={nodeData.onStartEdit}
      >
        <Handle id="target-left" type="target" position={Position.Left} className="mindmap-handle mindmap-handle-left" />
        <Handle id="source-right" type="source" position={Position.Right} className="mindmap-handle mindmap-handle-right" />
        {nodeData.hasWarning && <span className="node-warning">!</span>}
        {nodeData.isLeaf && nodeData.tags.length > 0 && (
          <div className="node-tags">
            {nodeData.tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        )}
        {nodeData.childCount > 0 && (
          <button
            className="collapse-toggle"
            onClick={(event) => {
              event.stopPropagation();
              nodeData.onToggleCollapse?.();
            }}
            title={nodeData.collapsed ? "展开" : "折叠"}
          >
            {nodeData.collapsed ? "+" : "-"}
          </button>
        )}
        <div className="node-title">{nodeData.isLeaf ? nodeData.scenario : nodeData.name}</div>
        {nodeData.isLeaf && nodeData.expected && <div className="node-expected">{nodeData.expected}</div>}
        {nodeData.isLeaf && !nodeData.expected && <div className="node-expected missing">缺少预期结果</div>}
        {!nodeData.isLeaf && nodeData.childCount > 0 && <div className="node-count">{nodeData.collapsed ? `已折叠 ${nodeData.childCount}` : `${nodeData.childCount} 项`}</div>}
      </div>
    </Tooltip>
  );
}

function NodeDetailPanel({
  tree,
  node,
  selectedId,
  onNameChange,
  onLeafChange
}: {
  tree: TreeNode;
  node: TreeNode | null;
  selectedId: string;
  onNameChange: (id: string, name: string) => void;
  onLeafChange: (scenario: string, expected: string) => void;
}) {
  if (!node) return <aside className="node-detail-panel">请选择节点</aside>;
  const names = getPathNamesById(tree, selectedId);
  const isLeaf = !node.children?.length;
  const { scenario, expected } = splitScenarioExpected(node.name);
  const isGlobalRoot = names[0] === "冰箱软件测试点";
  const moduleName = isGlobalRoot ? names[1] : names[0];
  const subModuleName = isGlobalRoot ? names[2] : names[1];
  const categoryName = isGlobalRoot ? names[3] : names[2];

  return (
    <aside className="node-detail-panel">
      <h3>节点详情</h3>
      {isLeaf ? (
        <Space direction="vertical" size="middle" className="drawer-stack">
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="功能模块">{moduleName || "-"}</Descriptions.Item>
            <Descriptions.Item label="子功能">{subModuleName || "-"}</Descriptions.Item>
            <Descriptions.Item label="测试类别">{categoryName || "-"}</Descriptions.Item>
          </Descriptions>
          <div>
            <div className="field-label">测试场景</div>
            <Input.TextArea value={scenario} autoSize={{ minRows: 4, maxRows: 9 }} onChange={(event) => onLeafChange(event.target.value, expected)} />
          </div>
          <div>
            <div className="field-label">预期结果</div>
            <Input.TextArea value={expected} autoSize={{ minRows: 4, maxRows: 9 }} onChange={(event) => onLeafChange(scenario, event.target.value)} />
          </div>
        </Space>
      ) : (
        <Space direction="vertical" size="middle" className="drawer-stack">
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="节点层级">{Math.max(0, names.length - 1)}</Descriptions.Item>
            <Descriptions.Item label="子节点数量">{node.children?.length || 0}</Descriptions.Item>
            <Descriptions.Item label="节点路径">{names.join(" > ")}</Descriptions.Item>
          </Descriptions>
          <div>
            <div className="field-label">节点名称</div>
            <Input.TextArea value={node.name} autoSize={{ minRows: 5, maxRows: 10 }} onChange={(event) => onNameChange(selectedId, event.target.value)} />
          </div>
        </Space>
      )}
    </aside>
  );
}
