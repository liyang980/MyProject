/**
 * 文档上传与解析触发区（若主页面未直接使用则可独立复用）。
 */
import { Button, Collapse, Input, Space, Upload, message } from "antd";
import type { UploadProps } from "antd";
import { FileText, FlaskConical, UploadCloud } from "lucide-react";
import type { AIProvider } from "../types";

interface Props {
  text: string;
  customPrompt: string;
  parsedText: string;
  loading: boolean;
  aiProvider: AIProvider;
  onTextChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onParseFile: (file: File) => void;
  onParseText: () => void;
  onGenerate: () => void;
  onLoadExample: () => void;
}

export default function UploadPanel(props: Props) {
  const uploadProps: UploadProps = {
    accept: ".docx,.pdf,.txt,.md",
    showUploadList: false,
    beforeUpload: (file) => {
      props.onParseFile(file);
      return false;
    }
  };

  return (
    <section className="panel input-panel">
      <div className="panel-title">
        <FileText size={18} />
        <span>文档输入</span>
      </div>

      <div className="input-section">
        <div className="input-section-title">文件上传</div>
        <Upload.Dragger {...uploadProps} className="upload-box">
          <p className="ant-upload-drag-icon">
            <UploadCloud size={26} />
          </p>
          <p className="ant-upload-text">拖拽或点击上传 DOCX/PDF/TXT</p>
        </Upload.Dragger>
      </div>

      <div className="input-section">
        <div className="input-section-title">需求正文</div>
        <Input.TextArea
          value={props.text}
          onChange={(event) => props.onTextChange(event.target.value)}
          placeholder="也可以直接粘贴冰箱需求文档，例如开门报警、速冷速冻、传感器故障等逻辑..."
          autoSize={{ minRows: 9, maxRows: 16 }}
        />
      </div>

      <div className="input-section">
        <div className="input-section-title">补充要求</div>
        <Input.TextArea
          value={props.customPrompt}
          onChange={(event) => props.onPromptChange(event.target.value)}
          placeholder="例如：重点生成 APP 推送、HMI 图标、边界值、异常场景"
          autoSize={{ minRows: 3, maxRows: 5 }}
        />
      </div>

      {props.parsedText && (
        <Collapse
          size="small"
          items={[
            {
              key: "preview",
              label: "解析后的需求文本",
              children: <Input.TextArea value={props.parsedText} readOnly autoSize={{ minRows: 6, maxRows: 12 }} />
            }
          ]}
        />
      )}

      <Space wrap className="input-actions">
        <Button onClick={props.onLoadExample}>导入示例</Button>
        <Button onClick={props.onParseText} disabled={!props.text.trim()} icon={<FileText size={16} />}>
          解析文本
        </Button>
        <Button
          type="primary"
          loading={props.loading}
          onClick={() => {
            if (!props.text.trim()) {
              message.warning("请先上传或粘贴需求内容");
              return;
            }
            props.onGenerate();
          }}
          icon={<FlaskConical size={16} />}
        >
          {props.loading && props.aiProvider === "deepseek" ? "DeepSeek 生成中..." : "生成测试点树"}
        </Button>
      </Space>
    </section>
  );
}
