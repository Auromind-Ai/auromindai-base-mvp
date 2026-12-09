"use client";

import { useState } from "react";
import Link from "next/link";
import {
  LayoutDashboard,
  Bot,
  Sparkles,
  Inbox,
  Users,
  TrendingUp,
  Zap,
  FileText,
  Send,
  Share2,
  Brain,
  Coins,
  CreditCard,
  Settings,
  Shield,
  ChevronDown,
  Plus,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";

const sectionsDefinition = [
  {
    title: "Workspace",
    items: [
      ["Dashboard", LayoutDashboard, "dashboard", "dashboard.overview"],
      ["AI Workspace", Sparkles, "ai", "ai.chat"],
    ],
  },
  {
    title: "Customers",
    items: [
      ["Inbox", Inbox, "inbox", "inbox.conversations"],
      ["Leads", Users, "leads", "leads.view"],
      ["CRM", TrendingUp, "crm", "crm.view"],
    ],
  },
  {
    title: "AI Agents",
    items: [
      ["My Agents", Bot, "ai-agents", "ai.chat"],
      ["Create Agent", Plus, "ai-agents/create", "ai.chat"],
    ],
  },
  {
    title: "Automation",
    items: [
      ["Automations", Zap, "automation", "automation.manage"],
      ["Templates", FileText, "templates", "templates.manage"],
    ],
  },
  {
    title: "Growth",
    items: [
      ["Marketing", Send, "marketing", "marketing.campaigns"],
      ["Channels", Share2, "channels", "channels.manage"],
    ],
  },
  {
    title: "AI & Usage",
    items: [
      ["Brain", Brain, "brain", "brain.manage"],
      ["Credits & Wallet", Coins, "credits", "credits.view"],
      ["Billing", CreditCard, "billing", "billing.manage"],
    ],
  },
];

export function getFirstAccessibleWorkspacePath(hasPermission, isAdmin = false) {
  for (const section of sectionsDefinition) {
    for (const [, , route, permission] of section.items) {
      if (hasPermission(permission)) {
        return route === "marketing"
          ? "/marketing/bulkmessages"
          : `/${route}`;
      }
    }
  }
  if (hasPermission("settings.general") || hasPermission("settings.notifications")) {
    return "/settings";
  }
  if (hasPermission("team.members")) return "/team";
  return null;
}

export default function WorkspaceNavigation({
  pathname,
  collapsed = false,
  isAdmin,
  onSettings,
  onNavigate,
  onExpand,
}) {
  const { hasPermission, permissionsLoading } = useAuth();

  const cleanPath = pathname?.replace(/^\/user\/admin/, '') || '/';
  const marketingActive =
    cleanPath === "/marketing" ||
    cleanPath?.startsWith("/marketing/") ||
    pathname === "/user/admin/marketing" ||
    pathname?.startsWith("/user/admin/marketing/");

  // Filter sections based on permissions
  const visibleSections = sectionsDefinition
    .map((section) => {
      const allowedItems = section.items.filter(([, , route, permKey]) => {
        if (!hasPermission || permissionsLoading) return false;
        if (route === "inbox") {
          return hasPermission("inbox.conversations") || hasPermission("inbox");
        }
        return hasPermission(permKey) || hasPermission(route);
      });
      return {
        ...section,
        items: allowedItems,
      };
    })
    .filter((section) => section.items.length > 0);

  const canAccessSettings = true;

  return (
    <nav
      aria-label="Workspace navigation"
      className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3 sidebar-scrollbar"
    >
      <div className={collapsed ? "space-y-2" : "space-y-2.5 lg:space-y-4"}>
        {visibleSections.map((section, sectionIdx) => (
          <section key={section.title} aria-label={section.title}>
            {!collapsed ? (
              <h2 className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#737887] select-none">
                {section.title}
              </h2>
            ) : (
              sectionIdx > 0 && <div className="mx-2 mb-2 h-px bg-white/[0.06]" />
            )}
            <div className="space-y-0.5">
              {section.items.map(([label, Icon, route]) => {
                const href = `/${route}`;
                const legacyHref = `/user/admin/${route}`;
                let active =
                  cleanPath === href ||
                  cleanPath?.startsWith(`${href}/`) ||
                  pathname === legacyHref ||
                  pathname?.startsWith(`${legacyHref}/`);
                if (
                  route === "ai-agents" &&
                  (cleanPath?.startsWith("/ai-agents/create") ||
                    pathname?.startsWith("/user/admin/ai-agents/create"))
                ) {
                  active = false;
                }
                if (route === "marketing")
                  return (
                    <MarketingMenu
                      key="marketing-menu"
                      {...{ collapsed, onExpand, onNavigate }}
                      active={marketingActive}
                    />
                  );
                const isInbox = route === "inbox";
                return (
                  <Link
                    key={route}
                    href={href}
                    onClick={onNavigate}
                    {...(isInbox ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                    aria-current={active ? "page" : undefined}
                    title={collapsed ? label : undefined}
                    aria-label={collapsed ? label : undefined}
                    className={rowClass(active, collapsed)}
                  >
                    {active && <ActiveIndicator />}
                    <Icon
                      size={17}
                      strokeWidth={1.85}
                      className={`shrink-0 transition-colors ${active ? "text-white" : "text-[#7e7e7e] group-hover:text-white"}`}
                    />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </Link>
                );
              })}
            </div>
          </section>
        ))}

        {(hasPermission('settings.general') || hasPermission('settings.notifications') || isAdmin) && (
          <section aria-label="System">
            {!collapsed ? (
              <h2 className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#737887] select-none">
                System
              </h2>
            ) : (
              visibleSections.length > 0 && <div className="mx-2 mb-2 h-px bg-white/[0.06]" />
            )}
            <div className="space-y-0.5">
              {(hasPermission('settings.general') || hasPermission('settings.notifications')) && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate?.();
                    onSettings();
                  }}
                  title={collapsed ? "Settings" : undefined}
                  aria-label={collapsed ? "Settings" : undefined}
                  className={rowClass(false, collapsed)}
                >
                  <Settings
                    size={17}
                    strokeWidth={1.85}
                    className="shrink-0 text-[#7e7e7e] group-hover:text-white transition-colors"
                  />
                  {!collapsed && <span className="truncate">Settings</span>}
                </button>
              )}
              {isAdmin && (
                <Link
                  href="/admin"
                  onClick={onNavigate}
                  title={collapsed ? "Admin Console" : undefined}
                  aria-label={collapsed ? "Admin Console" : undefined}
                  className={rowClass(false, collapsed)}
                >
                  <Shield
                    size={17}
                    strokeWidth={1.85}
                    className="shrink-0 text-[#7e7e7e] group-hover:text-white transition-colors"
                  />
                  {!collapsed && <span className="truncate">Admin Console</span>}
                </Link>
              )}
            </div>
          </section>
        )}
      </div>
    </nav>
  );
}

