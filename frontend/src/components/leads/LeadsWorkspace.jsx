'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { poppins } from '@/lib/fonts';
import {
    Search, Plus, Filter, Phone, Instagram, Globe, Mail,
    MessageSquare, Clock, User, ChevronDown, ArrowUpRight, ArrowRight,
    TrendingUp, Check, CheckCircle2, MoreHorizontal, Star, Inbox, Zap, Users,
    FileText, Tag, Info, X, Copy, Lock, Sparkles
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import CrmControls, { cleanFilters } from '@/components/leads/CrmControls';
import { CrmNavigation, CrmAnalytics, CrmHistory, CrmScoring, CrmReports } from '@/components/leads/CrmSections';
import CrmLeadsTable from '@/components/leads/CrmLeadsTable';
import AddLeadModal from '@/components/leads/AddLeadModal';
import SendTemplateModal from '@/components/chat/SendTemplateModal';
import UpgradePromptModal from '@/components/common/UpgradePromptModal';
import { useWorkspaceEntitlements } from '@/hooks/useWorkspaceEntitlements';
import api from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { getWorkspaceIdFromToken } from '@/lib/auth';
import MessageRenderer from '@/components/chat/MessageRenderer';
import { SYSTEM_TIERS, AGENT_LABELS, STATUS_STYLES } from '@/lib/labelStyles';
import {
    LEAD_CHANNELS,
    getChannelKey,
    resolveLeadChannel,
    isInstagramLead,
    isWhatsAppTemplateChannel,
    getDisplayPhone,
    canSendWhatsAppTemplate,
    getInstagramDisplayHandle,
} from '@/lib/leadChannel.mjs';
import {
    formatLeadCountLabel,
    mergePaginatedLeads,
    computeHasMore,
    getPaginationState,
} from '@/lib/leadPagination.mjs';

// ─ DATA META ─

const CHANNEL_META = {
    Whatsapp: { icon: Phone,      gradient: 'from-[#25D366] to-[#128C7E]', dot: 'bg-emerald-400', label: 'Whatsapp',  textColor: 'text-emerald-400', scoreColor: 'text-emerald-400' },
    Instagram: { icon: Instagram, gradient: 'from-[#F58529] via-[#DD2A7B] to-[#8134AF]', dot: 'bg-pink-400',    label: 'Instagram', textColor: 'text-violet-400',    scoreColor: 'text-violet-400'    },
    Manual:    { icon: User,       gradient: 'from-[#6366F1] to-[#4F46E5]', dot: 'bg-indigo-400', label: 'Manual',     textColor: 'text-indigo-400',  scoreColor: 'text-indigo-400'  },
    Email:     { icon: Mail,       gradient: 'from-[#F97316] to-[#EA580C]', dot: 'bg-orange-400', label: 'Email',      textColor: 'text-orange-400',  scoreColor: 'text-amber-400'   },
    Twilio:    { icon: Zap,        gradient: 'from-[#F22F46] to-[#CE272D]', dot: 'bg-red-500',    label: 'Twilio',     textColor: 'text-red-500',     scoreColor: 'text-red-500'     },
    Web:       { icon: User,       gradient: 'from-[#6366F1] to-[#4F46E5]', dot: 'bg-indigo-400', label: 'Manual',     textColor: 'text-indigo-400',  scoreColor: 'text-indigo-400'  },
};

const TIER_BADGES = {
    hot: { text: '🔥 Hot', bg: 'bg-rose-500/10', textCls: 'text-rose-400', border: 'border-rose-500/20' },
    warm: { text: '🟡 Warm', bg: 'bg-amber-500/10', textCls: 'text-amber-400', border: 'border-amber-500/20' },
    cold: { text: '❄️ Cold', bg: 'bg-zinc-500/10', textCls: 'text-zinc-400', border: 'border-zinc-500/20' }
};

const ANALYTICS_ICONS = {
    'Intent':          Zap,
    'Engagement':      TrendingUp,
    'Response Speed':  Clock,
    'Last active':     Clock,
};

const CHANNEL_THEME = {
    Whatsapp: {
        bubbleGradient: 'from-[#25D366] to-[#128C7E]',
        scoreColor: 'text-emerald-400',
        scoreBg: 'bg-emerald-400/10 border-emerald-400/20 text-emerald-400',
        accentBorder: 'border-emerald-500/20',
        accentGlow: 'shadow-emerald-500/5',
        buttonColor: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25',
        cardBorder: 'border-emerald-500/20 shadow-lg shadow-emerald-500/5',
        timelineIconBg: 'bg-emerald-500/10 border-emerald-500/20',
        timelineIconText: 'text-emerald-400',
        headerBorder: 'border-b border-emerald-500/10 shadow-lg shadow-emerald-500/[0.02]',
    },
    Instagram: {
        bubbleGradient: 'from-[#F58529] via-[#DD2A7B] to-[#8134AF]',
        scoreColor: 'text-violet-400',
        scoreBg: 'bg-pink-400/10 border-pink-400/20 text-violet-400',
        accentBorder: 'border-pink-500/20',
        accentGlow: 'shadow-pink-500/5',
        buttonColor: 'bg-pink-500/15 border-pink-500/30 text-violet-400 hover:bg-pink-500/25',
        cardBorder: 'border-pink-500/20 shadow-lg shadow-pink-500/5',
        timelineIconBg: 'bg-pink-500/10 border-pink-500/20',
        timelineIconText: 'text-violet-400',
        headerBorder: 'border-b border-pink-500/10 shadow-lg shadow-pink-500/[0.02]',
    },
    Twilio: {
        bubbleGradient: 'from-[#F22F46] to-[#CE272D]',
        scoreColor: 'text-red-500',
        scoreBg: 'bg-red-500/10 border-red-500/20 text-red-500',
        accentBorder: 'border-red-500/20',
        accentGlow: 'shadow-red-500/5',
        buttonColor: 'bg-red-500/15 border-red-500/30 text-red-500 hover:bg-red-500/25',
        cardBorder: 'border-red-500/20 shadow-lg shadow-red-500/5',
        timelineIconBg: 'bg-red-500/10 border-red-500/20',
        timelineIconText: 'text-red-500',
        headerBorder: 'border-b border-red-500/10 shadow-lg shadow-red-500/[0.02]',
    },
    Email: {
        bubbleGradient: 'from-[#F97316] to-[#EA580C]',
        scoreColor: 'text-orange-400',
        scoreBg: 'bg-orange-400/10 border-orange-400/20 text-orange-400',
        accentBorder: 'border-orange-500/20',
        accentGlow: 'shadow-orange-500/5',
        buttonColor: 'bg-orange-500/15 border-orange-500/30 text-orange-400 hover:bg-orange-500/25',
        cardBorder: 'border-orange-500/20 shadow-lg shadow-orange-500/5',
        timelineIconBg: 'bg-orange-500/10 border-orange-500/20',
        timelineIconText: 'text-orange-400',
        headerBorder: 'border-b border-orange-500/10 shadow-lg shadow-orange-500/[0.02]',
    },
    Web: {
        bubbleGradient: 'from-[#3B82F6] to-[#1D4ED8]',
        scoreColor: 'text-sky-400',
        scoreBg: 'bg-sky-400/10 border-sky-400/20 text-sky-400',
        accentBorder: 'border-sky-500/20',
        accentGlow: 'shadow-sky-500/5',
        buttonColor: 'bg-sky-500/15 border-sky-500/30 text-sky-400 hover:bg-sky-500/25',
        cardBorder: 'border-sky-500/20 shadow-lg shadow-sky-500/5',
        timelineIconBg: 'bg-sky-500/10 border-sky-500/20',
        timelineIconText: 'text-sky-400',
        headerBorder: 'border-b border-sky-500/10 shadow-lg shadow-sky-500/[0.02]',
    },
    Manual: {
        bubbleGradient: 'from-[#6366F1] to-[#4F46E5]',
        scoreColor: 'text-indigo-400',
        scoreBg: 'bg-indigo-400/10 border-indigo-400/20 text-indigo-400',
        accentBorder: 'border-indigo-500/20',
        accentGlow: 'shadow-indigo-500/5',
        buttonColor: 'bg-indigo-500/15 border-indigo-500/30 text-indigo-400 hover:bg-indigo-500/25',
        cardBorder: 'border-indigo-500/20 shadow-lg shadow-indigo-500/5',
        timelineIconBg: 'bg-indigo-500/10 border-indigo-500/20',
        timelineIconText: 'text-indigo-400',
        headerBorder: 'border-b border-indigo-500/10 shadow-lg shadow-indigo-500/[0.02]',
    }
};

const getTheme = (channel) => CHANNEL_THEME[channel] || CHANNEL_THEME.Manual;

// ─ 6 FILTER OPTIONS CONFIG ─

const FILTER_OPTIONS = [
    { id: 'all', label: 'All Leads', icon: Users },
    { id: 'whatsapp', label: 'WhatsApp', icon: Phone },
    { id: 'instagram', label: 'Instagram', icon: Instagram },
    { id: 'twilio', label: 'Twilio', icon: Zap },
    { id: 'gmail', label: 'Gmail', icon: Mail },
    { id: 'manual', label: 'Manual', icon: User },
    { id: 'favorites', label: 'Favorites', icon: Star },
];

// ─ HELPERS & MAPPERS ─

const getNormalizedTag = (tier) => {
    const t = (tier || '').toLowerCase();
    if (t === 'hot') return 'Premium Lead';
    if (t === 'warm') return 'Interested';
    return 'High Priority';
};

const formatAmount = (val) => {
    const num = parseFloat(val);
    if (isNaN(num)) return '0';
    if (num >= 100000) return `${(num / 100000).toFixed(1)}L`;
    if (num >= 1000) return `${(num / 1000).toFixed(0)}K`;
    return num.toString();
};

const formatBudgetText = (min, max) => {
    if (min === null && max === null) return '₹0';
    if (min !== null && max === null) return `≥ ₹${formatAmount(min)}`;
    if (min === null && max !== null) return `≤ ₹${formatAmount(max)}`;
    return `₹${formatAmount(min)} - ₹${formatAmount(max)}`;
};

const formatLastActive = (dateStr) => {
    if (!dateStr) return 'never';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return 'never';
        const diffMs = new Date() - d;
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) return 'now';
        if (diffMins < 60) return `${diffMins}m ago`;
        const diffHours = Math.floor(diffMins / 60);
        if (diffHours < 24) return `${diffHours}h ago`;
        return d.toLocaleDateString();
    } catch {
        return 'never';
    }
};

const formatMessageTime = (dateStr) => {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
        return '';
    }
};

const getMessageDateLabel = (dateStr) => {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        const today = new Date();
        const yesterday = new Date();
        yesterday.setDate(today.getDate() - 1);
       
        if (d.toDateString() === today.toDateString()) return 'Today';
        if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
        return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
        return '';
    }
};

