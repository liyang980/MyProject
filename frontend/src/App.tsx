import { Alert, Button, Input, Spin, message } from "antd";
import { LockKeyhole, Snowflake } from "lucide-react";
import { useEffect, useState } from "react";
import { clearAuthToken, fetchAuthStatus, getAuthToken, loginWithPassword, setAuthToken, type AuthStatus } from "./api/auth";
import Home from "./pages/Home";

/** 根组件，当前单页即主工作台。 */
export default function App() {
  // 根组件只负责鉴权门禁，登录通过后才渲染真实工作台。
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loggedIn, setLoggedIn] = useState(Boolean(getAuthToken()));

  useEffect(() => {
    // 开发环境默认不启用鉴权；生产环境由后端配置决定是否显示登录页。
    fetchAuthStatus()
      .then((result) => {
        setStatus(result);
        if (!result.enabled) setLoggedIn(true);
      })
      .catch(() => {
        setStatus({ enabled: true, configured: false });
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleLogin() {
    if (!password.trim()) {
      message.warning("请输入访问口令");
      return;
    }
    setSubmitting(true);
    try {
      // 后端只返回 token，不会把访问口令或密钥暴露给前端。
      const result = await loginWithPassword(password);
      setAuthToken(result.token);
      setLoggedIn(true);
      setPassword("");
      message.success("登录成功");
    } catch (error) {
      clearAuthToken();
      setLoggedIn(false);
      message.error(error instanceof Error ? error.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="auth-screen auth-loading">
        <Spin />
      </div>
    );
  }

  if (!loggedIn && status?.enabled) {
    return (
      <div className="auth-screen">
        <section className="auth-panel">
          <span className="auth-mark" aria-hidden="true">
            <Snowflake size={22} />
          </span>
          <h1>冰箱软件测试用例生成平台</h1>
          <p>请输入团队访问口令后继续使用。</p>
          {!status.configured && <Alert type="error" showIcon message="访问口令未配置，请联系部署维护者。" />}
          <Input.Password
            size="large"
            prefix={<LockKeyhole size={17} />}
            placeholder="访问口令"
            value={password}
            disabled={!status.configured}
            onChange={(event) => setPassword(event.target.value)}
            onPressEnter={handleLogin}
          />
          <Button type="primary" size="large" block loading={submitting} disabled={!status.configured} onClick={handleLogin}>
            进入工作台
          </Button>
        </section>
      </div>
    );
  }

  return <Home />;
}
