const API_BASE = import.meta.env.VITE_API_BASE || "";
const AUTH_TOKEN_KEY = "fridge-test-tool-auth-token";

export interface AuthStatus {
  enabled: boolean;
  configured: boolean;
}

export interface LoginResponse {
  token: string;
  expires_in: number;
}

export function getAuthToken() {
  // sessionStorage 让登录态跟随浏览器会话结束而失效，适合共享内网工具。
  return sessionStorage.getItem(AUTH_TOKEN_KEY) || "";
}

export function setAuthToken(token: string) {
  if (token) sessionStorage.setItem(AUTH_TOKEN_KEY, token);
  else sessionStorage.removeItem(AUTH_TOKEN_KEY);
}

export function clearAuthToken() {
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
}

export function authHeaders(): Record<string, string> {
  // 所有受保护 API 统一通过 Bearer token 鉴权。
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  // 登录页先探测服务端是否启用了口令，未启用时直接进入工作台。
  const response = await fetch(`${API_BASE}/api/auth/status`);
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<AuthStatus>;
}

export async function loginWithPassword(password: string): Promise<LoginResponse> {
  // 口令只提交给后端换取短期 token，前端不保存明文口令。
  const response = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password })
  });
  if (!response.ok) {
    const text = await response.text();
    let detail = "";
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string") detail = parsed.detail;
    } catch {
      detail = "";
    }
    throw new Error(detail || text || response.statusText);
  }
  return response.json() as Promise<LoginResponse>;
}
