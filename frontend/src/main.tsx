/**
 * 前端入口：挂载根组件、Ant Design 中文语言包与全局主题。
 */
import React from "react";
import ReactDOM from "react-dom/client";
import { ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import App from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfigProvider locale={zhCN} theme={{ token: { borderRadius: 6, colorPrimary: "#3B82F6" } }}>
      <App />
    </ConfigProvider>
  </React.StrictMode>
);
