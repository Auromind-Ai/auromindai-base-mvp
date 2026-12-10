'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Bot, ChevronDown, Check, AlertCircle, Loader2, ExternalLink } from 'lucide-react';

export default function InboxAIAgentControl({
    channelId = 'whatsapp',
    channelLabel = 'WhatsApp',
    config = null,
    agents = [],
    loading = false,
    saving = false,
    onToggle,
    onSelectAgent,
}) {
    const [open, setOpen] = useState(false);
    const containerRef = useRef(null);

    useEffect(() => {
        if (!open) return;
        const handleClickOutside = (event) => {
            if (containerRef.current && !containerRef.current.contains(event.target)) {
                setOpen(false);
            }
        };
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open]);

    const isEnabled = Boolean(config?.enabled);
    const selectedAgentId = config?.agent_id || config?.effective_agent_id || null;
    const selectedAgent = agents.find((a) => String(a.id) === String(selectedAgentId)) || null;
    const eligibleAgents = agents.filter((a) => a.eligible);
    const selectionInvalid = isEnabled && config?.selection_valid === false;

    const handleToggleClick = () => {
        if (saving || loading) return;
        if (isEnabled) {
            onToggle?.(false, selectedAgentId);
            return;
        }
        // Turning ON: check if selected agent is valid for this channel
        if (selectedAgent && selectedAgent.eligible) {
            onToggle?.(true, selectedAgent.id);
            return;
        }
        if (eligibleAgents.length === 1) {
            onToggle?.(true, eligibleAgents[0].id);
            return;
        }
        // Multiple or zero eligible agents: open selector popover so user picks or sees reason
        setOpen(true);
    };

    const handlePickAgent = (agent) => {
        if (!agent?.eligible || saving) return;
        onSelectAgent?.(agent.id);
        setOpen(false);
    };

    return (
        <div className="relative mb-3" ref={containerRef}>
            <div
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-colors ${
                    selectionInvalid
                        ? 'bg-amber-500/10 border-amber-500/30'
                        : isEnabled
                        ? 'bg-emerald-500/[0.07] border-emerald-500/25'
                        : 'bg-[#141522] border-white/[0.08]'
                }`}
            >
                {/* Left: Agent Picker Trigger */}
                <button
                    type="button"
                    onClick={() => setOpen((prev) => !prev)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
                    title={`Select AI Agent for ${channelLabel} auto-replies`}
                >
                    <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                            selectionInvalid
                                ? 'bg-amber-500/20 text-amber-300'
                                : isEnabled
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-white/[0.06] text-zinc-400 group-hover:text-white'
                        }`}
                    >
                        <Bot size={15} strokeWidth={2.2} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                                AI Agent
                            </span>
                            {isEnabled && !selectionInvalid && (
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                            )}
                            {selectionInvalid && (
                                <AlertCircle size={12} className="text-amber-400 shrink-0" />
                            )}
                        </div>
                        <div className="flex items-center gap-1 min-w-0">
                            <span className="text-[12.5px] font-medium text-white truncate">
                                {loading
                                    ? 'Loading...'
                                    : selectionInvalid
                                    ? `${selectedAgent?.name || 'Agent'} (Unavailable)`
                                    : selectedAgent
                                    ? selectedAgent.name
                                    : eligibleAgents.length > 0
                                    ? 'Select AI Agent'
                                    : `No ${channelLabel} Agent`}
                            </span>
                            <ChevronDown
                                size={13}
                                className={`text-zinc-400 shrink-0 transition-transform duration-150 ${
                                    open ? 'rotate-180 text-white' : ''
                                }`}
                            />
                        </div>
                    </div>
                </button>

                {/* Right: ON/OFF Switch */}
                <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    disabled={saving || loading}
                    onClick={handleToggleClick}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        saving || loading ? 'opacity-60 cursor-wait' : ''
                    } ${
                        isEnabled
                            ? selectionInvalid
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            : 'bg-zinc-700 hover:bg-zinc-600'
                    }`}
                    title={isEnabled ? `Turn off AI Agent for ${channelLabel}` : `Turn on AI Agent for ${channelLabel}`}
                >
                    {saving ? (
                        <Loader2 size={11} className="animate-spin text-white mx-auto" />
                    ) : (
                        <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                                isEnabled ? 'translate-x-4.5' : 'translate-x-1'
                            }`}
                        />
                    )}
                </button>
            </div>

            {/* Dropdown Popover */}
            <AnimatePresence>
                {open && (
                    <motion.div
                        initial={{ opacity: 0, scale: 0.96, y: -4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: -4 }}
                        transition={{ duration: 0.14 }}
                        className="absolute left-0 right-0 top-full mt-2 p-2.5 rounded-2xl bg-[#141525]/98 backdrop-blur-2xl border border-white/[0.14] shadow-[0_20px_50px_rgba(0,0,0,0.85)] z-50"
                    >
                        <div className="flex items-center justify-between px-1.5 pb-2 mb-1.5 border-b border-white/[0.06]">
                            <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
                                {channelLabel} Auto-Reply Agent
                            </span>
                            <Link
                                href="/ai-agents/create"
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-400 hover:text-purple-300"
                            >
                                <span>Manage</span>
                                <ExternalLink size={11} />
                            </Link>
                        </div>

                        {agents.length === 0 ? (
                            <div className="p-3 text-center space-y-2">
                                <p className="text-[12px] text-zinc-400">
                                    No published AI Agents found in this workspace.
                                </p>
                                <Link
                                    href="/ai-agents/create"
                                    className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[12px] font-semibold transition-colors"
                                >
                                    Create AI Agent
                                </Link>
                            </div>
                        ) : (
                            <div className="max-h-56 overflow-y-auto space-y-1 custom-scrollbar">
                                {agents.map((agent) => {
                                    const isSelected = String(agent.id) === String(selectedAgentId);
                                    const canSelect = Boolean(agent.eligible);
                                    return (
                                        <button
                                            key={agent.id}
                                            type="button"
                                            disabled={!canSelect || saving}
                                            onClick={() => handlePickAgent(agent)}
                                            className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors ${
                                                !canSelect
                                                    ? 'opacity-50 cursor-not-allowed bg-white/[0.01]'
                                                    : isSelected
                                                    ? 'bg-purple-500/20 border border-purple-500/35 cursor-pointer'
                                                    : 'hover:bg-white/[0.06] border border-transparent cursor-pointer'
                                            }`}
                                        >
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-[12.5px] font-semibold text-white truncate">
                                                        {agent.name}
                                                    </span>
                                                    {canSelect && (
                                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-medium shrink-0">
                                                            Ready
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                                                    {canSelect
                                                        ? `Handles off-flow & no-trigger ${channelLabel} replies`
                                                        : agent.ineligible_reason || `Not enabled for ${channelLabel}`}
                                                </p>
                                            </div>
                                            {isSelected && isEnabled && canSelect && (
                                                <Check size={15} className="text-purple-300 shrink-0" />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