const formatTimelineTime = (dateStr) => {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        const today = new Date();
        const yesterday = new Date();
        yesterday.setDate(today.getDate() - 1);
       
        const timePart = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (d.toDateString() === today.toDateString()) {
            return `Today ${timePart}`;
        }
        if (d.toDateString() === yesterday.toDateString()) {
            return `Yesterday ${timePart}`;
        }
        return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${timePart}`;
    } catch {
        return '';
    }
};

const isOnline = (lastActivityAt) => {
    if (!lastActivityAt) return false;
    try {
        const diff = new Date() - new Date(lastActivityAt);
        return diff < 600000; // 10 minutes
    } catch {
        return false;
    }
};

const getLeadAvatar = (lead, detail) => {
    if (detail) {
        if (detail.profile_image) return detail.profile_image;
        if (detail.avatar_url) return detail.avatar_url;
        if (detail.contact_photo) return detail.contact_photo;
        if (detail.profile_pic) return detail.profile_pic;
    }
    if (lead) {
        if (lead.profile_image) return lead.profile_image;
        if (lead.avatar_url) return lead.avatar_url;
        if (lead.contact_photo) return lead.contact_photo;
        if (lead.profile_pic) return lead.profile_pic;
    }
    return null;
};

const getLeadInitials = (name) => {
    if (!name) return '';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 0) return '';
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const normalizeLead = (lead) => {
    if (!lead) return null;
    const rawSource = lead.source || lead.channel || 'manual';
    return {
        id: lead.lead_id || lead.id,
        name: lead.name || (!isInstagramLead(lead) ? (lead.phone || lead.phone_number) : '') || 'Unknown Lead',
        phone: lead.phone || lead.phone_number || lead.normalized_phone || '',
        email: lead.email || '',
        source: rawSource,
        flow_name: lead.flow_name || null,
        channel: getChannelKey(lead.channel || rawSource),
        tag: getNormalizedTag(lead.lead_tier || lead.status),
        labels: lead.labels || [],
        score: lead.score !== undefined ? lead.score : 0,
        value: formatBudgetText(lead.budget_min, lead.budget_max),
        prob: lead.breakdown?.intent?.score !== undefined
            ? `${lead.breakdown.intent.score}%`
            : (lead.semantic_intent_score !== undefined ? `${lead.semantic_intent_score}%` : '0%'),
        lastActive: formatLastActive(lead.last_activity_at),
        online: isOnline(lead.last_activity_at),
        lead_tier: lead.lead_tier || 'cold',
        status: lead.status || 'new',
        budget_min: lead.budget_min,
        budget_max: lead.budget_max,
        conversation_id: lead.conversation_id,
        assigned_to: lead.assigned_to,
        created_at: lead.created_at,
        last_activity_at: lead.last_activity_at,
        updated_at: lead.updated_at,
        ai_summary: lead.ai_summary || '',
        profile_image: lead.profile_image || lead.profile_pic || null,
        avatar_url: lead.avatar_url || null,
        contact_photo: lead.contact_photo || null,
        breakdown: lead.breakdown || null,
        avg_reply_minutes: lead.avg_reply_minutes !== undefined ? lead.avg_reply_minutes : null,
        is_converted: lead.is_converted || lead.status === 'converted',
        conversion_amount: lead.conversion_amount,
        converted_at: lead.converted_at,
        converted_product: lead.converted_product,
        conversion_notes: lead.conversion_notes,
        is_favorite: lead.is_favorite || false,
        is_locked: Boolean(lead.is_locked)
    };
};

// TagPill component removed since status is now rendered via shareable STATUS_STYLES in the new consolidated read-only LABEL section.

const WhatsAppIcon = ({ className }) => (
    <svg viewBox="0 0 48 48" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="24" cy="24" r="24" fill="#25D366"/>
        <path d="M34.5 13.4C32.1 11 28.9 9.6 25.5 9.6c-7 0-12.7 5.7-12.7 12.7 0 2.2.6 4.4 1.7 6.3L12.6 35l6.6-1.7c1.8 1 3.8 1.5 5.9 1.5 7 0 12.7-5.7 12.7-12.7-.1-3.4-1.5-6.5-3.3-8.7zm-9 19.5c-1.9 0-3.7-.5-5.3-1.4l-.4-.2-3.9 1 1-3.8-.2-.4c-1-1.6-1.6-3.5-1.6-5.4 0-5.6 4.6-10.2 10.2-10.2 2.7 0 5.3 1.1 7.2 2.9 1.9 1.9 3 4.4 3 7.1.2 5.8-4.4 10.4-10 10.4zm5.6-7.6c-.3-.2-1.8-.9-2.1-1s-.5-.2-.7.2-.8 1-1 1.2-.4.2-.7.1c-.3-.2-1.2-.4-2.3-1.4-.8-.7-1.4-1.6-1.6-1.9s0-.5.2-.6l.5-.6c.1-.2.2-.4.3-.6 0-.2 0-.4-.1-.6s-.7-1.7-1-2.3c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4s-1 1-1 2.5 1 2.9 1.2 3.1c.2.2 2 3 4.9 4.2.7.3 1.2.5 1.6.6.7.2 1.3.2 1.8.1.6-.1 1.8-.7 2-1.4.3-.7.3-1.3.2-1.4-.1-.2-.2-.2-.5-.4z" fill="white"/>
    </svg>
);

const TwilioIcon = ({ className }) => (
    <svg viewBox="0 0 48 48" className={className} xmlns="http://www.w3.org/2000/svg">
        <circle cx="24" cy="24" r="24" fill="#F22F46"/>
        <circle cx="24" cy="24" r="9" fill="none" stroke="white" strokeWidth="3.5"/>
        <circle cx="24" cy="15.5" r="2.8" fill="white"/>
        <circle cx="24" cy="32.5" r="2.8" fill="white"/>
        <circle cx="15.5" cy="24" r="2.8" fill="white"/>
        <circle cx="32.5" cy="24" r="2.8" fill="white"/>
    </svg>
);

function ChannelAvatar({ channel, size = 'md', avatar = null, name = '' }) {
    const sz = size === 'lg' ? 'w-12 h-12' : size === 'sm' ? 'w-8 h-8' : 'w-10 h-10';
    const iconSz = size === 'lg' ? 22 : size === 'sm' ? 14 : 18;
    const [imgError, setImgError] = useState(false);
    const [prevAvatar, setPrevAvatar] = useState(avatar);

    if (avatar !== prevAvatar) {
        setPrevAvatar(avatar);
        setImgError(false);
    }

    // 1. Real profile image
    if (avatar && !imgError) {
        return (
            <div className={`${sz} rounded-2xl overflow-hidden flex-shrink-0 bg-white/5`}>
                <img
                    src={avatar}
                    alt={name || 'Avatar'}
                    onError={() => setImgError(true)}
                    className="w-full h-full object-cover"
                />
            </div>
        );
    }

    // 2. Custom Channel SVG/Gradients (WhatsApp, Twilio, Instagram)
    if (channel === 'Whatsapp') {
        return (
            <div className={`${sz} flex-shrink-0`}>
                <WhatsAppIcon className="w-full h-full" />
            </div>
        );
    }

    if (channel === 'Twilio') {
        return (
            <div className={`${sz} flex-shrink-0`}>
                <TwilioIcon className="w-full h-full" />
            </div>
        );
    }

    if (channel === 'Instagram') {
        return (
            <div className={`${sz} rounded-2xl bg-gradient-to-br from-[#F58529] via-[#DD2A7B] to-[#8134AF] flex items-center justify-center shadow-lg flex-shrink-0`}>
                <Instagram size={iconSz} className="text-white" />
            </div>
        );
    }

    // 3. Fallback for other standard channels
    const hasChannelMeta = channel && CHANNEL_META[channel];
    const meta = hasChannelMeta ? CHANNEL_META[channel] : null;

    if (meta) {
        const Icon = meta.icon;
        return (
            <div className={`${sz} rounded-2xl bg-gradient-to-br ${meta.gradient} flex items-center justify-center shadow-lg flex-shrink-0`}>
                <Icon size={iconSz} className="text-white" />
            </div>
        );
    }

    // 4. Initials fallback
    if (name) {
        const initials = getLeadInitials(name);
        if (initials) {
            const textSz = size === 'lg' ? 'text-sm' : size === 'sm' ? 'text-[10px]' : 'text-xs';
            return (
                <div className={`${sz} rounded-2xl bg-zinc-850 border border-white/[0.04] flex items-center justify-center shadow-lg flex-shrink-0 text-white font-bold tracking-wider ${textSz}`}>
                    {initials}
                </div>
            );
        }
    }

    // 5. Default channel icon (Manual fallback)
    const defaultMeta = CHANNEL_META.Manual;
    const DefaultIcon = defaultMeta.icon;
    return (
        <div className={`${sz} rounded-2xl bg-gradient-to-br ${defaultMeta.gradient} flex items-center justify-center shadow-lg flex-shrink-0`}>
            <DefaultIcon size={iconSz} className="text-white" />
        </div>
    );
}

function LeadSkeleton() {
    return (
        <div className="w-full p-4 rounded-2xl border border-white/[0.04] bg-[#111827] animate-pulse">
            <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/5 flex-shrink-0" />
                <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center justify-between">
                        <div className="h-4 bg-white/5 rounded w-2/3" />
                        <div className="h-4 bg-white/5 rounded w-8" />
                    </div>
                    <div className="flex items-center justify-between">
                        <div className="h-4 bg-white/5 rounded w-1/3" />
                        <div className="h-3 bg-white/5 rounded w-12" />
                    </div>
                </div>
            </div>
        </div>
    );
}

function ChatSkeleton() {
    return (
        <div className="flex-1 flex flex-col min-w-0 bg-[#05080e] animate-pulse">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.06] bg-[#0b111b]">
                <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-white/5" />
                    <div className="space-y-2">
                        <div className="h-4 bg-white/5 rounded w-32" />
                        <div className="h-3 bg-white/5 rounded w-16" />
                    </div>
                </div>
                <div className="w-24 h-8 bg-white/5 rounded" />
            </div>
            <div className="flex-1 px-6 py-6 space-y-4 overflow-y-auto">
                <div className="flex justify-start">
                    <div className="w-2/3 h-10 bg-white/5 rounded-2xl" />
                </div>
                <div className="flex justify-end">
                    <div className="w-1/2 h-16 bg-white/5 rounded-2xl" />
                </div>
                <div className="flex justify-start">
                    <div className="w-1/3 h-10 bg-white/5 rounded-2xl" />
                </div>
            </div>
        </div>
    );
}

// ─ LEADS PANEL ─