function ActiveIndicator() {
  return (
    <span
      aria-hidden="true"
      className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-[#814AC8]"
    />
  );
}

function rowClass(active, collapsed) {
  return `relative flex w-full items-center gap-2.5 h-9 rounded-lg text-left text-[13px] group select-none transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
    collapsed ? "justify-center px-0" : "px-2.5"
  } ${
    active
      ? "bg-white/[0.08] text-white font-medium border border-white/[0.08] shadow-sm"
      : "text-[#9b9b9b] hover:bg-white/[0.05] hover:text-white border border-transparent"
  }`;
}

function MarketingMenu({ collapsed, active, onExpand, onNavigate }) {
  const [open, setOpen] = useState(active);
  const [prevActive, setPrevActive] = useState(active);

  if (active !== prevActive) {
    setPrevActive(active);
    if (active) {
      setOpen(true);
    }
  }

  const isExpanded = !collapsed && open;

  return (
    <div>
      <button
        type="button"
        aria-label="Marketing"
        aria-expanded={isExpanded}
        onClick={() => {
          if (collapsed) {
            onExpand?.();
            setOpen(true);
          } else {
            setOpen((value) => !value);
          }
        }}
        title={collapsed ? "Marketing" : undefined}
        className={`${rowClass(active, collapsed)} ${
          !active && isExpanded ? "bg-white/[0.03] text-zinc-200" : ""
        }`}
      >
        {active && <ActiveIndicator />}
        <Send
          size={17}
          strokeWidth={1.85}
          className={`shrink-0 transition-colors ${active || isExpanded ? "text-white" : "text-[#7e7e7e] group-hover:text-white"}`}
        />
        {!collapsed && (
          <>
            <span className="flex-1 truncate">Marketing</span>
            <ChevronDown
              size={15}
              className={`shrink-0 text-[#7e7e7e] transition-transform duration-200 ${
                open ? "rotate-180 text-zinc-300" : ""
              }`}
            />
          </>
        )}
      </button>
      {isExpanded && (
        <div className="ml-4 mt-1 border-l border-white/10 pl-2.5 space-y-0.5">
          <Link
            href="/marketing/bulkmessages"
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={rowClass(active, false)}
          >
            {active && <ActiveIndicator />}
            <span className="truncate">Bulk Messages</span>
          </Link>
        </div>
      )}
    </div>
  );
}

