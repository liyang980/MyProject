/**
 * 侧栏编辑选中节点：叶子拆分「场景 / 预期」，非叶子改名称并支持增删子节点。
 */
import { Button, Descriptions, Drawer, Input, Space } from "antd";
import { Plus, Trash2 } from "lucide-react";
import type { TreeNode } from "../types";
import {
  addChild,
  addSibling,
  deleteNode,
  getNodeByPath,
  getPathNames,
  joinScenarioExpected,
  splitScenarioExpected,
  updateNode
} from "../utils/tree";

interface Props {
  tree: TreeNode | null;
  selectedPath: number[] | null;
  onTreeChange: (tree: TreeNode) => void;
  onClose: () => void;
}

export default function NodeEditor({ tree, selectedPath, onTreeChange, onClose }: Props) {
  // 轻量抽屉编辑器用于普通导图点击；全屏编辑器负责更复杂的拖拽和批量操作。
  if (!tree || selectedPath === null) return null;
  const node = getNodeByPath(tree, selectedPath);
  const isRoot = selectedPath.length === 0;
  const isLeaf = !node.children?.length;
  const names = getPathNames(tree, selectedPath);
  const { scenario, expected } = splitScenarioExpected(node.name);

  const updateLeaf = (nextScenario: string, nextExpected: string) => {
    // 叶子节点在存储时仍合并为「场景：预期」，以兼容后端导出校验。
    onTreeChange(updateNode(tree, selectedPath, (target) => (target.name = joinScenarioExpected(nextScenario, nextExpected))));
  };

  return (
    <Drawer title="测试点详情" open onClose={onClose} width={520}>
      <Space direction="vertical" className="drawer-stack" size="middle">
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="功能模块">{names[1] || "-"}</Descriptions.Item>
          <Descriptions.Item label="子功能">{names[2] || "-"}</Descriptions.Item>
          <Descriptions.Item label="测试类别">{names[3] || "-"}</Descriptions.Item>
        </Descriptions>

        {isLeaf ? (
          <>
            <div>
              <div className="field-label">测试场景</div>
              <Input.TextArea
                value={scenario}
                autoSize={{ minRows: 3, maxRows: 8 }}
                onChange={(event) => updateLeaf(event.target.value, expected)}
              />
            </div>
            <div>
              <div className="field-label">预期结果</div>
              <Input.TextArea
                value={expected}
                autoSize={{ minRows: 3, maxRows: 8 }}
                onChange={(event) => updateLeaf(scenario, event.target.value)}
              />
            </div>
          </>
        ) : (
          <div>
            <div className="field-label">节点名称</div>
            <Input.TextArea
              value={node.name}
              autoSize={{ minRows: 3, maxRows: 6 }}
              onChange={(event) => onTreeChange(updateNode(tree, selectedPath, (target) => (target.name = event.target.value)))}
            />
          </div>
        )}

        <Space wrap>
          <Button icon={<Plus size={16} />} onClick={() => onTreeChange(addChild(tree, selectedPath))}>
            新增子级
          </Button>
          {!isRoot && (
            <Button icon={<Plus size={16} />} onClick={() => onTreeChange(addSibling(tree, selectedPath))}>
              新增同级
            </Button>
          )}
          {!isRoot && (
            <Button danger icon={<Trash2 size={16} />} onClick={() => onTreeChange(deleteNode(tree, selectedPath))}>
              删除
            </Button>
          )}
        </Space>
      </Space>
    </Drawer>
  );
}
