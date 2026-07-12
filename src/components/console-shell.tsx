"use client";

import {
  AppstoreOutlined,
  CheckCircleOutlined,
  FileTextOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  ProfileOutlined,
  SettingOutlined,
  ToolOutlined,
} from "@ant-design/icons";
import { Button, Drawer, Grid, Layout, Menu } from "antd";
import type { MenuProps } from "antd";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

const { Content, Sider } = Layout;
const { useBreakpoint } = Grid;

const navItems: MenuProps["items"] = [
  { key: "/dashboard", icon: <AppstoreOutlined />, label: "采集看板" },
  { key: "/prompts", icon: <ProfileOutlined />, label: "提示词模块" },
  { key: "/skills", icon: <ToolOutlined />, label: "Skills 模块" },
  { key: "/logs", icon: <FileTextOutlined />, label: "日志模块" },
  { key: "/settings", icon: <SettingOutlined />, label: "系统设置" },
];

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("collector:sider-collapsed");
    if (saved) setCollapsed(saved === "1");
  }, []);

  function toggleCollapsed() {
    setCollapsed((value) => {
      const next = !value;
      window.localStorage.setItem("collector:sider-collapsed", next ? "1" : "0");
      return next;
    });
  }

  const selectedKey = useMemo(() => {
    if (pathname.startsWith("/prompts")) return "/prompts";
    if (pathname.startsWith("/skills")) return "/skills";
    if (pathname.startsWith("/logs")) return "/logs";
    if (pathname.startsWith("/settings")) return "/settings";
    return "/dashboard";
  }, [pathname]);

  const menu = (
    <Menu
      mode="inline"
      selectedKeys={[selectedKey]}
      items={navItems}
      onClick={({ key }) => {
        router.push(String(key));
        setDrawerOpen(false);
      }}
    />
  );

  return (
    <Layout className={`consoleShell ${collapsed ? "consoleShellCollapsed" : ""}`}>
      {!isMobile ? (
        <Sider
          width={244}
          collapsedWidth={72}
          collapsed={collapsed}
          trigger={null}
          theme="light"
          className="consoleSider"
        >
          <div className="brand">
            <span className="brandText">Telegram 内容接收平台</span>
            <CheckCircleOutlined />
          </div>
          {menu}
          <Button
            className="collapseButton"
            type="text"
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={toggleCollapsed}
          />
          {!collapsed ? <div className="sideFoot">v2.6.0<br />来自 @liuling2760_bot</div> : null}
        </Sider>
      ) : null}

      <Layout className="consoleMainLayout">
        <Content className="mainContent">
          {isMobile ? (
            <Button className="mobileMenuButton" icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)} />
          ) : null}
          {children}
        </Content>
      </Layout>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} placement="left" size="default">
        <div className="brand drawerBrand">
          <span className="brandText">Telegram 内容接收平台</span>
          <CheckCircleOutlined />
        </div>
        {menu}
      </Drawer>
    </Layout>
  );
}
