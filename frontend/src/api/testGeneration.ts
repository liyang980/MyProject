import type { TestCaseGeneratePayload, TestCaseGenerateResponse, TestPointGeneratePayload, TestPointGenerateResponse } from "../types";
import { authHeaders, clearAuthToken } from "./auth";

const API_BASE = import.meta.env.VITE_API_BASE || "";

// 统一封装生成类接口：这里不做 mock fallback，避免 DeepSeek 失败时误显示旧数据。
async function postJson<T>(url: string, payload: unknown): Promise<T> {
  // 生成类接口统一不做 mock fallback，避免 DeepSeek 失败时误显示旧数据。
  const response = await fetch(`${API_BASE}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload)
  });
  if (response.status === 401) clearAuthToken();
  if (!response.ok) {
    const text = await response.text();
    let detail = "";
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        detail = parsed.detail;
      }
    } catch {
      detail = "";
    }
    throw new Error(detail || text || response.statusText);
  }
  return response.json() as Promise<T>;
}

// 第一阶段：需求文档 + 补充要求 -> 测试点树和测试点列表。
export function generateTestPoints(payload: TestPointGeneratePayload) {
  // 第一阶段：需求文档和补充要求 -> 测试点树与可勾选测试点列表。
  return postJson<TestPointGenerateResponse>("/api/test-points/generate", payload);
}

// 第二阶段：用户确认后的测试点 + 原始需求 -> 标准测试用例。
export function generateTestCases(payload: TestCaseGeneratePayload) {
  // 第二阶段：用户确认后的测试点 -> 标准测试用例行。
  return postJson<TestCaseGenerateResponse>("/api/test-cases/generate", payload);
}