function LeadsPanel({ 
    leads, 
    selected, 
    onSelect, 
    show, 
    loading, 
    offset = 0,
    pageSize = 50,
    totalCount, 
    hasMore, 
    onLoadMore, 
    leadsDetails = {},
    selectedFilter,
    onFilterChange,
    selectedIds = [],
    onToggleSelection,
    upgraded = false
}) {
    const [isFilterDropdownOpen, setIsFilterDropdownOpen] = useState(false);
    const dropdownRef = useRef(null);

    // Close filter dropdown on click outside
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
                setIsFilterDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const filterOptions = upgraded ? FILTER_OPTIONS : FILTER_OPTIONS.filter(option => option.id !== 'gmail');
    const activeFilterObj = filterOptions.find(f => f.id === selectedFilter) || FILTER_OPTIONS[0];

    return (
        <div className={`
            w-full ${upgraded ? 'xl:w-[300px] 2xl:w-[340px]' : 'xl:w-[380px]'} flex-shrink-0
            flex flex-col
            bg-[#0b111b] border-r border-white/[0.06]
            overflow-hidden
            ${show ? 'flex' : 'hidden xl:flex'}
        `}>
            {/* Functional Category Filter Header */}
            <div className="relative px-5 py-4 border-b border-white/[0.06] select-none" ref={dropdownRef}>
                <button
                    onClick={() => setIsFilterDropdownOpen(prev => !prev)}
                    className="flex items-center justify-between w-full text-left group cursor-pointer"
                >
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-white group-hover:text-zinc-200 transition-colors">
                            {activeFilterObj.label}
                        </span>
                        <span className="text-xs text-zinc-500 font-medium px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06]">
                            {formatLeadCountLabel({
                                totalCount,
                                loading,
                                loadedCount: leads.length,
                                upgraded,
                            })}
                        </span>
                    </div>
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all duration-200 border ${
                        isFilterDropdownOpen 
                            ? 'bg-[#7C4DFF]/20 border-[#7C4DFF]/40 text-[#9E7BFF] shadow-sm shadow-[#7C4DFF]/20' 
                            : 'bg-white/[0.06] border-white/10 text-zinc-200 group-hover:bg-white/[0.1] group-hover:text-white group-hover:border-white/20'
                    }`}>
                        <ChevronDown 
                            size={15} 
                            strokeWidth={2.2}
                            className={`transition-transform duration-200 ${isFilterDropdownOpen ? 'rotate-180' : ''}`} 
                        />
                    </div>
                </button>

                {/* Dropdown Menu Modal */}
                <AnimatePresence>
                    {isFilterDropdownOpen && (
                        <motion.div
                            initial={{ opacity: 0, y: -6, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -6, scale: 0.98 }}
                            transition={{ duration: 0.15, ease: 'easeOut' }}
                            className="absolute left-4 right-4 top-[54px] z-50 bg-[#11111A] border border-white/[0.1] rounded-2xl shadow-2xl p-1.5 backdrop-blur-xl"
                        >
                            {filterOptions.map((option) => {
                                const isSelected = selectedFilter === option.id;
                                const Icon = option.icon;
                                return (
                                    <button
                                        key={option.id}
                                        onClick={() => {
                                            onFilterChange(option.id);
                                            setIsFilterDropdownOpen(false);
                                        }}
                                        className={`flex items-center justify-between w-full px-3 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                            isSelected
                                                ? 'bg-[#7C4DFF]/15 text-[#9E7BFF] border border-[#7C4DFF]/30 shadow-sm'
                                                : 'text-zinc-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                                        }`}
                                    >
                                        <div className="flex items-center gap-2.5">
                                            <Icon size={14} className={isSelected ? 'text-[#9E7BFF]' : 'text-zinc-500'} />
                                            <span>{option.label}</span>
                                        </div>
                                        {isSelected && (
                                            <Check size={14} className="text-[#9E7BFF]" />
                                        )}
                                    </button>
                                );
                            })}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {loading && leads.length === 0 ? (
                    Array.from({ length: 6 }).map((_, idx) => <LeadSkeleton key={idx} />)
                ) : leads.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-48 text-zinc-500 text-sm">
                        <Users className="w-8 h-8 mb-2 text-zinc-600" />
                        No leads found
                    </div>
                ) : (
                    leads.map(lead => {
                        const active = selected?.id === lead.id;
                        const chKey = resolveLeadChannel(lead, leadsDetails?.[lead.id]);
                        const theme = getTheme(chKey);
                        const scoreColor = lead.lead_tier === 'hot' ? theme.scoreColor : lead.lead_tier === 'warm' ? 'text-sky-400' : 'text-orange-400';
                        return (
                            <div key={lead.id} className="flex items-start gap-2">
                            {upgraded && <input type="checkbox" aria-label={`Select ${lead.name} for export`} className="mt-5 accent-violet-500" checked={selectedIds.includes(lead.id)} onChange={() => onToggleSelection(lead.id)} />}
                            <button
                                onClick={() => onSelect(lead)}
                                className={`w-full text-left p-4 rounded-2xl transition-all border
                                    ${active
                                        ? `bg-[#16162A] ${theme.cardBorder}`
                                        : 'bg-[#111827] border-white/[0.04] hover:bg-[#16162A] hover:border-white/[0.08]'
                                    }`}
                            >
                                <div className="flex items-center gap-3">
                                    <ChannelAvatar
                                        channel={resolveLeadChannel(lead, leadsDetails?.[lead.id])}
                                        size="md"
                                        avatar={getLeadAvatar(lead, leadsDetails?.[lead.id])}
                                        name={lead.name}
                                    />
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between mb-1">
                                            <span className="text-sm font-semibold text-white truncate flex items-center gap-1.5">
                                                {lead.is_locked && <Lock size={12} className="text-amber-400 shrink-0" />}
                                                <span>{lead.is_locked ? 'Locked Lead' : lead.name}</span>
                                            </span>
                                            <span className={`text-sm font-bold ml-2 ${lead.is_locked ? 'text-amber-400' : scoreColor}`}>
                                                {lead.is_locked ? '🔒' : lead.score}
                                            </span>
                                        </div>
                                        <div className="flex flex-col gap-1 mt-1">
                                            <div className="flex items-center justify-between gap-2">
                                                {lead.is_locked ? (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-500/10 text-amber-300 border-amber-500/30">
                                                        <Sparkles size={10} /> Upgrade to Unlock
                                                    </span>
                                                ) : (() => {
                                                    const t = lead.lead_tier || 'cold';
                                                    const badge = TIER_BADGES[t.toLowerCase()] || TIER_BADGES.cold;
                                                    return (
                                                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.bg} ${badge.textCls} ${badge.border}`}>
                                                            {badge.text}
                                                        </span>
                                                    );
                                                })()}
                                                <span className="text-[10px] text-zinc-600 ml-auto">· {lead.lastActive}</span>
                                            </div>
                                            {lead.labels && lead.labels.length > 0 && (
                                                <div className="flex flex-wrap gap-1 mt-0.5">
                                                    {lead.labels.map(lbl => {
                                                        const config = AGENT_LABELS[lbl];
                                                        if (!config) return null;
                                                        return (
                                                            <span key={lbl} className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold border bg-opacity-30 ${config.activeBg} ${config.textCls}`}>
                                                                {config.emoji} {lbl}
                                                            </span>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </button>
                            </div>
                        );
                    })
                )}
            </div>

            {/* Footer / Pagination */}
            {(() => {
                const { currentPage, totalPages, label: pageCounterLabel } = getPaginationState({
                    offset,
                    limit: pageSize,
                    totalCount,
                });
                return (
                    <div className="px-4 py-3 border-t border-white/[0.06] flex items-center justify-between gap-3 shrink-0">
                        <span
                            aria-live="polite"
                            aria-label={`Page ${currentPage} of ${totalPages}`}
                            className="text-xs text-zinc-400 font-medium tabular-nums whitespace-nowrap"
                        >
                            {pageCounterLabel}
                        </span>
                        {hasMore && (
                            <button
                                onClick={onLoadMore}
                                disabled={loading}
                                className="flex-1 py-2 px-3 rounded-xl bg-[#16161F] border border-white/[0.06] text-xs sm:text-sm text-zinc-400 hover:text-white hover:bg-[#1e1e2e] transition-all font-medium disabled:opacity-50"
                            >
                                {loading ? 'Loading...' : 'Load more leads'}
                            </button>
                        )}
                    </div>
                );
            })()}
        </div>
    );
}

// ─ CHAT SECTION

function ChatSection({ lead, leadDetail, onBack, onOpenInInbox, onOpenTemplateModal, onToggleFavorite, onToggleOverview, isTabletView, isMobileView }) {
    const endRef = useRef(null);
    const [previewMedia, setPreviewMedia] = useState(null);
    const [copiedLeadMsgId, setCopiedLeadMsgId] = useState(null);

    const chKey = resolveLeadChannel(lead, leadDetail);
    const isInstagram = isInstagramLead(lead, leadDetail);
    const isTemplateChannel = isWhatsAppTemplateChannel(lead, leadDetail);
    const displayPhone = getDisplayPhone(lead, leadDetail);
    const canSendTemplate = canSendWhatsAppTemplate(lead, leadDetail);

    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [leadDetail?.conversation_log]);

    if (!lead) {
        return (
            <div className="flex-1 flex flex-col items-center justify-center bg-[#05080e] text-zinc-500 p-6 text-center">
                <Inbox size={48} className="text-zinc-700 mb-4 animate-pulse" />
                <p className="text-base font-semibold text-zinc-400">Select a lead to start messaging</p>
                <p className="text-xs text-zinc-600 mt-1">Manage conversation logs, scores, and timeline history in real time.</p>
            </div>
        );
    }

    // Process, normalize, sort, and deduplicate messages
    const getNormalizedMessages = (log) => {
        if (!log) return [];
        const sorted = [...log].sort((a, b) => {
            const t1 = new Date(a.sent_at || a.timestamp);
            const t2 = new Date(b.sent_at || b.timestamp);
            return t1 - t2;
        });

        const unique = [];
        const seen = new Set();
        for (const m of sorted) {
            const id = m.id || `${m.sent_at}-${m.content}`;
            if (!seen.has(id)) {
                seen.add(id);
                unique.push(m);
            }
        }

        return unique.map(m => ({
            id: m.id,
            role: m.role || (m.direction === 'inbound' ? 'them' : 'me'),
            text: m.content || m.text || '',
            time: m.time || formatMessageTime(m.sent_at),
            sent_at: m.sent_at,
            type: m.type || null,
            fileName: m.fileName || null,
            fileSize: m.fileSize || null,
            caption: m.caption || null,
            metadata: m.metadata || null,

            // WhatsApp media
            media_url: m.media_url || null,
            media_type: m.media_type || null,
            mime_type: m.mime_type || null
        }));
    };

  

    const handleCopyLeadMessage = async (text, id) => {
        if (!text) return;
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                const textArea = document.createElement('textarea');
                textArea.value = text;
                textArea.style.position = 'fixed';
                textArea.style.left = '-999999px';
                document.body.appendChild(textArea);
                textArea.focus();
                textArea.select();
                document.execCommand('copy');
                textArea.remove();
            }
            setCopiedLeadMsgId(id);
            setTimeout(() => {
                setCopiedLeadMsgId(prev => (prev === id ? null : prev));
            }, 2000);
        } catch (e) {
            console.error('Failed to copy message:', e);
        }
    };

    const messagesToRender = getNormalizedMessages(leadDetail?.conversation_log);
    let lastDateLabel = '';

    const theme = getTheme(chKey);
    const isFavorite = leadDetail?.is_favorite || lead?.is_favorite;

    return (
        <div className="flex-1 flex flex-col min-w-0 bg-[#05080e]">
            {/* Lead Header - Designed according to "Responsive User Info - Mobile View" */}
            <div className={`flex items-center justify-between px-3 sm:px-5 md:px-6 py-2.5 sm:py-3.5 bg-[#0A0A10] border-b border-white/[0.08] flex-shrink-0 relative z-10 transition-all ${theme.headerBorder}`}>
                {/* Left Side: Avatar & Lead Info */}
                <div className="flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1 pr-2">
                    <div className="shrink-0">
                        <ChannelAvatar
                            channel={chKey}
                            size="md"
                            avatar={getLeadAvatar(lead, leadDetail)}
                            name={lead.name}
                        />
                    </div>
                    <div className="min-w-0 flex-1">
                        {/* Line 1: Name, Verified Badge, Separator, Status Pill */}
                        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap min-w-0">
                            <div className="flex items-center gap-1 min-w-0">
                                <h2 className="text-xs sm:text-sm md:text-base font-bold text-white truncate leading-snug">{lead.name}</h2>
                                <CheckCircle2 size={13} className="text-emerald-400 fill-emerald-400/20 shrink-0" />
                            </div>
                            
                            <span className="text-zinc-600 font-light text-xs hidden xs:inline select-none">|</span>
                            
                            <div className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] shrink-0">
                                <div className={`w-1.5 h-1.5 rounded-full ${lead.online ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'}`} />
                                <span className={`text-[9px] sm:text-[10px] font-semibold ${lead.online ? 'text-emerald-400' : 'text-zinc-400'}`}>
                                    {lead.online ? 'Online' : 'Offline'}
                                </span>
                            </div>
                        </div>

                        {/* Line 2: Tier & Labels Badges */}
                        <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 mt-1">
                            {(() => {
                                const t = leadDetail?.lead_tier || lead?.lead_tier || 'cold';
                                const badge = TIER_BADGES[t.toLowerCase()] || TIER_BADGES.cold;
                                return (
                                    <span className={`inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold border ${badge.bg} ${badge.textCls} ${badge.border} shrink-0`}>
                                        {badge.text}
                                    </span>
                                );
                            })()}
                            {(leadDetail?.labels || lead?.labels || []).slice(0, 2).map(lbl => {
                                const config = AGENT_LABELS[lbl];
                                if (!config) return null;
                                return (
                                    <span key={lbl} className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold border bg-opacity-30 ${config.activeBg} ${config.textCls} shrink-0`}>
                                        {config.emoji} {lbl}
                                    </span>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* Right Side: Lead Score & Action Buttons */}
                <div className="flex items-center gap-2 sm:gap-3 md:gap-4 shrink-0">
                    {/* Lead Score Container */}
                    <div className="text-right">
                        <div className="text-[8px] sm:text-[9px] md:text-[10px] uppercase tracking-wider font-bold text-[#8E8E93] leading-none mb-0.5 sm:mb-1">LEAD SCORE</div>
                        <div className={`text-sm sm:text-lg md:text-xl lg:text-2xl font-black leading-none ${theme.scoreColor}`}>
                            {lead.score}%
                        </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex items-center gap-1 sm:gap-1.5 md:gap-2">
                        {isTemplateChannel && onOpenTemplateModal && (
                            <button
                                onClick={onOpenTemplateModal}
                                disabled={!canSendTemplate}
                                className={`w-7 h-7 sm:w-8 sm:h-8 md:w-9 md:h-9 rounded-xl border flex items-center justify-center transition-all shrink-0
                                    ${canSendTemplate
                                        ? 'bg-[#11111A] border-[#252535] hover:border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer shadow-md'
                                        : 'bg-white/5 border-white/[0.04] text-zinc-600 cursor-not-allowed opacity-50'
                                    }`}
                                title={canSendTemplate ? 'Send WhatsApp Template to this lead' : 'Valid phone number required'}
                            >
                                <FileText size={15} className="sm:w-4 sm:h-4" />
                            </button>
                        )}

                        <button
                            onClick={onOpenInInbox}
                            disabled={!leadDetail?.conversation_id}
                            className={`w-7 h-7 sm:w-8 sm:h-8 md:w-9 md:h-9 rounded-xl border flex items-center justify-center transition-all shrink-0
                                ${leadDetail?.conversation_id
                                    ? 'bg-[#11111A] border-[#252535] hover:border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer shadow-md'
                                    : 'bg-white/5 border-white/[0.04] text-zinc-600 cursor-not-allowed opacity-50'
                                }`}
                            title={!leadDetail?.conversation_id ? 'No conversation associated with this lead' : 'Open in Inbox'}
                        >
                            <ArrowUpRight size={15} className="sm:w-4 sm:h-4" />
                        </button>

                        {onToggleOverview && (
                            <button
                                onClick={onToggleOverview}
                                className="w-7 h-7 sm:w-8 sm:h-8 md:w-9 md:h-9 rounded-xl border border-[#7C4DFF]/30 bg-[#7C4DFF]/15 text-[#7C4DFF] hover:bg-[#7C4DFF]/25 flex items-center justify-center transition-all shrink-0 cursor-pointer min-[1601px]:hidden"
                                title="View Lead Overview"
                            >
                                <Info size={15} className="sm:w-4 sm:h-4" />
                            </button>
                        )}

                        <button
                            onClick={() => onToggleFavorite(lead.id)}
                            className={`w-7 h-7 sm:w-8 sm:h-8 md:w-9 md:h-9 rounded-xl border flex items-center justify-center transition-all shrink-0
                                ${isFavorite
                                    ? 'bg-yellow-400/10 border-yellow-400/20 text-yellow-400 hover:bg-yellow-400/20 shadow-md'
                                    : 'bg-[#11111A] border-[#252535] text-zinc-500 hover:text-amber-400 hover:bg-white/5'
                                }`}
                            title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        >
                            <Star size={14} className="sm:w-4 sm:h-4" fill={isFavorite ? 'currentColor' : 'none'} />
                        </button>
                    </div>
                </div>
            </div>

            {/* Messages Area (Preview Mode - Read Only) */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden px-6 py-6 space-y-2 max-w-full">
                {messagesToRender.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-zinc-600 text-sm">
                        <MessageSquare className="w-8 h-8 mb-2 text-zinc-700" />
                        No messages in this conversation
                    </div>
                ) : (
                    messagesToRender.map((m, i) => {
                        const dateLabel = getMessageDateLabel(m.sent_at);
                        const showSeparator = dateLabel && dateLabel !== lastDateLabel;
                        if (showSeparator) {
                            lastDateLabel = dateLabel;
                        }
                        const isMe = m.role === 'me';
                        const isTimeValid = m.sent_at && !isNaN(new Date(m.sent_at).getTime());
                        const displayTime = isTimeValid ? new Date(m.sent_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : m.time;

                                const isCopied = copiedLeadMsgId === (m.id || i);
                                const textToCopy = m.text || (m.media_url ? m.media_url : '');

                                return (
                                    <div key={m.id || i} className="space-y-2">
                                        {showSeparator && (
                                            <div className="flex items-center justify-center my-4">
                                                <span className="text-xs text-zinc-600 bg-[#111118] px-4 py-1 rounded-full border border-white/[0.04]">{dateLabel}</span>
                                            </div>
                                        )}
                                        <div className={`flex items-center gap-1.5 ${isMe ? 'justify-end' : 'justify-start'} group/leadmsg`}>
                                            {isMe && Boolean(textToCopy) && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopyLeadMessage(textToCopy, m.id || i)}
                                                    title={isCopied ? "Copied!" : "Copy message"}
                                                    className={`w-6 h-6 rounded-full flex items-center justify-center transition-all duration-150 cursor-pointer shadow-sm border ${
                                                        isCopied
                                                            ? 'opacity-100 bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                                                            : 'opacity-0 group-hover/leadmsg:opacity-100 bg-[#1e1e24] hover:bg-[#282832] text-zinc-400 hover:text-white border-white/10'
                                                    }`}
                                                >
                                                    {isCopied ? <Check size={12} /> : <Copy size={12} />}
                                                </button>
                                            )}
                                            <div
                                                className={`max-w-[72%] px-4 py-3 select-text ${!isMe ? 'rounded-[20px_20px_20px_6px] bg-[#252525]' : `rounded-[20px_20px_6px_20px] bg-gradient-to-br ${theme.bubbleGradient} border border-white/10 shadow-lg ${theme.accentGlow}`}`}
                                            >
                                                <MessageRenderer
                                                    content={m.text}
                                                    metadata={m.metadata}
                                                    media_url={m.media_url}
                                                    media_type={m.media_type}
                                                    mime_type={m.mime_type}
                                                    isMe={isMe}
                                                    theme={theme}
                                                    onPreviewMedia={setPreviewMedia}
                                                />
                                                <p className="text-[10px] text-white/40 mt-1.5">
                                                    {displayTime}
                                                </p>
                                            </div>
                                            {!isMe && Boolean(textToCopy) && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopyLeadMessage(textToCopy, m.id || i)}
                                                    title={isCopied ? "Copied!" : "Copy message"}
                                                    className={`w-6 h-6 rounded-full flex items-center justify-center transition-all duration-150 cursor-pointer shadow-sm border ${
                                                        isCopied
                                                            ? 'opacity-100 bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                                                            : 'opacity-0 group-hover/leadmsg:opacity-100 bg-[#1e1e24] hover:bg-[#282832] text-zinc-400 hover:text-white border-white/10'
                                                    }`}
                                                >
                                                    {isCopied ? <Check size={12} /> : <Copy size={12} />}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                    })
                )}
                <div ref={endRef} />
            </div>

            {/* Bottom Channel-Specific Action / Info Bar */}
            <div className="px-4 py-3 bg-[#0A0A10] border-t border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                {isTemplateChannel ? (
                    <>
                        <div className="flex items-center gap-2 text-xs text-zinc-400 min-w-0">
                            <Phone size={14} className={chKey === LEAD_CHANNELS.WHATSAPP ? 'text-emerald-400 shrink-0' : 'text-indigo-400 shrink-0'} />
                            <span className="font-medium text-white truncate">{displayPhone || 'No phone number'}</span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 uppercase tracking-wider text-zinc-400 shrink-0">
                                {lead.source || 'Lead'}
                            </span>
                        </div>
                        {onOpenTemplateModal && (
                            <button
                                onClick={onOpenTemplateModal}
                                disabled={!canSendTemplate}
                                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-[12px] font-semibold transition-all shadow-md active:scale-95 shrink-0 ${
                                    canSendTemplate
                                        ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white cursor-pointer shadow-emerald-500/10'
                                        : 'bg-white/5 border border-white/5 text-zinc-600 cursor-not-allowed opacity-50'
                                }`}
                                title={canSendTemplate ? 'Send WhatsApp Template to this lead' : 'Lead does not have a valid phone number'}
                            >
                                <FileText size={14} />
                                <span>Send WhatsApp Template</span>
                            </button>
                        )}
                    </>
                ) : isInstagram ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-400 min-w-0">
                        <Instagram size={14} className="text-pink-400 shrink-0" />
                        <span className="font-medium text-white truncate">{getInstagramDisplayHandle(lead, leadDetail)}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-pink-500/10 border border-pink-500/20 uppercase tracking-wider text-pink-300 shrink-0">
                            {lead.source || 'Instagram'}
                        </span>
                    </div>
                ) : (
                    <div className="flex items-center gap-2 text-xs text-zinc-400 min-w-0">
                        {chKey === LEAD_CHANNELS.EMAIL ? (
                            <Mail size={14} className="text-orange-400 shrink-0" />
                        ) : chKey === LEAD_CHANNELS.TWILIO ? (
                            <Zap size={14} className="text-red-400 shrink-0" />
                        ) : (
                            <Phone size={14} className="text-indigo-400 shrink-0" />
                        )}
                        <span className="font-medium text-white truncate">
                            {chKey === LEAD_CHANNELS.EMAIL
                                ? (leadDetail?.email || lead?.email || lead.name || 'Email Lead')
                                : (displayPhone || 'No phone number')}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 uppercase tracking-wider text-zinc-400 shrink-0">
                            {lead.source || 'Lead'}
                        </span>
                    </div>
                )}
            </div>

            {/* Media preview modal */}
            {previewMedia && (
                <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
                    onClick={() => setPreviewMedia(null)}>
                    {previewMedia.type === 'image' ? (
                        <img src={previewMedia.url} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] max-w-[90vw] rounded-2xl" alt="preview" />
                    ) : (
                        <video src={previewMedia.url} controls autoPlay onClick={(e) => e.stopPropagation()} className="max-h-[90vh] max-w-[90vw] rounded-2xl" />
                    )}
                </div>
            )}
        </div>
    );
}

// ─ RIGHT PANEL ─

function RightPanel({ lead, details, history, loadingHistory, onBackToChat, isTabletView, isMobileView, isIpadView, isDesktopDrawer }) {
    const [isTimelineExpanded, setIsTimelineExpanded] = useState(false);


    const isOverlayOrTablet = isTabletView || isMobileView || isIpadView || isDesktopDrawer || Boolean(onBackToChat);

    if (!lead) {
        return (
            <div className={`${isOverlayOrTablet ? 'flex-1 w-full flex' : 'hidden xl:flex w-[380px]'} flex-shrink-0 flex-col bg-[#0b111b] border-l border-white/[0.06] items-center justify-center text-zinc-500 text-sm p-6 text-center`}>
                <Users size={32} className="text-zinc-700 mb-2" />
                Select a lead to view details
            </div>
        );
    }

    const chKey = resolveLeadChannel(lead, details);
    const theme = getTheme(chKey);

    const tier = details?.lead_tier || lead.lead_tier || 'cold';
    let tierTitle = 'Cold Lead';
    let tierSubtitle = 'Low chance of conversion';
    if (tier.toLowerCase() === 'hot') {
        tierTitle = 'Very Hot Lead';
        tierSubtitle = 'High chance of conversion';
    } else if (tier.toLowerCase() === 'warm') {
        tierTitle = 'Warm Lead';
        tierSubtitle = 'Medium chance of conversion';
    }

    // Intent calculation (scaled)
    const intentScore = details?.semantic_intent_score || lead.semantic_intent_score || 0;
    const maxIntentScore = details?.breakdown?.intent?.max || 60;
    const intentPercent = maxIntentScore > 0 ? (intentScore / maxIntentScore) * 100 : 0;
    let intentValue = 'Low';
    let intentColor = 'text-orange-400';
    if (intentPercent >= 80) {
        intentValue = 'High';
        intentColor = theme.scoreColor;
    } else if (intentPercent >= 50) {
        intentValue = 'Medium';
        intentColor = 'text-sky-400';
    }

    // Engagement score calculation (uses full behavioral_score, max 60)
    const engScore = details?.behavioral_score !== undefined ? details.behavioral_score : (lead.behavioral_score || 0);
    let engValue = 'Low';
    let engColor = 'text-orange-400';
    if (engScore >= 45) {
        engValue = 'High';
        engColor = theme.scoreColor;
    } else if (engScore >= 24) {
        engValue = 'Medium';
        engColor = 'text-sky-400';
    }

    const avgReply = details?.avg_reply_minutes;
    let respValue = 'no response';
    let respColor = 'text-zinc-500';
    if (avgReply !== null && avgReply !== undefined) {
        if (avgReply <= 15) {
            respValue = 'Fast';
            respColor = 'text-emerald-400';
        } else if (avgReply <= 60) {
            respValue = 'Medium';
            respColor = 'text-sky-400';
        } else {
            respValue = 'Slow';
            respColor = 'text-orange-400';
        }
    }

    const leadAnalytics = [
        { label: 'Intent', value: intentValue, valueColor: intentColor },
        { label: 'Engagement', value: engValue, valueColor: engColor },
        { label: 'Response Speed', value: respValue, valueColor: respColor },
        { label: 'Last active', value: lead.lastActive, valueColor: 'text-zinc-300' }
    ];

    // Compute Timeline Events
    const getTimelineEvents = () => {
        const events = [];
        if (history && history.length > 0) {
            history.forEach(item => {
                let icon = Clock;
                let label = item.reason || 'Score changed';

                if (item.reason === 'manual_creation' || item.reason === 'manual_recalculation') {
                    icon = User;
                    label = item.reason === 'manual_creation' ? 'Lead created' : 'Manual score recalculation';
                } else if (item.reason.startsWith('label_added:')) {
                    icon = Tag;
                    const lblName = item.reason.substring('label_added:'.length);
                    label = `Agent added ${lblName} label`;
                } else if (item.reason.startsWith('label_removed:')) {
                    icon = Tag;
                    const lblName = item.reason.substring('label_removed:'.length);
                    label = `Agent removed ${lblName} label`;
                } else if (item.reason.startsWith('node_')) {
                    icon = Zap;
                    label = `Flow node progress: ${item.reason.replace('node_', '').replace(/_/g, ' ')}`;
                } else if (item.reason === 'message_intent') {
                    icon = MessageSquare;
                    label = 'Interaction - intent signals processed';
                } else if (item.reason === 'converted') {
                    icon = Check;
                    label = 'Lead converted successfully';
                }
               
                events.push({
                    icon,
                    label,
                    time: formatTimelineTime(item.created_at || new Date())
                });
            });
        }

        const hasCreation = events.some(e => e.label === 'Lead created');
        if (!hasCreation && lead.created_at) {
            events.push({
                icon: User,
                label: 'Lead created',
                time: formatTimelineTime(lead.created_at)
            });
        }

        return events;
    };

    const timelineEvents = getTimelineEvents();

    const activeLabels = details?.labels || lead.labels || [];
    const calculatedBonus = activeLabels.reduce((sum, lbl) => {
        if (lbl === 'Interested') return sum + 10;
        if (lbl === 'High Priority') return sum + 15;
        if (lbl === 'Premium Lead') return sum + 20;
        if (lbl === 'Follow Up') return sum + 5;
        return sum;
    }, 0);

    const isLeadConverted = details?.is_converted || lead.status === 'converted' || lead.is_converted;

    return (
        <div className={`${isOverlayOrTablet ? 'flex-1 w-full flex' : 'hidden xl:flex w-[380px]'} flex-shrink-0 flex-col bg-[#0b111b] border-l border-white/[0.06] overflow-y-auto`}>
            {/* Tablet / Mobile / Desktop Drawer Top Header */}
            {isOverlayOrTablet && (
                <div className="flex items-center justify-between px-5 py-3.5 bg-[#0b111b] border-b border-white/[0.06] flex-shrink-0">
                    <button
                        onClick={onBackToChat}
                        className="flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-semibold bg-white/5 border border-white/10 text-zinc-300 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
                    >
                        <span>← {isMobileView ? 'Back to Conversation' : 'Back to Chat'}</span>
                    </button>
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">Lead Overview</span>
                        {onBackToChat && (
                            <button
                                onClick={onBackToChat}
                                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 transition-all cursor-pointer ml-1"
                                title="Close"
                            >
                                <X size={16} />
                            </button>
                        )}
                    </div>
                </div>
            )}
            {/* Lead Overview */}
            <div className="p-5 border-b border-white/[0.06]">
                <h3 className="text-lg font-bold text-white mb-5">Lead Overview</h3>

                {isLeadConverted && (
                    <div className="flex items-center justify-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-[#063b27]/80 via-[#032418]/60 to-[#020c08] border border-white/20 text-white text-xs font-semibold w-fit mx-auto mb-4">
                        ✓ Converted
                    </div>
                )}

                <div className="text-center mb-6">
                    <p className="text-[16px] font-bold text-white">{tierTitle}</p>
                    <p className="text-xs text-white/65 mt-1">{tierSubtitle}</p>
                </div>

                <div className="space-y-4">
                    {leadAnalytics.map(a => {
                        const Icon = ANALYTICS_ICONS[a.label] || Clock;
                        return (
                            <div key={a.label} className="flex items-center justify-between">
                                <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                                    <Icon size={14} className="text-zinc-500" />
                                    {a.label}
                                </div>
                                <span className={`text-xs font-semibold ${a.valueColor}`}>{a.value}</span>
                            </div>
                        );
                    })}
                </div>

                {isLeadConverted && (
                    <div className="mt-4 pt-4 border-t border-white/[0.06] space-y-3">
                        <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-400">Revenue</span>
                            <span className="font-bold text-emerald-400">₹{Number(details?.conversion_amount || lead?.conversion_amount || 0).toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-400">Product</span>
                            <span className="font-semibold text-white">{details?.converted_product || lead?.converted_product || 'N/A'}</span>
                        </div>
                        <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-400">Converted On</span>
                            <span className="text-zinc-300">
                                {details?.converted_at || lead?.converted_at ? new Date(details?.converted_at || lead?.converted_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'N/A'}
                            </span>
                        </div>
                        {(details?.conversion_notes || lead?.conversion_notes) && (
                            <div className="text-xs mt-2 bg-[#05080e] p-2.5 rounded-lg border border-white/[0.04]">
                                <span className="text-[10px] text-zinc-500 uppercase block font-bold mb-1">Conversion Notes</span>
                                <p className="text-zinc-400 break-words leading-relaxed">{details?.conversion_notes || lead?.conversion_notes}</p>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Score Breakdown Section */}
            <div className="p-5 border-b border-white/[0.06] bg-gradient-to-b from-[#111119] to-[#0D0D17]">
                <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
                    <TrendingUp size={16} className="text-[#7C4DFF]" />
                    Score Breakdown
                </h3>
               
                <div className="space-y-3">
                    <div className="flex justify-between items-center text-xs p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.04] hover:bg-white/[0.04] transition-all">
                        <span className="text-zinc-400">AI / Behavioral Score</span>
                        <span className="font-semibold text-sky-400">{details?.breakdown?.behavioral_score !== undefined ? details.breakdown.behavioral_score : (details?.behavioral_score ?? lead.behavioral_score ?? 0)} <span className="text-[10px] text-zinc-500 font-normal">/ 60</span></span>
                    </div>

                    <div className="flex justify-between items-center text-xs p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.04] hover:bg-white/[0.04] transition-all">
                        <span className="text-zinc-400">Intent Score</span>
                        <span className="font-semibold text-emerald-400">{details?.breakdown?.intent_score !== undefined ? details.breakdown.intent_score : (details?.semantic_intent_score ?? lead.semantic_intent_score ?? 0)} <span className="text-[10px] text-zinc-500 font-normal">/ 40</span></span>
                    </div>

                    <div className="flex justify-between items-center text-xs p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.04] hover:bg-white/[0.04] transition-all">
                        <span className="text-zinc-400">Agent Label Bonus</span>
                        <span className="font-semibold text-purple-400">+{details?.breakdown?.agent_label_bonus !== undefined ? details.breakdown.agent_label_bonus : calculatedBonus}</span>
                    </div>

                    <div className="pt-2 mt-2 border-t border-white/[0.06] flex justify-between items-baseline">
                        <span className="text-sm font-bold text-white">Final Score</span>
                        <span className={`text-2xl font-black bg-clip-text text-transparent bg-gradient-to-r ${details?.score >= 80 ? 'from-[#FF2A6D] to-[#FF5E62]' : 'from-[#7C4DFF] to-[#00F2FE]'}`}>
                            {details?.score ?? lead.score ?? 0}%
                        </span>
                    </div>

                    <div className="flex justify-between items-center text-xs mt-1.5">
                        <span className="text-zinc-500">Tier Classification</span>
                        {(() => {
                            const t = details?.lead_tier || lead.lead_tier || 'cold';
                            const badge = TIER_BADGES[t.toLowerCase()] || TIER_BADGES.cold;
                            return (
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.bg} ${badge.textCls} ${badge.border}`}>
                                    {badge.text}
                                </span>
                            );
                        })()}
                    </div>
                </div>
            </div>

            {/* Label Section */}
            <div className="p-5 border-b border-white/[0.06]">
                <h3 className="text-xs font-bold text-white/50 uppercase tracking-wider mb-3">Label</h3>
                <div className="flex flex-wrap gap-2">
                    {/* System Tier Badge */}
                    {(() => {
                        const t = SYSTEM_TIERS[tier.toLowerCase()] || SYSTEM_TIERS.cold;
                        return (
                            <span className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold border ${t.bg} ${t.border} ${t.textCls}`}>
                                {t.text}
                            </span>
                        );
                    })()}

                    {/* Agent Labels Badges */}
                    {activeLabels && activeLabels.length > 0 ? (
                        activeLabels.map(lbl => {
                            const config = AGENT_LABELS[lbl];
                            if (!config) return null;
                            return (
                                <span
                                    key={lbl}
                                    className={`inline-flex items-center px-3 py-1.5 rounded-xl text-xs font-semibold border gap-1.5 ${config.activeBg} ${config.textCls}`}
                                >
                                    {config.emoji} {lbl}
                                </span>
                            );
                        })
                    ) : (
                        <span className="text-xs text-zinc-500 italic px-1 self-center">No labels yet</span>
                    )}

                    {/* Status Badge */}
                    {lead.status && (() => {
                        const statusLower = lead.status.toLowerCase();
                        const s = STATUS_STYLES[statusLower] || { bg: 'bg-white/10', text: 'text-zinc-300', border: 'border-white/10' };
                        const statusLabel = lead.status.charAt(0).toUpperCase() + lead.status.slice(1);
                        return (
                            <span className={`inline-flex items-center px-3 py-1.5 rounded-xl text-xs font-semibold border ${s.bg} ${s.text} ${s.border}`}>
                                {statusLabel}
                            </span>
                        );
                    })()}
                </div>
            </div>

            {/* Lead Timeline */}
            <div className="p-5">
                <h3 className="text-sm font-bold text-white mb-5">Lead Timeline</h3>
                {loadingHistory && timelineEvents.length === 0 ? (
                    <div className="space-y-5 animate-pulse">
                        <div className="flex items-start gap-3">
                            <div className="w-8 h-8 rounded-full bg-white/5 flex-shrink-0" />
                            <div className="flex-1 space-y-2">
                                <div className="h-3 bg-white/5 rounded w-1/2" />
                                <div className="h-2 bg-white/5 rounded w-1/4" />
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-5">
                        {(isTimelineExpanded ? timelineEvents : timelineEvents.slice(0, 3)).map((t, i) => {
                            const Icon = t.icon;
                            return (
                                <div key={i} className="flex items-start gap-3">
                                    <div className={`w-8 h-8 rounded-full ${theme.timelineIconBg} border border-white/[0.08] flex items-center justify-center flex-shrink-0`}>
                                        <Icon size={14} className={theme.timelineIconText} />
                                    </div>
                                    <div className="flex-1 min-w-0 pt-1">
                                        <p className="text-xs text-zinc-200 font-medium">{t.label}</p>
                                        <p className="text-[11px] text-zinc-600 mt-0.5">{t.time}</p>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
                {timelineEvents.length > 3 && (
                    <button
                        onClick={() => setIsTimelineExpanded(!isTimelineExpanded)}
                        className="w-full mt-6 py-3 rounded-xl bg-[#111827] border border-white/[0.08] text-xs text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-all font-medium cursor-pointer"
                    >
                        {isTimelineExpanded ? 'Collapse timeline' : 'View full timeline'}
                    </button>
                )}
            </div>
        </div>
    );
}

// ─ MAIN APP PAGE ─

export default function LeadsWorkspace({ upgraded = false }) {
    const { workspaceId, loading } = useAuth();
    if (loading || !workspaceId) return <div className="p-6 text-zinc-400" role="status">Loading workspace...</div>;
    return <WorkspaceContent key={`${workspaceId}:${upgraded}`} upgraded={upgraded} workspaceId={workspaceId} />;
}

function WorkspaceContent({ upgraded, workspaceId }) {
    const effectiveWsId = workspaceId || (typeof window !== 'undefined' ? localStorage.getItem('workspace_id') : null) || getWorkspaceIdFromToken();
    const router = useRouter();

    const { leadLimit, planName, hasLeadEnrichment, hasCrmBoard, hasAdvanceCrm, crmPipelineTier } = useWorkspaceEntitlements(effectiveWsId);
    const [upgradeModal, setUpgradeModal] = useState({ isOpen: false, title: '', message: '' });

    const [section, setSection] = useState('leads');
    const [filters, setFilters] = useState({});
    const [filterOptions, setFilterOptions] = useState(null);
    const [selectedIds, setSelectedIds] = useState([]);
    const [addingFollowUp, setAddingFollowUp] = useState(false);
    const [followUpError, setFollowUpError] = useState('');
    const [listError, setListError] = useState('');
    const [failedListRequest, setFailedListRequest] = useState(null);
    const [detailErrors, setDetailErrors] = useState({});
    const [optionsError, setOptionsError] = useState('');
    const [optionsRetry, setOptionsRetry] = useState(0);
    const listRequestRef = useRef(0);
    const initialLeadRef = useRef(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('leadId') : null);
    const [leads, setLeads] = useState([]);
    const [selectedLeadId, setSelectedLeadId] = useState(null);
    const [leadsDetails, setLeadsDetails] = useState({});
    const [historyLogs, setHistoryLogs] = useState({});
    
    // Filter & Search states
    const [selectedFilter, setSelectedFilter] = useState('all');
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [activeView, setActiveView] = useState('leads'); // 'leads' | 'chat' | 'overview'
    const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);
    const [showAddLeadModal, setShowAddLeadModal] = useState(false);
    const [showTemplateModal, setShowTemplateModal] = useState(false);

    const [loading, setLoading] = useState(false);
    const [detailsLoading, setDetailsLoading] = useState({});
    const [historyLoading, setHistoryLoading] = useState(null);

    // Pagination states
    const [offset, setOffset] = useState(0);
    const [totalCount, setTotalCount] = useState(0);
    const [lockedLeadsCount, setLockedLeadsCount] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const LIMIT = 50;

    const activeFetchesRef = useRef({});

    // Debounce search input
    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedSearch(searchTerm);
        }, 300);

        return () => {
            clearTimeout(handler);
        };
    }, [searchTerm]);

    // Fetch Leads List with pagination capability
    const fetchLeadsList = async (currentOffset = 0, isAppend = false, searchVal = debouncedSearch) => {
        const targetWsId = effectiveWsId;
        if (!targetWsId) return;

        const requestId = ++listRequestRef.current;
        setLoading(true); setListError(''); setFailedListRequest(null);
        try {
            const effective = cleanFilters({ ...filters, ...(searchVal?.trim() ? { search: searchVal.trim() } : {}) });
            if (selectedFilter === 'favorites') effective.favorite = true;
            else if (selectedFilter !== 'all') effective.sources = [selectedFilter];
            const filterParam = `&filters=${encodeURIComponent(JSON.stringify(effective))}`;
            const res = await api.get(`/lead-scoring/leads?workspace_id=${targetWsId}&limit=${LIMIT}&offset=${currentOffset}&sort_by=recent${filterParam}`);
            if (requestId !== listRequestRef.current) return;
            const normalizedItems = (res.items || []).map(normalizeLead);

            setLeads(prev => mergePaginatedLeads(prev, normalizedItems, isAppend));

            if (!isAppend) {
                const initialLeadId = initialLeadRef.current;
                setSelectedLeadId(prev => initialLeadId || (normalizedItems.some(l => l.id === prev) ? prev : normalizedItems[0]?.id || null));
                if (initialLeadId && !upgraded) setActiveView('chat');
                initialLeadRef.current = null;
            }
            const nextTotal = res.total ?? 0;
            setTotalCount(nextTotal);
            setLockedLeadsCount(res.locked_leads_count ?? 0);
            setHasMore(computeHasMore(currentOffset, normalizedItems.length, nextTotal));
            setOffset(currentOffset);
        } catch (err) {
            if (requestId === listRequestRef.current) {
                setListError(err.message || 'Unable to load leads');
                setFailedListRequest({ currentOffset, isAppend });
            }
        } finally {
            if (requestId === listRequestRef.current) setLoading(false);
        }
    };

    useEffect(() => {
        // Reset pagination and selection when synchronizing with a new server query.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSelectedIds([]);
        setLeads([]);
        setTotalCount(0);
        setLockedLeadsCount(0);
        setHasMore(false);
        setOffset(0);
        fetchLeadsList(0, false, debouncedSearch);
        return () => { listRequestRef.current += 1; };
    // Fetch identity is the applied query and active workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [debouncedSearch, selectedFilter, filters, effectiveWsId]);

    useEffect(() => {
        if (!upgraded) return;
        let active = true;
        api.get(`/lead-scoring/filter-options?workspace_id=${effectiveWsId}`).then(data => { if (active) { setFilterOptions(data); setOptionsError(''); } }).catch(err => { if (active) setOptionsError(err.message); });
        return () => { active = false; };
    }, [upgraded, optionsRetry, effectiveWsId]);

    // Load High-Priority Selected Lead Details & History
    const fetchSelectedLeadData = async (leadId) => {
        if (!leadId) return;

        // Cancel previous request for this lead if it is currently in progress
        if (activeFetchesRef.current[leadId]) {
            activeFetchesRef.current[leadId].abort();
        }

        const controller = new AbortController();
        activeFetchesRef.current[leadId] = controller;

        setDetailsLoading(prev => ({ ...prev, [leadId]: true }));
        setDetailErrors(prev => ({ ...prev, [leadId]: '' }));
        setHistoryLoading(leadId);

        const targetWsId = effectiveWsId;

        try {
            const [detailRes, historyRes] = await Promise.allSettled([
                api.get(`/lead-scoring/leads/${leadId}/detail?workspace_id=${targetWsId}`, {
                    signal: controller.signal
                }),
                api.get(`/lead-scoring/leads/${leadId}/history?workspace_id=${targetWsId}`, {
                    signal: controller.signal
                })
            ]);

            if (controller.signal.aborted) return;
            if (detailRes.status === 'rejected' && detailRes.reason?.name !== 'AbortError') setDetailErrors(prev => ({ ...prev, [leadId]: detailRes.reason?.message || 'Unable to load lead details' }));
            if (detailRes.status === 'fulfilled') {
                const detail = detailRes.value;
                const normalizedDetail = normalizeLead(detail);

                setLeadsDetails(prev => ({
                    ...prev,
                    [leadId]: {
                        ...normalizedDetail,
                        conversation_log: detail.conversation_log || [],
                        breakdown: detail.breakdown || null
                    }
                }));

                // Reconcile details back to main list
                setLeads(prev => prev.map(l => {
                    if (l.id === leadId) {
                        return {
                            ...l,
                            score: normalizedDetail.score,
                            tag: normalizedDetail.tag,
                            lastActive: normalizedDetail.lastActive,
                            status: normalizedDetail.status,
                            lead_tier: normalizedDetail.lead_tier,
                            profile_image: normalizedDetail.profile_image,
                            avatar_url: normalizedDetail.avatar_url,
                            contact_photo: normalizedDetail.contact_photo,
                            is_favorite: normalizedDetail.is_favorite,
                            labels: normalizedDetail.labels,
                            assigned_to: normalizedDetail.assigned_to
                        };
                    }
                    return l;
                }));
            }

            if (historyRes.status === 'fulfilled') {
                const historyData = historyRes.value;
                setHistoryLogs(prev => ({
                    ...prev,
                    [leadId]: historyData.history || []
                }));
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                console.error('Failed to load lead details:', err);
            }
        } finally {
            if (activeFetchesRef.current[leadId] === controller) {
                setDetailsLoading(prev => ({ ...prev, [leadId]: false }));
                setHistoryLoading(prev => prev === leadId ? null : prev);
                delete activeFetchesRef.current[leadId];
            }
        }
    };

    useEffect(() => {
        // Fetch only the selected lead; loading state belongs to this request.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (selectedLeadId && (!upgraded || section === 'scoring')) fetchSelectedLeadData(selectedLeadId);
    }, [selectedLeadId, upgraded, section]);
    useEffect(() => {
        const active = activeFetchesRef.current;
        return () => Object.values(active).forEach(controller => controller.abort());
    }, []);

    // Sync selectedLeadId to URL search parameters (history persistence)
    useEffect(() => {
        if (typeof window !== 'undefined') {
            const params = new URLSearchParams(window.location.search);
            if (selectedLeadId) {
                params.set('leadId', selectedLeadId);
            } else {
                params.delete('leadId');
            }
            const newUrl = `${window.location.pathname}?${params.toString()}`;
            window.history.replaceState(null, '', newUrl);
        }
    }, [selectedLeadId]);

    // Selection click handler
    const handleSelectLead = (leadId, leadObj = null) => {
        if (leadObj?.is_locked) {
            setUpgradeModal({
                isOpen: true,
                title: "Unlock Waiting Lead",
                message: "This lead arrived after your plan's lead limit was reached. Upgrade your plan to unlock full contact details, chat messages, and sales pipeline.",
                recommendedPlan: "Growth"
            });
            return;
        }
        setSelectedLeadId(leadId);
    };

    const handleLeadCreated = (newLeadResponse) => {
        const newLead = normalizeLead(newLeadResponse);
        initialLeadRef.current = newLead.id;
        setSelectedLeadId(newLead.id);
        setActiveView('chat');
        fetchLeadsList();
    };

    const handleToggleFavorite = async (leadId) => {
        const targetWsId = effectiveWsId;
        if (!targetWsId) return;

        const originalLead = leads.find(l => l.id === leadId);
        const originalDetail = leadsDetails[leadId];
        const nextFavorite = !(originalDetail?.is_favorite || originalLead?.is_favorite);

        const updateState = (isFav) => {
            setLeads(prev => prev.map(l => {
                if (l.id === leadId) {
                    return { ...l, is_favorite: isFav };
                }
                return l;
            }));
            setLeadsDetails(prev => {
                const current = prev[leadId];
                if (!current) return prev;
                return {
                    ...prev,
                    [leadId]: { ...current, is_favorite: isFav }
                };
            });
        };

        updateState(nextFavorite);

        try {
            const res = await api.post(`/lead-scoring/leads/${leadId}/favorite?workspace_id=${targetWsId}`);
            const updatedLead = normalizeLead(res);
            setLeads(prev => prev.map(l => {
                if (l.id === leadId) {
                    return { ...l, is_favorite: updatedLead.is_favorite };
                }
                return l;
            }));
            setLeadsDetails(prev => {
                const current = prev[leadId] || {};
                return {
                    ...prev,
                    [leadId]: {
                        ...current,
                        ...updatedLead,
                        conversation_log: res.conversation_log || current.conversation_log || [],
                        breakdown: res.breakdown || current.breakdown || null
                    }
                };
            });
            await fetchLeadsList();
        } catch (err) {
            console.error('Failed to toggle favorite status:', err);
            updateState(!nextFavorite);
        }
    };


    // Open in Inbox navigation
    const handleOpenInInbox = () => {
        const leadDetail = leadsDetails[selectedLeadId];
        if (leadDetail?.conversation_id) {
            router.push(`/inbox?conversationId=${leadDetail.conversation_id}`);
        }
    };

    // Callback when template is successfully sent to lead
    const handleSendTemplateSuccess = (formattedContent, responseData) => {
        if (!selectedLeadId) return;
        const newMsg = {
            id: responseData?.message_id || ('temp-' + Date.now()),
            role: 'me',
            content: formattedContent,
            sent_at: new Date().toISOString(),
            status: 'sent',
            source: 'template_message',
            metadata: { is_template: true }
        };
        setLeadsDetails(prev => ({
            ...prev,
            [selectedLeadId]: {
                ...prev[selectedLeadId],
                conversation_log: [...(prev[selectedLeadId]?.conversation_log || []), newMsg],
                conversation_id: responseData?.conversation_id || prev[selectedLeadId]?.conversation_id
            }
        }));
        // Background refresh to sync updated conversation log and score from database
        fetchSelectedLeadData(selectedLeadId);
        fetchLeadsList(offset, false);
    };

    const displayedLeads = leads;
    const selectedLead = leads.find(l => l.id === selectedLeadId) || leadsDetails[selectedLeadId];
    const restoreFilters = values => {
        const next = { ...values };
        const search = next.search || '';
        delete next.search;
        setSearchTerm(search);
        setDebouncedSearch(search);
        if (next.favorite === true && Object.keys(next).length === 1) {
            setSelectedFilter('favorites');
            setFilters({});
        } else if (Array.isArray(next.sources) && next.sources.length === 1 && Object.keys(next).length === 1 && ['whatsapp', 'instagram', 'twilio', 'gmail', 'manual'].includes(next.sources[0])) {
            setSelectedFilter(next.sources[0]);
            setFilters({});
        } else {
            setSelectedFilter('all');
            setFilters(cleanFilters(next));
        }
    };
    const changeQuickFilter = value => { setSelectedFilter(value); setFilters(prev => { const next = { ...prev }; delete next.sources; delete next.favorite; return next; }); };
    const toggleSelection = id => setSelectedIds(prev => prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]);
    const addToFollowUp = async () => {
        if (!selectedIds.length || addingFollowUp) return;
        setAddingFollowUp(true);
        setFollowUpError('');
        try {
            await api.post(`/lead-scoring/follow-ups?workspace_id=${workspaceId}`, { selected_ids: selectedIds });
            setSelectedIds([]);
            setSection('overview');
        } catch (err) {
            setFollowUpError(err.message || 'Unable to add selected leads to follow up. Please try again.');
        } finally {
            setAddingFollowUp(false);
        }
    };

    return (
        <div className={`${poppins.className} h-screen flex flex-col lg:flex-row bg-[#05080e] text-white overflow-hidden`}>
            {upgraded && <CrmNavigation section={section} onChange={setSection} />}
            <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
                {upgraded && !hasCrmBoard && (
                    <div className="flex items-center justify-between px-4 py-2 bg-purple-950/40 border-b border-purple-500/20 text-xs text-zinc-300">
                        <div className="flex items-center gap-2">
                            <Lock size={13} className="text-amber-400 shrink-0" />
                            <span>
                                You are on the <strong className="text-white uppercase">{planName}</strong> plan ({crmPipelineTier === 'contact_list' ? 'Contact List CRM' : 'Basic Viewer'}). Multi-stage Pipeline Board is available on <strong>Starter, Growth & Business</strong>.
                            </span>
                        </div>
                        <button
                            onClick={() => router.push('/billing/payment')}
                            className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-[#7C4DFF] to-[#6A3DE8] text-white font-semibold hover:opacity-90 transition-all shrink-0 ml-3"
                        >
                            Upgrade
                        </button>
                    </div>
                )}
                {section === 'overview' && <CrmAnalytics overview workspaceId={workspaceId} onBrowse={() => setSection('leads')} onSelect={id => { setSelectedLeadId(id); setSection('scoring'); }} />}
                {section === 'analytics' && <CrmAnalytics />}
                {section === 'scoring' && <CrmScoring loading={detailsLoading[selectedLeadId]} loadError={detailErrors[selectedLeadId]} onRetry={() => fetchSelectedLeadData(selectedLeadId)} options={filterOptions} lead={leadsDetails[selectedLeadId]} onRecalculate={async id => { await fetchSelectedLeadData(id); await fetchLeadsList(); }} />}
                {section === 'history' && <CrmHistory onSelect={id => { setSelectedLeadId(id); setSection('scoring'); }} />}
                {section === 'reports' && <CrmReports workspaceId={workspaceId} />}
                {section === 'leads' && <>
                {/* Header */}
                <header className="h-12 sm:h-14 flex items-center justify-between px-3 sm:px-4 md:px-6 border-b border-white/[0.06] bg-[#0b111b] flex-shrink-0 gap-2 sm:gap-4">
                    <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                        <span className="text-sm sm:text-base md:text-lg font-bold text-white whitespace-nowrap">{upgraded ? 'CRM' : 'Leads'}</span>
                        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-300">
                            <span className="font-medium">
                                {leadLimit === -1 ? `${totalCount.toLocaleString()} Leads (Unlimited)` : `${totalCount.toLocaleString()} / ${leadLimit.toLocaleString()} Leads`}
                            </span>
                            <span className="text-[10px] uppercase font-bold text-violet-400 bg-violet-500/10 border border-violet-500/20 px-1.5 py-0.5 rounded">
                                {planName}
                            </span>
                            {lockedLeadsCount > 0 && (
                                <span
                                    onClick={() => setUpgradeModal({
                                        isOpen: true,
                                        title: "Unlock Waiting Leads",
                                        message: `You have ${lockedLeadsCount.toLocaleString()} incoming leads waiting. Upgrade your plan to unlock their contact details, numbers, and chats.`,
                                    })}
                                    className="text-[10px] font-medium text-zinc-300 bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] px-1.5 py-0.5 rounded flex items-center gap-1 cursor-pointer transition-colors"
                                    title={`${lockedLeadsCount.toLocaleString()} incoming leads waiting. Click to upgrade & unlock.`}
                                >
                                    <Lock size={10} className="text-zinc-400" />
                                    <span>+{lockedLeadsCount.toLocaleString()} Waiting</span>
                                </span>
                            )}
                            {hasLeadEnrichment && (
                                <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded flex items-center gap-1" title="Lead Enrichment Included">
                                    <Sparkles size={10} /> Enriched
                                </span>
                            )}
                        </div>
                    </div>

                    {!upgraded && <>
                    <div className="relative flex-1 max-w-[170px] sm:max-w-[240px] md:max-w-[280px] lg:max-w-[320px]">
                        <Search size={13} className="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                        <input
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            placeholder="Search leads..."
                            className="h-8 sm:h-9 pl-7 sm:pl-8 pr-3 w-full rounded-lg sm:rounded-xl bg-[#111827] border border-white/[0.06] text-xs sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-[#7C4DFF]/40 transition-all"
                        />
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            onClick={() => {
                                if (leadLimit !== -1 && totalCount >= leadLimit) {
                                    setUpgradeModal({
                                        isOpen: true,
                                        title: "Lead Limit Reached",
                                        message: `Your ${planName?.toUpperCase() || ''} plan includes ${leadLimit.toLocaleString()} leads. ${lockedLeadsCount > 0 ? `You also have ${lockedLeadsCount.toLocaleString()} new incoming leads waiting. ` : ''}Upgrade your plan to unlock and manage more leads.`,
                                    });
                                } else {
                                    setShowAddLeadModal(true);
                                }
                            }}
                            className={`flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 h-8 sm:h-9 rounded-lg sm:rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 whitespace-nowrap ${
                                leadLimit !== -1 && totalCount >= leadLimit
                                    ? 'bg-zinc-800 text-zinc-400 border border-amber-500/30 hover:border-amber-500/60 hover:text-amber-300'
                                    : 'bg-gradient-to-r from-[#7C4DFF] to-[#6A3DE8] text-white shadow-md sm:shadow-lg shadow-[#7C4DFF]/20 hover:opacity-90'
                            }`}
                        >
                            {leadLimit !== -1 && totalCount >= leadLimit ? (
                                <Lock size={13} className="shrink-0 text-amber-400" />
                            ) : (
                                <Plus size={13} className="shrink-0" />
                            )}
                            <span className="whitespace-nowrap">New Lead</span>
                        </button>
                    </div>
                    </>}
                </header>

                {lockedLeadsCount > 0 && (
                    <div className="flex items-center justify-between px-3 sm:px-4 py-2 bg-[#0c1017] border-b border-white/[0.08] text-xs text-zinc-300 shrink-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <Lock size={13} className="text-zinc-400 shrink-0" />
                            <p className="truncate text-xs text-zinc-300">
                                <span className="font-semibold text-white">Lead limit reached ({totalCount.toLocaleString()}/{leadLimit.toLocaleString()}):</span>{' '}
                                <span>You have <span className="font-semibold text-white">{lockedLeadsCount.toLocaleString()} new incoming leads</span> waiting. Upgrade your plan to unlock full details.</span>
                            </p>
                        </div>
                        <button
                            onClick={() => router.push('/billing/payment')}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C4DFF] hover:bg-[#6C3CE9] text-white text-xs font-medium transition-all shrink-0 ml-3 cursor-pointer whitespace-nowrap shadow-sm shadow-[#7C4DFF]/20 active:scale-95"
                        >
                            <span>Upgrade to Unlock</span>
                            <ArrowRight size={12} />
                        </button>
                    </div>
                )}

                {upgraded && <>
                <CrmControls onRefreshOptions={() => setOptionsRetry(v => v + 1)} workspaceId={workspaceId} filters={filters} onApply={values => { setSelectedFilter('all'); setFilters(values); }} options={filterOptions} selectedIds={selectedIds} search={debouncedSearch} quickFilter={selectedFilter} onClear={() => restoreFilters({})} onRestore={restoreFilters} />
                <div className="flex gap-2 px-3 py-2 overflow-x-auto bg-[#0b111b] border-b border-white/10 shrink-0">{FILTER_OPTIONS.map(({ id, label }) => <button key={id} className={`whitespace-nowrap rounded-lg text-xs px-3 py-2 ${selectedFilter === id ? 'bg-violet-500/20 text-violet-200' : 'text-zinc-400 hover:bg-white/5'}`} onClick={() => changeQuickFilter(id)}>{label}</button>)}</div>
                </>}
                {optionsError && <p role="alert" className="px-4 py-2 text-sm text-rose-300">{optionsError} <button onClick={() => setOptionsRetry(v => v + 1)}>Retry filter options</button></p>}
                {!upgraded && detailErrors[selectedLeadId] && <p role="alert" className="px-4 py-2 text-sm text-rose-300">{detailErrors[selectedLeadId]} <button disabled={detailsLoading[selectedLeadId]} onClick={() => fetchSelectedLeadData(selectedLeadId)}>Retry lead details</button></p>}
                {listError && <p role="alert" className="px-4 py-2 text-sm text-rose-300">{listError} <button disabled={loading} onClick={() => fetchLeadsList(failedListRequest?.currentOffset ?? 0, failedListRequest?.isAppend ?? false)}>Retry</button></p>}
                {/* CRM uses a full-width table; the original Leads route retains its panels. */}
                {followUpError && <p role="alert" className="px-4 py-2 text-sm text-rose-300">{followUpError}</p>}
                {upgraded ? <CrmLeadsTable
                    onAddFollowUp={addToFollowUp}
                    addingFollowUp={addingFollowUp}
                    title={selectedFilter !== 'all' ? (FILTER_OPTIONS.find(option => option.id === selectedFilter)?.label || 'Filtered Leads') : (Object.keys(cleanFilters(filters)).length || debouncedSearch.trim() ? 'Filtered Leads' : 'All Leads')}
                    searchTerm={searchTerm}
                    onSearchChange={setSearchTerm}
                    leads={displayedLeads}
                    loading={loading}
                    totalCount={totalCount}
                    offset={offset}
                    pageSize={LIMIT}
                    onPageChange={newOffset => fetchLeadsList(newOffset, false)}
                    hasMore={hasMore}
                    onLoadMore={() => fetchLeadsList(offset + LIMIT, false)}
                    selectedIds={selectedIds}
                    onToggleSelection={toggleSelection}
                    onSelect={id => { setSelectedLeadId(id); setSection('scoring'); }}
                /> : <div className="flex-1 flex overflow-hidden relative">
                    {/* 1. DESKTOP LAYOUT (xl: 1260px+) */}
                    <div className="hidden xl:flex flex-1 w-full overflow-hidden relative">
                        <LeadsPanel
                            leads={displayedLeads}
                            selected={selectedLead}
                            onSelect={l => handleSelectLead(l.id, l)}
                            show={true}
                            loading={loading}
                            offset={offset}
                            pageSize={LIMIT}
                            totalCount={totalCount}
                            hasMore={hasMore}
                            onLoadMore={() => fetchLeadsList(offset + LIMIT, true)}
                            leadsDetails={leadsDetails}
                            selectedFilter={selectedFilter}
                            onFilterChange={changeQuickFilter}
                            selectedIds={selectedIds}
                            onToggleSelection={toggleSelection}
                            upgraded={upgraded}
                        />
                        <div className="flex-1 flex overflow-hidden">
                            {detailsLoading[selectedLeadId] && !leadsDetails[selectedLeadId] ? (
                                <ChatSkeleton />
                            ) : (
                                <ChatSection
                                    lead={selectedLead}
                                    leadDetail={leadsDetails[selectedLeadId]}
                                    onBack={null}
                                    onOpenInInbox={handleOpenInInbox}
                                    onOpenTemplateModal={isWhatsAppTemplateChannel(selectedLead, leadsDetails[selectedLeadId]) ? () => {
                                        if (canSendWhatsAppTemplate(selectedLead, leadsDetails[selectedLeadId])) {
                                            setShowTemplateModal(true);
                                        }
                                    } : undefined}
                                    onToggleFavorite={handleToggleFavorite}
                                    onToggleOverview={() => setDesktopDrawerOpen(prev => !prev)}
                                />
                            )}
                            <div className="hidden min-[1601px]:flex flex-shrink-0">
                                <RightPanel
                                    key={selectedLeadId}
                                    lead={selectedLead}
                                    details={leadsDetails[selectedLeadId]}
                                    history={historyLogs[selectedLeadId]}
                                    loadingHistory={historyLoading === selectedLeadId}
                                />
                            </div>
                        </div>

                        {/* Slide-over Drawer for Lead Overview */}
                        <AnimatePresence>
                            {desktopDrawerOpen && (
                                <>
                                    <motion.div
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        exit={{ opacity: 0 }}
                                        transition={{ duration: 0.2 }}
                                        onClick={() => setDesktopDrawerOpen(false)}
                                        className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm min-[1601px]:hidden"
                                    />
                                    <motion.div
                                        initial={{ x: '100%' }}
                                        animate={{ x: 0 }}
                                        exit={{ x: '100%' }}
                                        transition={{ type: 'spring', damping: 25, stiffness: 250 }}
                                        className="fixed top-0 right-0 bottom-0 z-[90] w-[380px] max-w-[90vw] flex flex-col min-[1601px]:hidden shadow-2xl"
                                    >
                                        <RightPanel
                                    key={selectedLeadId}
                                            lead={selectedLead}
                                            details={leadsDetails[selectedLeadId]}
                                            history={historyLogs[selectedLeadId]}
                                            loadingHistory={historyLoading === selectedLeadId}
                                            onBackToChat={() => setDesktopDrawerOpen(false)}
                                            isDesktopDrawer={true}
                                        />
                                    </motion.div>
                                </>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* 2. RESPONSIVE TABLET & MOBILE LAYOUT (< 1280px / xl) */}
                    <div className="flex xl:hidden flex-1 flex-col w-full overflow-hidden">
                        <div className="flex-1 flex overflow-hidden">
                            {activeView === 'leads' && (
                                <LeadsPanel
                                    leads={displayedLeads}
                                    selected={selectedLead}
                                    onSelect={l => {
                                        if (l?.is_locked) {
                                            handleSelectLead(l.id, l);
                                        } else {
                                            handleSelectLead(l.id, l);
                                            setActiveView('chat');
                                        }
                                    }}
                                    show={true}
                                    loading={loading}
                                    offset={offset}
                                    pageSize={LIMIT}
                                    totalCount={totalCount}
                                    hasMore={hasMore}
                                    onLoadMore={() => fetchLeadsList(offset + LIMIT, true)}
                                    leadsDetails={leadsDetails}
                                    selectedFilter={selectedFilter}
                                    onFilterChange={changeQuickFilter}
                            selectedIds={selectedIds}
                            onToggleSelection={toggleSelection}
                            upgraded={upgraded}
                                />
                            )}

                            {activeView === 'chat' && (
                                detailsLoading[selectedLeadId] && !leadsDetails[selectedLeadId] ? (
                                    <ChatSkeleton />
                                ) : (
                                    <ChatSection
                                        lead={selectedLead}
                                        leadDetail={leadsDetails[selectedLeadId]}
                                        onBack={() => setActiveView('leads')}
                                        onOpenInInbox={handleOpenInInbox}
                                        onOpenTemplateModal={isWhatsAppTemplateChannel(selectedLead, leadsDetails[selectedLeadId]) ? () => {
                                            if (canSendWhatsAppTemplate(selectedLead, leadsDetails[selectedLeadId])) {
                                                setShowTemplateModal(true);
                                            }
                                        } : undefined}
                                        onToggleFavorite={handleToggleFavorite}
                                        onToggleOverview={() => setActiveView('overview')}
                                        isTabletView={true}
                                    />
                                )
                            )}

                            {activeView === 'overview' && (
                                <RightPanel
                                    key={selectedLeadId}
                                    lead={selectedLead}
                                    details={leadsDetails[selectedLeadId]}
                                    history={historyLogs[selectedLeadId]}
                                    loadingHistory={historyLoading === selectedLeadId}
                                    onBackToChat={() => setActiveView('chat')}
                                    isTabletView={true}
                                />
                            )}
                        </div>

                        {/* Tablet & Mobile Bottom Navigation Bar */}
                        <nav className="flex items-center justify-around bg-[#0b111b] border-t border-white/[0.06] px-4 py-2.5 flex-shrink-0 z-30">
                            <button
                                onClick={() => setActiveView('leads')}
                                className={`flex flex-col items-center gap-1 text-[11px] font-semibold transition-all px-4 py-1 rounded-xl ${activeView === 'leads' ? 'text-[#7C4DFF] bg-[#7C4DFF]/10' : 'text-zinc-500 hover:text-zinc-300'}`}
                            >
                                <Users size={18} />
                                <span>Leads</span>
                            </button>
                            <button
                                onClick={() => setActiveView('chat')}
                                className={`flex flex-col items-center gap-1 text-[11px] font-semibold transition-all px-4 py-1 rounded-xl ${activeView === 'chat' ? 'text-[#7C4DFF] bg-[#7C4DFF]/10' : 'text-zinc-500 hover:text-zinc-300'}`}
                            >
                                <MessageSquare size={18} />
                                <span>Conversation</span>
                            </button>
                            <button
                                onClick={() => setActiveView('overview')}
                                className={`flex flex-col items-center gap-1 text-[11px] font-semibold transition-all px-4 py-1 rounded-xl ${activeView === 'overview' ? 'text-[#7C4DFF] bg-[#7C4DFF]/10' : 'text-zinc-500 hover:text-zinc-300'}`}
                            >
                                <FileText size={18} />
                                <span>Overview</span>
                            </button>
                        </nav>
                    </div>
                </div>}
                </>}
            </div>

            {/* New Lead Modal popup */}
            {showAddLeadModal && (
                <AddLeadModal
                    isOpen={showAddLeadModal}
                    onClose={() => setShowAddLeadModal(false)}
                    onSuccess={handleLeadCreated}
                />
            )}

            {/* Send WhatsApp Template Modal popup for Leads Workspace */}
            {showTemplateModal && canSendWhatsAppTemplate(selectedLead, leadsDetails[selectedLeadId]) && (
                <SendTemplateModal
                    isOpen={showTemplateModal}
                    onClose={() => setShowTemplateModal(false)}
                    workspace={{ id: workspaceId }}
                    lead={selectedLead ? {
                        ...selectedLead,
                        phone: getDisplayPhone(selectedLead, leadsDetails[selectedLeadId])
                    } : null}
                    onSuccess={handleSendTemplateSuccess}
                />
            )}

            {/* Upgrade Prompt Modal */}
            <UpgradePromptModal
                isOpen={upgradeModal.isOpen}
                onClose={() => setUpgradeModal(prev => ({ ...prev, isOpen: false }))}
                title={upgradeModal.title}
                message={upgradeModal.message}
                currentPlan={planName}
                recommendedPlan={planName === 'free' ? 'Creator' : (planName === 'creator' ? 'Starter' : 'Growth')}
            />
        </div>
    );
}
