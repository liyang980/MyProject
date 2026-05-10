/**
 * 封装与后端 FastAPI 的 HTTP 交互：解析文档、生成测试树、导出 Excel/Markdown。
 * `VITE_API_BASE` 为空则请求同源（开发时常由 Vite 代理到后端）。
 */
import type { AIProvider, ExportPreviewResponse, GenerateResponse, ParseResult, TreeNode } from "../types";
import { authHeaders, clearAuthToken } from "./auth";

const API_BASE = import.meta.env.VITE_API_BASE || "";

/** JSON API 统一请求，非 2xx 时抛出带响应正文的 Error。 */
async function request<T>(url: string, options: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${url}`, withAuth(options));
  if (response.status === 401) clearAuthToken();
  if (!response.ok) {
    const text = await response.text();
    throw new Error(readErrorDetail(text) || response.statusText);
  }
  return response.json() as Promise<T>;
}

function withAuth(options: RequestInit): RequestInit {
  // 保留调用方传入的 headers，再补充鉴权头，避免 FormData 请求被强行设置 Content-Type。
  return {
    ...options,
    headers: {
      ...authHeaders(),
      ...(options.headers || {})
    }
  };
}

function readErrorDetail(text: string) {
  // FastAPI 错误常见格式为 {"detail": "..."}，这里提取为用户可读提示。
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) return parsed.detail;
  } catch {
    return text;
  }
  return text;
}

export function parseText(text: string) {
  return request<ParseResult>("/api/parse/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text })
  });
}

export function parseFile(file: File) {
  // 文件上传使用 FormData，由浏览器自动生成 multipart boundary。
  const form = new FormData();
  form.append("file", file);
  return request<ParseResult>("/api/parse/file", { method: "POST", body: form });
}

export function generateTree(text: string, customPrompt: string, taskId?: string, provider?: AIProvider) {
  return request<GenerateResponse>("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, document_text: text, custom_prompt: customPrompt, task_id: taskId, provider })
  });
}

export function exportExcel(treeData: TreeNode) {
  return request<{ file_name: string; download_url: string; rows: number }>("/api/export/excel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tree_data: treeData, file_name: "冰箱功能测试用例.xlsx" })
  });
}

export function previewExcel(treeData: TreeNode) {
  return request<ExportPreviewResponse>("/api/export/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tree_data: treeData })
  });
}

export async function downloadExcel(treeData: TreeNode) {
  // 后端流式返回 xlsx，文件名优先读取 Content-Disposition。
  const response = await fetch(`${API_BASE}/api/export`, withAuth({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tree_data: treeData })
  }));
  if (response.status === 401) clearAuthToken();
  if (!response.ok) throw new Error(readErrorDetail(await response.text()));
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename\*=UTF-8''([^;]+)/);
  const fileName = match ? decodeURIComponent(match[1]) : "冰箱功能测试用例.xlsx";
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function exportMarkdown(treeData: TreeNode) {
  const response = await fetch(`${API_BASE}/api/export/markdown`, withAuth({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tree_data: treeData, file_name: "fridge-testpoints.md" })
  }));
  if (response.status === 401) clearAuthToken();
  if (!response.ok) throw new Error(readErrorDetail(await response.text()));
  return response.text();
}
