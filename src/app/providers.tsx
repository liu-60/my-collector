"use client";

import { App, ConfigProvider, theme } from "antd";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ConfigProvider
      theme={{
        algorithm: theme.defaultAlgorithm,
        token: {
          colorPrimary: "#1677ff",
          borderRadius: 8,
          colorBgLayout: "#f5f7fb",
          fontFamily: "Arial, 'Microsoft YaHei', sans-serif",
        },
      }}
    >
      <App>{children}</App>
    </ConfigProvider>
  );
}
