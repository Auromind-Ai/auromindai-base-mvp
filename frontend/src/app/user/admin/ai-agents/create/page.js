'use client';

import React, { useState, useEffect, useRef, Suspense, useMemo } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Plus,
  Trash2,
  Upload,
  Globe,
  FileText,
  Sparkles,
  Bot,
  RotateCcw,
  AlertCircle,
  Calendar,
  Mail,
  Loader2,
  CheckCircle2,
  X,
  Database,
  ChevronDown,
  Key,
  Eye,
  EyeOff,
  ExternalLink,
  Lock
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useWorkspaceEntitlements } from '@/hooks/useWorkspaceEntitlements';
import api from '@/lib/api';
import { validateBrainDocumentUpload } from '@/lib/fileValidation';

const STEPS = [
  { id: 1, label: 'Basic Info' },
  { id: 2, label: 'Channels' },
  { id: 3, label: 'AI Configuration' },
  { id: 4, label: 'Knowledge' },
  { id: 5, label: 'Review' },
];

const TONE_OPTIONS = [
  'Friendly & Professional',
  'Casual & Conversational',
  'Sales & Persuasive',
  'Empathetic & Supportive',
  'Concise & Direct',
  'Formal & Authoritative',
];

const AGENT_TYPES = [
  {
    id: 'sales_assistant',
    title: 'Sales Assistant',
    description: 'Answer questions, capture leads & close sales',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
        <path d="M3 6h18" />
        <path d="M16 10a4 4 0 0 1-8 0" />
      </svg>
    ),
  },
  {
    id: 'customer_support',
    title: 'Customer Support',
    description: 'Handle support queries and resolve issues',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
        <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
      </svg>
    ),
  },
  {
    id: 'lead_generation',
    title: 'Lead Generation',
    description: 'Collect information and qualify leads',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="10" />
        <path d="m16 12-4-4-4 4" />
        <path d="M12 16V8" />
      </svg>
    ),
  },
  {
    id: 'appointment_booker',
    title: 'Appointment Booker',
    description: 'Book meetings and manage schedules',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
        <line x1="16" x2="16" y1="2" y2="6" />
        <line x1="8" x2="8" y1="2" y2="6" />
        <line x1="3" x2="21" y1="10" y2="10" />
      </svg>
    ),
  },
  {
    id: 'custom_agent',
    title: 'Custom Agent',
    description: 'Create your own from scratch',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
      </svg>
    ),
  },
];

const DEFAULT_AI_CONFIG = {
  provider: 'groq',
  model: 'openai/gpt-oss-120b',
  temperature: 0.3,
  max_tokens: 1024,
  top_p: 1.0,
  frequency_penalty: 0.0,
  presence_penalty: 0.0,
  response_format: 'markdown',
  max_response_time: 'normal',
  stream_response: true,
  structured_output: false,
  function_calling: false,
  tone: 'Friendly & Professional',
  system_prompt: '',
  example_user_message: '',
};

/**
 * Reusable animated toggle switch matching the dark purple wizard theme.
 */
function WizardToggle({ checked, onClick, disabled = false, title, activeClass = 'bg-purple-600', size = 'md' }) {
  const isSmall = size === 'sm';
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`${isSmall ? 'w-9 h-5' : 'w-11 h-6'} rounded-full transition-colors relative p-0.5 shrink-0 ${
        disabled
          ? 'opacity-40 cursor-not-allowed bg-zinc-800'
          : checked
          ? `${activeClass} cursor-pointer shadow-[0_0_12px_rgba(147,51,234,0.45)]`
          : 'bg-zinc-700/90 hover:bg-zinc-600 cursor-pointer'
      }`}
    >
      <motion.div
        animate={{ x: checked ? (isSmall ? 16 : 20) : 0 }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
        className={`${isSmall ? 'w-4 h-4' : 'w-5 h-5'} rounded-full bg-white shadow-md`}
      />
    </button>
  );
}

/**
 * Reusable purple-filled range slider for AI generation parameters.
 */
function WizardRangeSlider({ value, min, max, step, onChange }) {
  const numericVal = Number(value) || 0;
  const pct = Math.max(0, Math.min(100, ((numericVal - min) / (max - min)) * 100));
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={onChange}
      style={{
        background: `linear-gradient(to right, #9333ea 0%, #a855f7 ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`,
      }}
      className="w-full h-1.5 rounded-full appearance-none cursor-pointer focus:outline-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-purple-400 [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(168,85,247,0.85)] [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-110 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-purple-400 [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow-[0_0_10px_rgba(168,85,247,0.85)]"
    />
  );
}

export default function CreateAgentWizard() {
  return (
    <Suspense fallback={
      <div className="flex-1 flex items-center justify-center min-h-0 h-full bg-[#060913] text-white/50 text-sm">
        <Loader2 size={24} className="animate-spin text-purple-500 mr-2" />
        <span>Loading wizard...</span>
      </div>
    }>
      <CreateAgentWizardContent />
    </Suspense>
  );
}

function CreateAgentWizardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams?.get('editId');
  const { workspaceId } = useAuth();
  const { allowedChannels, planName, isChannelAllowed } = useWorkspaceEntitlements(workspaceId);

  const [currentStep, setCurrentStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Form State
  const [formData, setFormData] = useState(() => ({
    // Step 1: Basic Info
    agent_type: 'sales_assistant',
    name: '',
    description: '',
    avatar_url: '',
    language: 'English (India)',
    tone_of_voice: 'Friendly & Professional',
    business_name: '',
    website_url: '',

    // Step 2: Channels (only WhatsApp, Instagram, and Twilio supported)
    channels_config: {},
    channel_settings: {
      auto_reply: true,
      sync_crm: true,
      channel_specific_tone: true,
      channel_tones: {
        whatsapp: 'Friendly & Professional',
        instagram: 'Casual & Conversational',
        twilio: 'Concise & Direct',
      },
    },

    // Step 3: AI Configuration
    ai_config: { ...DEFAULT_AI_CONFIG },

    // Step 4: Knowledge Base
    knowledge_config: {
      collection: `agent_${Math.random().toString(36).substring(2, 10)}`,
      files: [],
      website_urls: [],
      faqs: [],
      integrations: [],
      settings: {
        use_knowledge_base: true,
        web_search: false,
      },
    },
    enable_razorpay_links: false,
  }));

  // Providers & models metadata from backend
  const [providersData, setProvidersData] = useState([]);
  const [channelsData, setChannelsData] = useState([]);
  const [razorpayConnected, setRazorpayConnected] = useState(false);
  const [knowledgeTab, setKnowledgeTab] = useState('upload');
  const [newFaq, setNewFaq] = useState({ question: '', answer: '' });
  const [showAddFaqModal, setShowAddFaqModal] = useState(false);
  const [newWebsiteUrl, setNewWebsiteUrl] = useState('');
  const [isKnowledgeBusy, setIsKnowledgeBusy] = useState(false);
  const [knowledgeFeedback, setKnowledgeFeedback] = useState({ message: '', type: '' });
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const fileInputRef = useRef(null);
  const contentScrollRef = useRef(null);

  // Load models, channels metadata, and existing agent or draft on mount
  useEffect(() => {
    let isMounted = true;
    async function initWizard() {
      if (!workspaceId) return;
      try {
        const [modelsRes, channelsRes, agentOrDraftRes, razorpayRes] = await Promise.allSettled([
          api.getSupportedModels(workspaceId),
          api.getAgentChannelsStatus(workspaceId),
          editId ? api.getAgent(editId, workspaceId) : api.getAgentDraft(workspaceId),
          api.getRazorpayStatus(workspaceId),
        ]);

        if (!isMounted) return;

        if (razorpayRes.status === 'fulfilled') {
          setRazorpayConnected(Boolean(razorpayRes.value?.connected));
        } else {
          setRazorpayConnected(false);
        }

        // 1. Process Channels Metadata
        let chList = [];
        if (channelsRes.status === 'fulfilled' && channelsRes.value?.channels) {
          chList = channelsRes.value.channels;
          setChannelsData(chList);
        }

        // Helper to resolve channels config:
        // Rule: If connected, default to ON (enabled: true) unless user_disabled is explicitly true.
        // If not connected, MUST be OFF (enabled: false).
        const resolveChannelsConfig = (existingConfig = {}) => {
          const result = {};
          chList.forEach((c) => {
            if (!c.connected) {
              result[c.id] = { enabled: false };
            } else {
              // Channel is connected: default to ON (enabled: true)!
              const wasExplicitlyDisabled = existingConfig[c.id]?.user_disabled === true;
              result[c.id] = {
                ...existingConfig[c.id],
                enabled: !wasExplicitlyDisabled,
              };
            }
          });
          return result;
        };

        // 2. Process Providers & Models Metadata
        let selectedProvider = 'groq';
        let selectedModel = '';
        if (modelsRes.status === 'fulfilled' && modelsRes.value?.providers?.length > 0) {
          const provs = modelsRes.value.providers.filter(
            (p) => p.provider === 'google' || p.provider === 'groq'
          );
          setProvidersData(provs);
          const activeP = provs.find((p) => p.hasPlatformKey && p.models?.length > 0) || provs[0];
          selectedProvider = activeP?.provider || 'groq';
          const recM = activeP?.models?.find((m) => m.isRecommended) || activeP?.models?.[0];
          selectedModel = recM?.id || '';
        }

        // 3. Process Edit Mode (Existing Agent)
        if (editId && agentOrDraftRes.status === 'fulfilled' && agentOrDraftRes.value?.agent) {
          const a = agentOrDraftRes.value.agent;
          const resolvedChannels = resolveChannelsConfig(a.channels_config || {});

          setFormData({
            agent_type: a.agent_type || 'sales_assistant',
            name: a.name || '',
            description: a.description || '',
            avatar_url: a.avatar_url || '',
            language: a.language || 'English (India)',
            tone_of_voice: a.tone_of_voice || 'Friendly & Professional',
            business_name: a.business_name || '',
            website_url: a.website_url || '',
            channels_config: resolvedChannels,
            channel_settings: {
              auto_reply: true,
              sync_crm: true,
              channel_specific_tone: true,
              channel_tones: {
                whatsapp: 'Friendly & Professional',
                instagram: 'Casual & Conversational',
                twilio: 'Concise & Direct',
              },
              ...(a.channel_settings || {}),
            },
            ai_config: { ...DEFAULT_AI_CONFIG, ...(a.ai_config || {}) },
            knowledge_config: {
              collection: a.knowledge_config?.collection || `agent_${Math.random().toString(36).substring(2, 10)}`,
              files: a.knowledge_config?.files || [],
              website_urls: a.knowledge_config?.website_urls || [],
              faqs: a.knowledge_config?.faqs || [],
              integrations: a.knowledge_config?.integrations || [],
              settings: a.knowledge_config?.settings || {
                use_knowledge_base: true,
                web_search: false,
              },
            },
            enable_razorpay_links: Boolean(a.enable_razorpay_links),
          });
          return;
        }

        // 4. Process Create Mode (with Draft if exists)
        if (!editId && agentOrDraftRes.status === 'fulfilled' && agentOrDraftRes.value?.draft) {
          const draft = agentOrDraftRes.value.draft;
          const resolvedChannels = resolveChannelsConfig(draft.channels_config || {});

          setFormData((prev) => ({
            ...prev,
            ...draft,
            channels_config: resolvedChannels,
            channel_settings: {
              auto_reply: true,
              sync_crm: true,
              channel_specific_tone: true,
              channel_tones: {
                whatsapp: 'Friendly & Professional',
                instagram: 'Casual & Conversational',
                twilio: 'Concise & Direct',
              },
              ...(draft.channel_settings || {}),
            },
            enable_razorpay_links: Boolean(draft.enable_razorpay_links),
          }));
          return;
        }

        // 5. Fresh Create Mode (No Draft)
        if (!editId) {
          const resolvedChannels = resolveChannelsConfig({});
          setFormData((prev) => ({
            ...prev,
            channels_config: resolvedChannels,
            ai_config: {
              ...prev.ai_config,
              provider: selectedProvider || prev.ai_config.provider,
              model: selectedModel || prev.ai_config.model,
            },
          }));
        }
      } catch (err) {
        console.warn("Failed to initialize wizard metadata:", err);
      }
    }
    initWizard();
    return () => { isMounted = false; };
  }, [workspaceId, editId]);

  // Persist draft to backend on step transition
  const persistDraft = async (updatedData) => {
    if (!workspaceId || editId) return;
    try {
      await api.saveAgentDraft(updatedData, workspaceId);
    } catch (e) {
      console.warn("Draft auto-save warning:", e);
    }
  };

  // Validation per step
  const validateStep = (step) => {
    setErrorMessage('');
    if (step === 1) {
      if (!formData.name.trim()) {
        setErrorMessage('Agent name is required.');
        return false;
      }
      if (formData.name.trim().length < 2) {
        setErrorMessage('Agent name must be at least 2 characters.');
        return false;
      }
    }
    if (step === 2) {
      const anyEnabled = Object.entries(formData.channels_config).some(
        ([chId, cfg]) => {
          const backendChannel = channelsData.find((c) => c.id === chId);
          return (backendChannel ? backendChannel.connected : true) && cfg?.enabled;
        }
      );
      if (!anyEnabled) {
        setErrorMessage('Please select at least one channel for your agent.');
        return false;
      }
    }
    if (step === 3) {
      if (!formData.ai_config?.model) {
        setErrorMessage('The selected provider is currently not available. Please select an active provider or contact administrator.');
        return false;
      }
      if (!formData.ai_config?.system_prompt?.trim()) {
        setErrorMessage('Custom System Prompt is required. Please define how your AI agent should interact and operate.');
        return false;
      }
    }
    return true;
  };

  const scrollWizardTop = () => {
    contentScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNext = () => {
    if (!validateStep(currentStep)) return;
    persistDraft(formData);
    if (currentStep < 5) {
      setCurrentStep((prev) => prev + 1);
      scrollWizardTop();
    }
  };

  const handleBack = () => {
    setErrorMessage('');
    if (currentStep > 1) {
      setCurrentStep((prev) => prev - 1);
      scrollWizardTop();
    }
  };

  // Final Agent Creation or Update
  const handleCreateAgent = async () => {
    if (!validateStep(1)) {
      setCurrentStep(1);
      return;
    }
    if (!validateStep(2)) {
      setCurrentStep(2);
      return;
    }
    if (!validateStep(3)) {
      setCurrentStep(3);
      return;
    }
    try {
      setIsSubmitting(true);
      setErrorMessage('');
      const payload = {
        name: formData.name.trim(),
        description: formData.description,
        agent_type: formData.agent_type,
        avatar_url: formData.avatar_url,
        language: formData.language,
        tone_of_voice: formData.tone_of_voice,
        business_name: formData.business_name,
        website_url: formData.website_url,
        channels_config: formData.channels_config,
        channel_settings: formData.channel_settings,
        ai_config: formData.ai_config,
        knowledge_config: formData.knowledge_config,
        enable_razorpay_links: Boolean(formData.enable_razorpay_links),
        is_draft: false,
      };

      if (editId) {
        await api.updateAgent(editId, payload, workspaceId);
        router.push(`/ai-agents/test?agentId=${editId}`);
      } else {
        const res = await api.createAgent(payload, workspaceId);
        const newAgentId = res?.agent?.id;
        await api.clearAgentDraft(workspaceId).catch(() => {});
        if (newAgentId) {
          router.push(`/ai-agents/test?agentId=${newAgentId}`);
        } else {
          router.push('/ai-agents');
        }
      }
    } catch (err) {
      console.error("Agent creation/update failed:", err);
      setErrorMessage(
        err?.response?.data?.detail || err?.message || 'Failed to save AI agent. Please check required fields.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Helper for step jump from sidebar or Review
  const jumpToStep = (stepNumber) => {
    setErrorMessage('');
    setCurrentStep(stepNumber);
    scrollWizardTop();
  };

  // File Upload Handler (Direct Vector DB Chunking with Collection Tag)
  const handleFileUpload = async (e) => {
    const fileList = Array.from(e.target.files || []);
    if (!fileList.length) return;

    setIsKnowledgeBusy(true);
    setKnowledgeFeedback({ message: '', type: '' });

    const collectionTag = formData.knowledge_config.collection || `agent_${Math.random().toString(36).substring(2, 10)}`;

    for (const f of fileList) {
      const validation = validateBrainDocumentUpload(f);
      if (!validation.valid) {
        setKnowledgeFeedback({ message: `"${f.name}": ${validation.error}`, type: 'error' });
        continue;
      }
      const tempId = `file-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const newFileObj = {
        id: tempId,
        entry_id: null,
        name: f.name,
        size: `${(f.size / (1024 * 1024)).toFixed(1)} MB`,
        time: 'Indexing chunks...',
        status: 'Indexing',
      };

      setFormData((prev) => ({
        ...prev,
        knowledge_config: {
          ...prev.knowledge_config,
          collection: collectionTag,
          files: [...prev.knowledge_config.files, newFileObj],
        },
      }));

      try {
        if (workspaceId) {
          const res = await api.uploadDocument(f, workspaceId, collectionTag);
          const entryId = res?.entry_id || res?.id || tempId;
          setFormData((prev) => ({
            ...prev,
            knowledge_config: {
              ...prev.knowledge_config,
              files: prev.knowledge_config.files.map((item) =>
                item.id === tempId
                  ? { ...item, id: entryId, entry_id: entryId, status: 'Indexed', time: 'Indexed in Vector DB' }
                  : item
              ),
            },
          }));
          setKnowledgeFeedback({ message: `"${f.name}" indexed successfully into collection ${collectionTag}!`, type: 'success' });
        } else {
          setFormData((prev) => ({
            ...prev,
            knowledge_config: {
              ...prev.knowledge_config,
              files: prev.knowledge_config.files.map((item) =>
                item.id === tempId ? { ...item, status: 'Processed', time: 'Ready' } : item
              ),
            },
          }));
        }
      } catch (err) {
        console.error('File vector upload error:', err);
        const errDetail = err?.response?.data?.detail || err?.message || 'Failed to index file.';
        setKnowledgeFeedback({ message: `Error indexing "${f.name}": ${errDetail}`, type: 'error' });
        setFormData((prev) => ({
          ...prev,
          knowledge_config: {
            ...prev.knowledge_config,
            files: prev.knowledge_config.files.map((item) =>
              item.id === tempId ? { ...item, status: 'Error', time: 'Failed to index' } : item
            ),
          },
        }));
      }
    }

    setIsKnowledgeBusy(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Delete File Handler (Removes from Vector DB if entry exists)
  const handleDeleteFile = async (fileItem) => {
    const fileId = typeof fileItem === 'object' ? fileItem.id : fileItem;
    const entryId = typeof fileItem === 'object' ? (fileItem.entry_id || fileItem.id) : fileItem;

    setFormData((prev) => ({
      ...prev,
      knowledge_config: {
        ...prev.knowledge_config,
        files: prev.knowledge_config.files.filter((f) => f.id !== fileId),
      },
    }));

    if (workspaceId && entryId && !String(entryId).startsWith('file-') && !String(entryId).startsWith('local-')) {
      try {
        await api.deleteBrainEntry(entryId, workspaceId);
      } catch (e) {
        console.warn('Vector entry deletion notice:', e);
      }
    }
  };

  // Add FAQ Handler (Indexes into Vector DB under Agent Collection Tag)
  const handleAddFaq = async () => {
    if (!newFaq.question.trim() || !newFaq.answer.trim()) return;
    setIsKnowledgeBusy(true);
    setKnowledgeFeedback({ message: '', type: '' });

    const q = newFaq.question.trim();
    const a = newFaq.answer.trim();
    const collectionTag = formData.knowledge_config.collection || `agent_${Math.random().toString(36).substring(2, 10)}`;
    const tempId = `faq-${Date.now()}`;

    let entryId = null;
    if (workspaceId) {
      try {
        const res = await api.addTextKnowledge(
          `FAQ: ${q}`,
          `Question: ${q}\nAnswer: ${a}`,
          workspaceId,
          collectionTag
        );
        entryId = res?.entry_id || res?.id || null;
        setKnowledgeFeedback({ message: 'FAQ indexed into Vector DB collection!', type: 'success' });
      } catch (err) {
        console.warn('FAQ Vector indexing deferred:', err);
      }
    }

    const faqItem = {
      id: entryId || tempId,
      entry_id: entryId,
      question: q,
      answer: a,
    };

    setFormData((prev) => ({
      ...prev,
      knowledge_config: {
        ...prev.knowledge_config,
        collection: collectionTag,
        faqs: [...prev.knowledge_config.faqs, faqItem],
      },
    }));

    setNewFaq({ question: '', answer: '' });
    setShowAddFaqModal(false);
    setIsKnowledgeBusy(false);
  };

  // Delete FAQ Handler (Deletes from Vector DB if indexed)
  const handleDeleteFaq = async (faqItem) => {
    const faqId = typeof faqItem === 'object' ? faqItem.id : faqItem;
    const entryId = typeof faqItem === 'object' ? (faqItem.entry_id || faqItem.id) : faqItem;

    setFormData((prev) => ({
      ...prev,
      knowledge_config: {
        ...prev.knowledge_config,
        faqs: prev.knowledge_config.faqs.filter((f) => f.id !== faqId),
      },
    }));

    if (workspaceId && entryId && !String(entryId).startsWith('faq-')) {
      try {
        await api.deleteBrainEntry(entryId, workspaceId);
      } catch (e) {
        console.warn('FAQ vector deletion notice:', e);
      }
    }
  };

  // Add Website URL Handler (Syncs URL into Vector DB with Agent Collection Tag)
  const handleAddWebsiteUrl = async () => {
    if (!newWebsiteUrl.trim()) return;
    const url = newWebsiteUrl.trim();

    const currentUrls = (formData.knowledge_config.website_urls || []).map((u) =>
      typeof u === 'string' ? u : u.url
    );
    if (currentUrls.includes(url)) {
      setKnowledgeFeedback({ message: `"${url}" has already been added.`, type: 'error' });
      return;
    }

    setIsKnowledgeBusy(true);
    setKnowledgeFeedback({ message: '', type: '' });

    const collectionTag = formData.knowledge_config.collection || `agent_${Math.random().toString(36).substring(2, 10)}`;
    const tempId = `web-${Date.now()}`;
    const newFileEntry = {
      id: tempId,
      entry_id: null,
      name: url,
      size: 'Website link',
      time: 'Syncing & vectorizing...',
      status: 'Syncing',
    };

    setFormData((prev) => ({
      ...prev,
      knowledge_config: {
        ...prev.knowledge_config,
        collection: collectionTag,
        website_urls: [...(prev.knowledge_config.website_urls || []), url],
        files: [...prev.knowledge_config.files, newFileEntry],
      },
    }));

    try {
      if (workspaceId) {
        const res = await api.syncURL(url, workspaceId, collectionTag);
        const entryId = res?.entry_id || res?.id || tempId;
        setFormData((prev) => ({
          ...prev,
          knowledge_config: {
            ...prev.knowledge_config,
            files: prev.knowledge_config.files.map((item) =>
              item.id === tempId
                ? { ...item, id: entryId, entry_id: entryId, status: 'Synced', time: 'Indexed in Vector DB' }
                : item
            ),
          },
        }));
        setKnowledgeFeedback({ message: `"${url}" indexed into collection ${collectionTag}!`, type: 'success' });
      } else {
        setFormData((prev) => ({
          ...prev,
          knowledge_config: {
            ...prev.knowledge_config,
            files: prev.knowledge_config.files.map((item) =>
              item.id === tempId ? { ...item, status: 'Synced', time: 'Synced' } : item
            ),
          },
        }));
      }
      setNewWebsiteUrl('');
    } catch (err) {
      console.error('URL sync failed:', err);
      const errDetail = err?.response?.data?.detail || err?.message || 'Failed to sync URL.';
      setKnowledgeFeedback({ message: `Error syncing URL: ${errDetail}`, type: 'error' });
      setFormData((prev) => ({
        ...prev,
        knowledge_config: {
          ...prev.knowledge_config,
          files: prev.knowledge_config.files.map((item) =>
            item.id === tempId ? { ...item, status: 'Error', time: 'Failed to sync' } : item
          ),
        },
      }));
    } finally {
      setIsKnowledgeBusy(false);
    }
  };

  // Delete Website URL Handler
  const handleDeleteWebsiteUrl = async (urlToDelete, entryId) => {
    setFormData((prev) => ({
      ...prev,
      knowledge_config: {
        ...prev.knowledge_config,
        website_urls: (prev.knowledge_config.website_urls || []).filter((u) => {
          const uStr = typeof u === 'string' ? u : u.url;
          return uStr !== urlToDelete;
        }),
        files: (prev.knowledge_config.files || []).filter(
          (f) => f.name !== urlToDelete && f.id !== entryId && f.entry_id !== entryId
        ),
      },
    }));

    if (workspaceId && entryId && !String(entryId).startsWith('web-')) {
      try {
        await api.deleteBrainEntry(entryId, workspaceId);
      } catch (e) {
        console.warn('Vector entry deletion notice:', e);
      }
    }
    setKnowledgeFeedback({ message: `Removed "${urlToDelete}" from website links.`, type: 'success' });
  };

  // Synced website URLs list
  const websiteUrlsList = useMemo(() => {
    const rawUrls = formData.knowledge_config.website_urls || [];
    const files = formData.knowledge_config.files || [];

    const list = rawUrls.map((item, idx) => {
      const urlStr = typeof item === 'string' ? item : item.url || item.name;
      const matchingFile = files.find(
        (f) => f.name === urlStr || (f.size === 'Website link' && f.name === urlStr)
      );
      return {
        id: matchingFile?.id || `web-url-${idx}`,
        entry_id: matchingFile?.entry_id || matchingFile?.id || null,
        url: urlStr,
        status: matchingFile?.status || 'Synced',
        time: matchingFile?.time || 'Indexed in Vector DB',
      };
    });

    files.forEach((f) => {
      if ((f.size === 'Website link' || f.name?.startsWith('http://') || f.name?.startsWith('https://')) &&
          !list.some((l) => l.url === f.name)) {
        list.push({
          id: f.id,
          entry_id: f.entry_id || f.id,
          url: f.name,
          status: f.status || 'Synced',
          time: f.time || 'Indexed in Vector DB',
        });
      }
    });

    return list;
  }, [formData.knowledge_config.website_urls, formData.knowledge_config.files]);

  // Uploaded document files (exclude website link entries)
  const uploadedDocumentFiles = useMemo(() => {
    return (formData.knowledge_config.files || []).filter(
      (f) => f.size !== 'Website link' && !f.name?.startsWith('http://') && !f.name?.startsWith('https://')
    );
  }, [formData.knowledge_config.files]);

  // Reset AI Config
  const handleResetAIConfig = () => {
    setFormData((prev) => ({
      ...prev,
      ai_config: { ...DEFAULT_AI_CONFIG },
    }));
  };

  const progressPercent = currentStep * 20;

  return (
    <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden bg-[#050811] bg-[radial-gradient(ellipse_at_top,_rgba(124,58,237,0.14),_transparent_58%)] text-white p-2 sm:p-3 lg:p-4">
      {/* Main Framed Wizard Container */}
      <div className="w-full flex-1 min-h-0 flex flex-col rounded-2xl bg-[#090d1a]/95 border border-purple-500/20 shadow-[0_24px_80px_-24px_rgba(109,40,217,0.35)] overflow-hidden">
        {/* Wizard Top Header */}
        <header className="px-5 sm:px-7 py-4 border-b border-white/[0.07] bg-[#0b1020]/90 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-medium text-white tracking-tight">
              {editId ? 'Edit AI Agent' : 'Create AI Agent'}
            </h1>
            <p className="text-xs sm:text-sm text-white/50 mt-0.5 truncate">
              Set up your AI agent to handle conversations and grow your business.
            </p>
          </div>

          <Link
            href="/ai-agents"
            className="px-3.5 py-1.5 rounded-lg text-sm font-normal text-white/50 hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/10 transition-colors shrink-0"
          >
            Cancel
          </Link>
        </header>

        {/* Split Body: Vertical Stepper Sidebar + Right Content Pane */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          {/* Left Vertical Stepper Sidebar */}
          <aside className="w-full lg:w-[235px] xl:w-[250px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.07] bg-[#070a15]/85 p-3.5 lg:p-4 flex flex-col justify-between lg:min-h-0">
            {/* Step List */}
            <nav aria-label="Wizard steps" className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-visible lg:overflow-y-auto lg:min-h-0 no-scrollbar pb-1 lg:pb-0">
              {STEPS.map((s) => {
                const isPassed = currentStep > s.id;
                const isCurrent = currentStep === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => jumpToStep(s.id)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer shrink-0 lg:w-full ${
                      isCurrent
                        ? 'bg-gradient-to-b from-[#814AC8]/40 to-[#221253]/40 border border-white/20 text-white shadow-[0_6px_24px_-6px_rgba(147,51,234,0.48)]'
                        : isPassed
                        ? 'border border-transparent text-zinc-200 hover:bg-white/[0.04]'
                        : 'border border-transparent text-white/50 hover:text-zinc-200 hover:bg-white/[0.03]'
                    }`}
                  >
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium shrink-0 transition-all ${
                        isCurrent
                          ? 'bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-sm shadow-purple-500/50'
                          : isPassed
                          ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/30'
                          : 'bg-[#141a2e] text-white/50 border border-white/10'
                      }`}
                    >
                      {isPassed ? <Check size={12} strokeWidth={3} /> : s.id}
                    </div>
                    <span className={`text-sm whitespace-nowrap ${isCurrent ? 'font-medium text-white' : 'font-normal'}`}>
                      {s.label}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Bottom Step Progress Indicator */}
            <div className="pt-3 lg:pt-4 mt-2 lg:mt-4 border-t border-white/[0.06] shrink-0">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-white/50 font-normal">Step {currentStep} of 5</span>
                <span className="text-zinc-200 font-medium">{progressPercent}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <motion.div
                  initial={false}
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.3, ease: 'easeOut' }}
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 via-purple-500 to-fuchsia-500 shadow-[0_0_10px_rgba(168,85,247,0.6)]"
                />
              </div>
            </div>
          </aside>

          {/* Right Main Step Content + Bottom Navigation Footer */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#090d19]/60">
            <div
              ref={contentScrollRef}
              className="flex-1 min-h-0 p-5 sm:p-6 lg:p-7 overflow-y-auto custom-scrollbar space-y-5"
            >
              {/* Validation / API Error Banner */}
              {errorMessage && (
                <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-sm flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <AlertCircle size={16} className="shrink-0 text-red-400" />
                    <span>{errorMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorMessage('')}
                    className="text-red-400 hover:text-red-200 cursor-pointer shrink-0"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              <AnimatePresence mode="wait">
                {/* ============================================================ */}
                {/* STEP 1: BASIC INFORMATION */}
                {/* ============================================================ */}
                {currentStep === 1 && (
                  <motion.div
                    key="step1"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2 }}
                    className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
                  >
                    {/* Left Column: Agent Type */}
                    <div className="lg:col-span-5 space-y-3">
                      <h2 className="text-sm font-medium text-zinc-200 tracking-wide">Agent Type</h2>
                      <div className="space-y-2.5">
                        {AGENT_TYPES.map((type) => {
                          const isSelected = formData.agent_type === type.id;
                          return (
                            <button
                              key={type.id}
                              type="button"
                              onClick={() =>
                                setFormData((prev) => ({ ...prev, agent_type: type.id }))
                              }
                              className={`w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl text-left border transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-gradient-to-b from-[#814AC8]/40 to-[#221253]/40 border-white/20 shadow-[0_8px_24px_-8px_rgba(147,51,234,0.45)] ring-1 ring-[#814AC8]'
                                  : 'bg-[#0e1324]/85 border-white/[0.08] hover:border-white/20 hover:bg-[#13192e]'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div
                                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                                    isSelected
                                      ? 'bg-[#814AC8] text-white shadow-md shadow-[#814AC8]/50'
                                      : 'bg-white/[0.04] text-white/50 border border-white/[0.06]'
                                  }`}
                                >
                                  {type.icon}
                                </div>
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-white">{type.title}</div>
                                  <div className="text-xs text-white/50 mt-0.5 leading-snug">{type.description}</div>
                                </div>
                              </div>
                              {isSelected && (
                                <div className="w-5 h-5 rounded-full bg-[#814AC8] flex items-center justify-center text-white shrink-0 shadow-sm shadow-[#814AC8]/50">
                                  <Check size={12} strokeWidth={3} />
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Right Column: Basic Information Form */}
                    <div className="lg:col-span-7 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] p-5 space-y-4">
                      <h2 className="text-sm font-medium text-white pb-3 border-b border-white/[0.06]">
                        Basic Information
                      </h2>

                      {/* Agent Name */}
                      <div className="space-y-1.5">
                        <label className="text-sm font-normal text-zinc-300 flex items-center justify-between">
                          <span>Agent Name <span className="text-red-400">*</span></span>
                        </label>
                        <input
                          type="text"
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          placeholder="e.g. Sales Assistant"
                          className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 transition-all"
                        />
                      </div>

                      {/* Description */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-sm font-normal text-zinc-300">
                          <span>Description</span>
                          <span className="text-xs text-zinc-500">
                            {formData.description.length}/500
                          </span>
                        </div>
                        <textarea
                          rows={3}
                          maxLength={500}
                          value={formData.description}
                          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                          placeholder="Describe what this agent does..."
                          className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 transition-all resize-none"
                        />
                      </div>

                      {/* Profile Image */}
                      <div className="space-y-1.5">
                        <label className="text-sm font-normal text-zinc-300">Profile Image</label>
                        <div className="flex items-center gap-4 pt-0.5">
                          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-violet-600 to-purple-500 flex items-center justify-center text-white shadow-lg shadow-purple-900/35 overflow-hidden relative border border-purple-400/30 shrink-0">
                            {formData.avatar_url ? (
                              <img
                                src={formData.avatar_url}
                                alt="Agent Profile Preview"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Bot size={26} />
                            )}
                          </div>
                          <div>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              id="avatar-upload"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  const previewUrl = URL.createObjectURL(file);
                                  setFormData((prev) => ({ ...prev, avatar_url: previewUrl }));

                                  try {
                                    const res = await api.uploadFile(file, workspaceId);
                                    if (res?.url) {
                                      setFormData((prev) => ({ ...prev, avatar_url: res.url }));
                                    }
                                  } catch (err) {
                                    console.warn("Avatar upload warning, using local preview:", err);
                                  }
                                }
                              }}
                            />
                            <div className="flex items-center gap-2">
                              <label
                                htmlFor="avatar-upload"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-sm font-normal text-zinc-200 hover:text-white cursor-pointer transition-colors"
                              >
                                <Upload size={13} />
                                <span>{formData.avatar_url ? 'Change Image' : 'Upload Image'}</span>
                              </label>
                              {formData.avatar_url && (
                                <button
                                  type="button"
                                  onClick={() => setFormData((prev) => ({ ...prev, avatar_url: '' }))}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-red-500/20 border border-white/10 text-sm font-normal text-white/50 hover:text-red-400 transition-colors cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                  <span>Remove</span>
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-zinc-500 mt-1.5">
                              Recommended: 256x256 PNG or JPG
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Grid: Language & Tone */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="text-sm font-normal text-zinc-300">Primary Language</label>
                          <div className="relative">
                            <select
                              value={formData.language}
                              onChange={(e) => setFormData({ ...formData, language: e.target.value })}
                              className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 pr-9 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 transition-all appearance-none cursor-pointer"
                            >
                              <option value="English (India)" className="bg-[#13192e] text-white">English (India)</option>
                              <option value="English (US)" className="bg-[#13192e] text-white">English (US)</option>
                              <option value="English (UK)" className="bg-[#13192e] text-white">English (UK)</option>
                              <option value="Hindi" className="bg-[#13192e] text-white">Hindi</option>
                              <option value="Tamil" className="bg-[#13192e] text-white">Tamil</option>
                              <option value="Spanish" className="bg-[#13192e] text-white">Spanish</option>
                              <option value="German" className="bg-[#13192e] text-white">German</option>
                              <option value="French" className="bg-[#13192e] text-white">French</option>
                            </select>
                            <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 pointer-events-none" />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-sm font-normal text-zinc-300">Tone of Voice</label>
                          <div className="relative">
                            <select
                              value={formData.tone_of_voice}
                              onChange={(e) =>
                                setFormData({
                                  ...formData,
                                  tone_of_voice: e.target.value,
                                  ai_config: { ...formData.ai_config, tone: e.target.value },
                                })
                              }
                              className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 pr-9 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 transition-all appearance-none cursor-pointer"
                            >
                              {TONE_OPTIONS.map((t) => (
                                <option key={t} value={t} className="bg-[#13192e] text-white">
                                  {t}
                                </option>
                              ))}
                            </select>
                            <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 pointer-events-none" />
                          </div>
                        </div>
                      </div>

                      {/* Grid: Business Name & Website */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="text-sm font-normal text-zinc-300">Business Name</label>
                          <input
                            type="text"
                            value={formData.business_name}
                            onChange={(e) => setFormData({ ...formData, business_name: e.target.value })}
                            placeholder="e.g. Acme Corp"
                            className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 transition-all"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-sm font-normal text-zinc-300">Website (Optional)</label>
                          <input
                            type="url"
                            value={formData.website_url}
                            onChange={(e) => setFormData({ ...formData, website_url: e.target.value })}
                            placeholder="https://www.example.com"
                            className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 transition-all"
                          />
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}

                {/* ============================================================ */}
                {/* STEP 2: SELECT CHANNELS */}
                {/* ============================================================ */}
                {currentStep === 2 && (
                  <motion.div
                    key="step2"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-5"
                  >
                    <div>
                      <h2 className="text-base font-medium text-white tracking-tight">Select Channels</h2>
                      <p className="text-sm text-white/50 mt-0.5">
                        Choose the channels where your agent will be active.
                      </p>
                    </div>

                    {/* Channels 3-column Grid (WhatsApp, Instagram, Twilio) */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {[
                        {
                          id: 'whatsapp',
                          name: 'WhatsApp Business',
                          description: 'Connect your WhatsApp Business account',
                          iconBg: 'bg-emerald-500',
                          icon: (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                            </svg>
                          ),
                        },
                        {
                          id: 'instagram',
                          name: 'Instagram',
                          description: 'Connect your Instagram Business account',
                          iconBg: 'bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600',
                          icon: (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                              <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                              <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
                            </svg>
                          ),
                        },
                        {
                          id: 'twilio',
                          name: 'Twilio SMS',
                          description: 'Connect Twilio for SMS & phone messaging',
                          iconBg: 'bg-red-500',
                          icon: (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                            </svg>
                          ),
                        },
                      ].map((channel) => {
                        const backendChannel = channelsData.find((c) => c.id === channel.id);
                        const isAllowedByPlan = isChannelAllowed(channel.id);
                        const isConnected = isAllowedByPlan && Boolean(backendChannel?.connected);
                        const isEnabled = isAllowedByPlan && isConnected && (
                          formData.channels_config[channel.id]?.enabled !== undefined
                            ? Boolean(formData.channels_config[channel.id]?.enabled)
                            : true
                        );

                        return (
                          <div
                            key={channel.id}
                            className={`p-4 rounded-2xl bg-[#0e1324]/90 border transition-all flex flex-col justify-between gap-4 ${
                              !isAllowedByPlan
                                ? 'opacity-75 border-amber-500/20'
                                : isEnabled
                                ? 'border-purple-500/35 shadow-[0_8px_24px_-12px_rgba(147,51,234,0.3)]'
                                : 'border-white/[0.08] hover:border-white/15'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <div
                                className={`w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0 shadow-md ${channel.iconBg}`}
                              >
                                {channel.icon}
                              </div>
                              <div className="flex-1 min-w-0">
                                <h3 className="text-sm font-medium text-white">{channel.name}</h3>
                                <p className="text-xs text-white/50 mt-0.5 line-clamp-2 leading-snug">{channel.description}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-2.5">
                                  {!isAllowedByPlan ? (
                                    <span className="inline-flex items-center gap-1 text-xs font-normal px-2 py-0.5 rounded-full border bg-amber-500/10 text-amber-400 border-amber-500/20">
                                      <Lock size={10} />
                                      <span>Not in {planName} plan</span>
                                    </span>
                                  ) : (
                                    <span
                                      className={`inline-flex items-center gap-1.5 text-xs font-normal px-2 py-0.5 rounded-full border ${
                                        isConnected
                                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                          : 'bg-zinc-500/10 text-white/50 border-zinc-500/20'
                                      }`}
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full ${
                                          isConnected ? 'bg-emerald-400' : 'bg-zinc-500'
                                        }`}
                                      />
                                      <span>{isConnected ? 'Connected' : 'Not Connected'}</span>
                                    </span>
                                  )}
                                  {!isAllowedByPlan ? (
                                    <button
                                      type="button"
                                      onClick={() => router.push('/billing/payment')}
                                      className="text-xs text-amber-400 hover:text-amber-300 font-medium underline cursor-pointer"
                                    >
                                      Upgrade →
                                    </button>
                                  ) : !isConnected && (
                                    <button
                                      type="button"
                                      onClick={() => router.push('/user/admin/channels')}
                                      className="text-xs text-purple-400 hover:text-purple-300 font-normal underline cursor-pointer"
                                    >
                                      Connect →
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Toggle Switch */}
                            <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
                              <span className="text-xs text-white/50 font-normal">Enable on Agent</span>
                              <WizardToggle
                                checked={isEnabled}
                                disabled={!isAllowedByPlan}
                                onClick={() => {
                                  if (!isAllowedByPlan) {
                                    setErrorMessage(`${channel.name} channel is not included in your ${planName?.toUpperCase()} plan. Please upgrade your plan.`);
                                    return;
                                  }
                                  if (!isConnected) {
                                    setErrorMessage(`Please connect ${channel.name} in Growth > Channels before enabling it.`);
                                    return;
                                  }
                                  setErrorMessage('');
                                  setFormData((prev) => {
                                    const currentEnabled = isEnabled;
                                    const nextEnabled = !currentEnabled;
                                    return {
                                      ...prev,
                                      channels_config: {
                                        ...prev.channels_config,
                                        [channel.id]: {
                                          ...prev.channels_config[channel.id],
                                          enabled: nextEnabled,
                                          user_disabled: !nextEnabled,
                                        },
                                      },
                                    };
                                  });
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Channel Settings Section */}
                    <div className="rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] p-5 space-y-4">
                      <h3 className="text-xs font-medium text-zinc-300 tracking-wider uppercase">
                        Channel Settings
                      </h3>

                      <div className="space-y-3.5">
                        {[
                          {
                            key: 'auto_reply',
                            title: 'Auto reply on all channels',
                            description: 'Automatically respond to new messages as soon as they arrive on WhatsApp, Instagram, and Twilio.',
                          },
                          {
                            key: 'sync_crm',
                            title: 'Sync all conversations to CRM',
                            description: 'Save all customer inquiries, messages, and captured leads directly into CRM.',
                          },
                          {
                            key: 'channel_specific_tone',
                            title: 'Use channel specific tone',
                            description: 'Customize different tone presets individually for WhatsApp, Instagram, and Twilio.',
                          },
                        ].map((setting) => {
                          const isChecked = Boolean(formData.channel_settings[setting.key]);
                          return (
                            <div key={setting.key} className="flex items-center justify-between gap-4 py-0.5">
                              <div>
                                <div className="text-sm font-medium text-white">{setting.title}</div>
                                <div className="text-xs text-white/50 mt-0.5">{setting.description}</div>
                              </div>
                              <WizardToggle
                                checked={isChecked}
                                onClick={() => {
                                  setFormData((prev) => ({
                                    ...prev,
                                    channel_settings: {
                                      ...prev.channel_settings,
                                      [setting.key]: !isChecked,
                                    },
                                  }));
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>

                      {/* Per-Channel Tone Selection Accordion (visible when channel_specific_tone is true) */}
                      <AnimatePresence>
                        {formData.channel_settings?.channel_specific_tone && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden pt-3 border-t border-white/[0.06]"
                          >
                            <div className="p-4 rounded-xl bg-[#12182d]/90 border border-purple-500/25 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-medium text-purple-300 uppercase tracking-wider">
                                  Channel Tone Customization
                                </span>
                                <span className="text-xs text-white/50">
                                  Customizes the agent&apos;s communication tone per channel
                                </span>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-0.5">
                                {[
                                  { id: 'whatsapp', label: 'WhatsApp Tone', dot: 'bg-emerald-500', fallback: 'Friendly & Professional' },
                                  { id: 'instagram', label: 'Instagram Tone', dot: 'bg-pink-500', fallback: 'Casual & Conversational' },
                                  { id: 'twilio', label: 'Twilio SMS Tone', dot: 'bg-red-500', fallback: 'Concise & Direct' },
                                ].map((ch) => (
                                  <div key={ch.id} className="space-y-1.5">
                                    <label className="text-xs font-normal text-zinc-300 flex items-center gap-1.5">
                                      <span className={`w-2 h-2 rounded-full ${ch.dot}`} />
                                      {ch.label}
                                    </label>
                                    <div className="relative">
                                      <select
                                        value={formData.channel_settings?.channel_tones?.[ch.id] || ch.fallback}
                                        onChange={(e) =>
                                          setFormData((prev) => ({
                                            ...prev,
                                            channel_settings: {
                                              ...prev.channel_settings,
                                              channel_tones: {
                                                ...prev.channel_settings.channel_tones,
                                                [ch.id]: e.target.value,
                                              },
                                            },
                                          }))
                                        }
                                        className="w-full h-9 px-3 pr-8 rounded-xl bg-[#0b1020] border border-white/10 text-sm text-white focus:outline-none focus:border-purple-500/60 transition-colors appearance-none cursor-pointer"
                                      >
                                        {TONE_OPTIONS.map((t) => (
                                          <option key={t} value={t} className="bg-[#0b1020] text-white">
                                            {t}
                                          </option>
                                        ))}
                                      </select>
                                      <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/50 pointer-events-none" />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}

                {/* ============================================================ */}
                {/* STEP 3: AI CONFIGURATION */}
                {/* ============================================================ */}
                {currentStep === 3 && (
                  <motion.div
                    key="step3"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-medium text-white tracking-tight">AI Model Configuration</h2>
                        <p className="text-sm text-white/50 mt-0.5">
                          Choose the AI model and fine-tune parameters for your agent.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetAIConfig}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 text-sm font-normal text-zinc-300 hover:text-white transition-colors cursor-pointer"
                      >
                        <RotateCcw size={12} />
                        <span>Reset to Default</span>
                      </button>
                    </div>

                    {/* Model Provider Chips & Model Selector */}
                    {(() => {
                      const defaultProvidersList = [
                        { provider: 'google', displayName: 'Google', hasPlatformKey: false, models: [] },
                        { provider: 'groq', displayName: 'Groq', hasPlatformKey: false, models: [] },
                      ];
                      const activeProvidersList = (providersData.length > 0 ? providersData : defaultProvidersList)
                        .filter((p) => p.provider === 'google' || p.provider === 'groq');
                      const currentProviderObj = activeProvidersList.find((p) => p.provider === formData.ai_config.provider) || activeProvidersList[0];
                      const availableModels = currentProviderObj?.models || [];
                      const isAvailable = Boolean(currentProviderObj?.hasPlatformKey && availableModels.length > 0);
                      const currentModelObj = availableModels.find((m) => m.id === formData.ai_config.model) || availableModels[0] || {
                        id: formData.ai_config.model || '',
                        name: formData.ai_config.model || (isAvailable ? 'No model selected' : 'Not available'),
                        description: isAvailable
                          ? 'AI model configured for this agent.'
                          : 'This provider is currently unavailable. Please contact administrator.',
                        contextWindow: 128000,
                        maxTokensLimit: 4096,
                        supportsTools: true,
                        supportsStructuredOutput: true,
                        isRecommended: false
                      };

                      return (
                        <div className="space-y-4">
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between">
                              <label className="text-sm font-normal text-zinc-300">Model Provider</label>
                              <span className="text-xs text-white/50">
                                {activeProvidersList.length} providers available
                              </span>
                            </div>

                            {/* Provider Chips */}
                            <div className="flex flex-wrap gap-2.5">
                              {activeProvidersList.map((p) => {
                                const isSelected = formData.ai_config.provider === p.provider;
                                const hasLiveModels = Boolean(p.hasPlatformKey && p.models && p.models.length > 0);
                                return (
                                  <button
                                    key={p.provider}
                                    type="button"
                                    onClick={() => {
                                      const fallback = p.models?.[0]?.id || '';
                                      setFormData((prev) => ({
                                        ...prev,
                                        ai_config: { ...prev.ai_config, provider: p.provider, model: fallback },
                                      }));
                                    }}
                                    className={`px-4 py-2 rounded-xl text-sm font-medium transition-all border cursor-pointer flex items-center gap-2 ${
                                      isSelected
                                        ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white border-purple-400/60 shadow-lg shadow-purple-900/35'
                                        : 'bg-[#12182d] text-white/50 border-white/10 hover:text-white hover:border-white/20'
                                    }`}
                                  >
                                    <span>{p.displayName || p.provider}</span>
                                    {hasLiveModels ? (
                                      <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400/50" title="Available on platform" />
                                    ) : (
                                      <span className="w-2 h-2 rounded-full bg-rose-400/80" title="Not available - contact administrator" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Status Banner when Provider is NOT configured on platform */}
                            {!isAvailable && (
                              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-sm text-amber-200 flex items-start gap-3">
                                <AlertCircle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                                <div className="space-y-1">
                                  <div className="font-medium text-amber-300">
                                    {currentProviderObj?.displayName} is currently not available
                                  </div>
                                  <p className="text-xs text-amber-200/80 leading-relaxed">
                                    This provider is currently unavailable. Please contact administrator or select an active provider above.
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Model Selection & Description Box */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <label className="text-sm font-normal text-zinc-300">Model</label>
                                {isAvailable && currentModelObj.isRecommended && (
                                  <span className="text-xs text-emerald-400 font-normal">✓ Recommended</span>
                                )}
                              </div>

                              {isAvailable ? (
                                <div className="relative">
                                  <select
                                    value={formData.ai_config.model}
                                    onChange={(e) => {
                                      const selectedId = e.target.value;
                                      const modelObj = availableModels.find((m) => m.id === selectedId);
                                      setFormData({
                                        ...formData,
                                        ai_config: {
                                          ...formData.ai_config,
                                          model: selectedId,
                                          max_tokens: Math.min(formData.ai_config.max_tokens, modelObj?.maxTokensLimit || 4096)
                                        },
                                      });
                                    }}
                                    className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 pr-9 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 cursor-pointer appearance-none"
                                  >
                                    {availableModels.map((m) => (
                                      <option key={m.id} value={m.id} className="bg-[#13192e] text-white">
                                        {m.name || m.id} {m.isRecommended ? '— Recommended' : ''}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 pointer-events-none" />
                                </div>
                              ) : (
                                <div className="p-2.5 rounded-xl bg-[#13192e]/60 border border-dashed border-zinc-700 text-white/50 text-sm flex items-center justify-between">
                                  <span className="italic">Not available — Contact administrator</span>
                                  <span className="text-xs px-2 py-0.5 rounded bg-zinc-800 text-white/50">Disabled</span>
                                </div>
                              )}
                            </div>

                            <div className="p-3.5 rounded-xl bg-[#12182d] border border-white/[0.08] flex flex-col justify-center">
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-xs font-medium text-purple-300">Model Description</span>
                                <span className="text-xs text-white/50 capitalize">{currentProviderObj?.displayName || formData.ai_config.provider}</span>
                              </div>
                              <p className="text-xs text-white/50 leading-relaxed">
                                {isAvailable
                                  ? (currentModelObj.description || 'Configured AI model for reasoning, conversation, and knowledge retrieval.')
                                  : 'This provider is currently unavailable. Please contact administrator.'}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Generation Parameters */}
                    <div className="rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-medium text-zinc-200 tracking-wider uppercase">
                          Generation Parameters
                        </h3>
                        <span className="text-xs text-white/50 bg-white/[0.04] px-2.5 py-0.5 rounded-full border border-white/[0.06]">
                          Fine-tune AI responses
                        </span>
                      </div>

                      <div className="space-y-4">
                        {/* Temperature */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-sm font-normal">
                            <div className="flex items-center gap-2">
                              <span className="text-zinc-200">Temperature</span>
                              <span className="text-xs bg-purple-500/15 text-purple-300 border border-purple-500/30 px-2 py-0.5 rounded-md font-normal">
                                Recommended: 0.3
                              </span>
                            </div>
                            <span className="text-purple-300 font-medium tabular-nums">{formData.ai_config.temperature}</span>
                          </div>
                          <WizardRangeSlider
                            min={0.0}
                            max={1.0}
                            step={0.05}
                            value={formData.ai_config.temperature}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                ai_config: { ...formData.ai_config, temperature: parseFloat(e.target.value) },
                              })
                            }
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/50">
                            <span>↓ Decrease (0.0): Strict, factual & deterministic</span>
                            <span>↑ Increase (1.0): Creative & varied (higher hallucination risk)</span>
                          </div>
                        </div>

                        {/* Max Tokens */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-sm font-normal">
                            <div className="flex items-center gap-2">
                              <span className="text-zinc-200">Max Tokens</span>
                              <span className="text-xs bg-white/[0.06] text-white/50 border border-white/[0.08] px-2 py-0.5 rounded-md font-normal">
                                Default: 1024
                              </span>
                            </div>
                            <span className="text-purple-300 font-medium tabular-nums">{formData.ai_config.max_tokens}</span>
                          </div>
                          <WizardRangeSlider
                            min={128}
                            max={4096}
                            step={64}
                            value={formData.ai_config.max_tokens}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                ai_config: { ...formData.ai_config, max_tokens: parseInt(e.target.value, 10) },
                              })
                            }
                          />
                          <div className="text-xs text-zinc-500">
                            Maximum length of the response (128 - 4,096 tokens)
                          </div>
                        </div>

                        {/* Top P, Frequency & Presence Penalty */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                          {/* Top P */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[13px]">
                              <div className="flex items-center gap-1.5">
                                <span className="text-zinc-300 font-normal">Top P</span>
                                <span className="text-[11px] bg-purple-500/15 text-purple-300 border border-purple-500/30 px-1.5 py-0.5 rounded font-normal">
                                  Rec: 1.0
                                </span>
                              </div>
                              <span className="text-purple-300 tabular-nums">{formData.ai_config.top_p}</span>
                            </div>
                            <input
                              type="number"
                              step={0.05}
                              min={0.1}
                              max={1.0}
                              value={Number.isNaN(formData.ai_config.top_p) ? '' : formData.ai_config.top_p}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                setFormData({
                                  ...formData,
                                  ai_config: { ...formData.ai_config, top_p: Number.isNaN(parsed) ? 1.0 : parsed },
                                });
                              }}
                              className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3 py-1.5 text-sm text-white focus:outline-none focus:border-purple-500/60"
                            />
                            <p className="text-xs text-white/50 leading-snug">
                              <span className="text-zinc-300">↓ Decrease:</span> Focused vocabulary<br />
                              <span className="text-zinc-300">↑ Increase:</span> Broader word pool
                            </p>
                          </div>

                          {/* Frequency Penalty */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[13px]">
                              <div className="flex items-center gap-1.5">
                                <span className="text-zinc-300 font-normal">Frequency Penalty</span>
                                <span className="text-[11px] bg-purple-500/15 text-purple-300 border border-purple-500/30 px-1.5 py-0.5 rounded font-normal">
                                  Rec: 0.0
                                </span>
                              </div>
                              <span className="text-purple-300 tabular-nums">{formData.ai_config.frequency_penalty}</span>
                            </div>
                            <input
                              type="number"
                              step={0.1}
                              min={-2.0}
                              max={2.0}
                              value={Number.isNaN(formData.ai_config.frequency_penalty) ? '' : formData.ai_config.frequency_penalty}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                setFormData({
                                  ...formData,
                                  ai_config: { ...formData.ai_config, frequency_penalty: Number.isNaN(parsed) ? 0.0 : parsed },
                                });
                              }}
                              className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3 py-1.5 text-sm text-white focus:outline-none focus:border-purple-500/60"
                            />
                            <p className="text-xs text-white/50 leading-snug">
                              <span className="text-zinc-300">↑ Increase:</span> Reduces word repetition<br />
                              <span className="text-zinc-300">↓ Decrease:</span> Allows repetition
                            </p>
                          </div>

                          {/* Presence Penalty */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[13px]">
                              <div className="flex items-center gap-1.5">
                                <span className="text-zinc-300 font-normal">Presence Penalty</span>
                                <span className="text-[11px] bg-purple-500/15 text-purple-300 border border-purple-500/30 px-1.5 py-0.5 rounded font-normal">
                                  Rec: 0.0
                                </span>
                              </div>
                              <span className="text-purple-300 tabular-nums">{formData.ai_config.presence_penalty}</span>
                            </div>
                            <input
                              type="number"
                              step={0.1}
                              min={-2.0}
                              max={2.0}
                              value={Number.isNaN(formData.ai_config.presence_penalty) ? '' : formData.ai_config.presence_penalty}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                setFormData({
                                  ...formData,
                                  ai_config: { ...formData.ai_config, presence_penalty: Number.isNaN(parsed) ? 0.0 : parsed },
                                });
                              }}
                              className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3 py-1.5 text-sm text-white focus:outline-none focus:border-purple-500/60"
                            />
                            <p className="text-xs text-white/50 leading-snug">
                              <span className="text-white/70">↑ Increase:</span> Introduces new topics<br />
                              <span className="text-white/70">↓ Decrease:</span> Stays on current topic
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Response Settings */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-sm font-normal text-zinc-300">Response Format</label>
                        <div className="relative">
                          <select
                            value={formData.ai_config.response_format}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                ai_config: { ...formData.ai_config, response_format: e.target.value },
                              })
                            }
                            className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 pr-9 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500/60 appearance-none cursor-pointer"
                          >
                            <option value="markdown" className="bg-[#13192e] text-white">Markdown (Rich text)</option>
                            <option value="plain_text" className="bg-[#13192e] text-white">Plain text</option>
                            <option value="json" className="bg-[#13192e] text-white">Structured JSON</option>
                          </select>
                          <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 pointer-events-none" />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-sm font-normal text-zinc-300">Max Response Time</label>
                        <div className="relative">
                          <select
                            value={formData.ai_config.max_response_time}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                ai_config: { ...formData.ai_config, max_response_time: e.target.value },
                              })
                            }
                            className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 pr-9 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500/60 appearance-none cursor-pointer"
                          >
                            <option value="normal" className="bg-[#13192e] text-white">Normal (5–10 seconds)</option>
                            <option value="fast" className="bg-[#13192e] text-white">Fast (&lt;5 seconds)</option>
                            <option value="relaxed" className="bg-[#13192e] text-white">Relaxed (10–30 seconds)</option>
                          </select>
                          <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 pointer-events-none" />
                        </div>
                      </div>
                    </div>

                    {/* System Prompt Customizer (Required) */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-sm font-normal text-zinc-300">
                          Custom System Prompt <span className="text-purple-400 font-medium">* (Required)</span>
                        </label>
                        <span className="text-xs text-zinc-500">
                          {formData.ai_config.system_prompt?.length || 0} characters
                        </span>
                      </div>
                      <textarea
                        rows={4}
                        value={formData.ai_config.system_prompt}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            ai_config: { ...formData.ai_config, system_prompt: e.target.value },
                          })
                        }
                        placeholder={`You are ${formData.name || 'a helpful AI assistant'}, representing ${formData.business_name || 'our company'}. Respond politely and accurately...`}
                        className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/60 focus:ring-2 focus:ring-purple-500/15 resize-y leading-relaxed"
                      />
                      <div className="text-xs text-zinc-500">
                        Define greeting style, qualification questions, and escalation policies.
                      </div>
                    </div>

                    {/* Razorpay Payment Links Tooling Toggle */}
                    <div className="p-4 rounded-xl bg-[#0e1324]/90 border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-white">
                            Allow AI to send Razorpay Payment Links
                          </span>
                          {!razorpayConnected && (
                            <span
                              title="Connect Razorpay in Channels first"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-normal bg-amber-500/15 text-amber-300 border border-amber-500/30"
                            >
                              <Lock size={10} /> Connect Razorpay first
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-white/50">
                          {razorpayConnected
                            ? 'When enabled, the AI can generate payment links using your connected Razorpay account for verified KB/prompt prices.'
                            : 'Connect your Razorpay keys in Channels → Integrations first to enable AI payment link generation.'}
                        </p>
                        {!razorpayConnected && (
                          <Link
                            href="/user/admin/channels"
                            className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 font-normal"
                          >
                            Go to Channels <ExternalLink size={11} />
                          </Link>
                        )}
                      </div>

                      <WizardToggle
                        size="sm"
                        activeClass="bg-sky-500"
                        disabled={!razorpayConnected}
                        checked={razorpayConnected && formData.enable_razorpay_links}
                        title={!razorpayConnected ? 'Connect Razorpay in Settings/Channels first' : 'Toggle AI Razorpay payment links'}
                        onClick={() => {
                          if (!razorpayConnected) return;
                          setFormData((prev) => ({
                            ...prev,
                            enable_razorpay_links: !prev.enable_razorpay_links,
                          }));
                        }}
                      />
                    </div>
                  </motion.div>
                )}

                {/* ============================================================ */}
                {/* STEP 4: KNOWLEDGE BASE */}
                {/* ============================================================ */}
                {currentStep === 4 && (
                  <motion.div
                    key="step4"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-5"
                  >
                    {/* Top Header Card with Global Toggles */}
                    <div className="p-4 sm:p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/25 flex items-center justify-center text-purple-400 shrink-0">
                          <Database size={17} />
                        </div>
                        <div>
                          <h2 className="text-base font-medium text-white tracking-tight">Knowledge Base</h2>
                          <p className="text-xs text-white/50">
                            Equip your agent with company documents, live website data, and custom answers.
                          </p>
                        </div>
                      </div>

                      {/* Global Knowledge Toggles */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#13192e] border border-white/[0.07]">
                          <span className="text-xs font-normal text-zinc-200">Use Knowledge Base</span>
                          <WizardToggle
                            size="sm"
                            checked={formData.knowledge_config.settings.use_knowledge_base}
                            onClick={() => {
                              const isChecked = formData.knowledge_config.settings.use_knowledge_base;
                              setFormData((prev) => ({
                                ...prev,
                                knowledge_config: {
                                  ...prev.knowledge_config,
                                  settings: {
                                    ...prev.knowledge_config.settings,
                                    use_knowledge_base: !isChecked,
                                  },
                                },
                              }));
                            }}
                          />
                        </div>

                        <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#13192e] border border-white/[0.07]">
                          <span className="text-xs font-normal text-zinc-200">Search Web (Live Data)</span>
                          <WizardToggle
                            size="sm"
                            checked={formData.knowledge_config.settings.web_search}
                            onClick={() => {
                              const isChecked = formData.knowledge_config.settings.web_search;
                              setFormData((prev) => ({
                                ...prev,
                                knowledge_config: {
                                  ...prev.knowledge_config,
                                  settings: {
                                    ...prev.knowledge_config.settings,
                                    web_search: !isChecked,
                                  },
                                },
                              }));
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Disabled Knowledge Warning Banner */}
                    {!formData.knowledge_config.settings.use_knowledge_base && (
                      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-sm flex items-center gap-2.5">
                        <AlertCircle size={16} className="shrink-0 text-amber-400" />
                        <span>Knowledge Base is currently turned off. Turn on <span className="font-medium">Use Knowledge Base</span> above to let your agent answer questions using these sources.</span>
                      </div>
                    )}

                    {/* Knowledge Base Activity or Error Banner */}
                    {knowledgeFeedback.message && (
                      <div
                        className={`p-3.5 rounded-xl border flex items-center justify-between text-sm ${
                          knowledgeFeedback.type === 'error'
                            ? 'bg-rose-500/10 border-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          {knowledgeFeedback.type === 'error' ? (
                            <AlertCircle size={15} className="shrink-0" />
                          ) : (
                            <CheckCircle2 size={15} className="shrink-0" />
                          )}
                          <span>{knowledgeFeedback.message}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setKnowledgeFeedback({ message: '', type: '' })}
                          className="text-white/50 hover:text-white cursor-pointer ml-2"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    )}

                    {isKnowledgeBusy && (
                      <div className="p-3.5 rounded-xl bg-purple-900/20 border border-purple-500/30 flex items-center gap-2 text-sm text-purple-200">
                        <Loader2 size={15} className="animate-spin text-purple-400 shrink-0" />
                        <span>Vector DB is indexing chunks into collection <span className="font-medium">{formData.knowledge_config.collection}</span>...</span>
                      </div>
                    )}

                    {/* Segmented Navigation Tabs */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 p-1.5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08]">
                      {[
                        { id: 'upload', label: 'Upload Documents', count: uploadedDocumentFiles.length, icon: <Upload size={14} /> },
                        { id: 'website', label: 'Website Links', count: websiteUrlsList.length, icon: <Globe size={14} /> },
                        { id: 'faq', label: 'Custom FAQs', count: formData.knowledge_config.faqs.length, icon: <FileText size={14} /> },
                      ].map((tab) => {
                        const isActive = knowledgeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setKnowledgeTab(tab.id)}
                            className={`flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                              isActive
                                ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-lg shadow-purple-900/35'
                                : 'text-white/50 hover:text-white hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="shrink-0">{tab.icon}</span>
                            <span>{tab.label}</span>
                            <span
                              className={`text-xs font-normal px-2 py-0.5 rounded-full ${
                                isActive ? 'bg-white/20 text-white' : 'bg-white/[0.06] text-white/50'
                              }`}
                            >
                              {tab.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Tab: Upload Files */}
                    {knowledgeTab === 'upload' && (
                      <div className="space-y-5">
                        {/* Top Grid: Drop Zone + Guidance */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                          {/* Drag and Drop Zone */}
                          <div
                            onClick={() => fileInputRef.current?.click()}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setIsDraggingFiles(true);
                            }}
                            onDragLeave={() => setIsDraggingFiles(false)}
                            onDrop={(e) => {
                              e.preventDefault();
                              setIsDraggingFiles(false);
                              const droppedFiles = e.dataTransfer?.files;
                              if (droppedFiles?.length) {
                                handleFileUpload({ target: { files: droppedFiles } });
                              }
                            }}
                            className={`lg:col-span-7 p-7 min-h-[176px] rounded-2xl border-2 border-dashed flex flex-col items-center justify-center text-center cursor-pointer transition-all group ${
                              isDraggingFiles
                                ? 'bg-purple-950/25 border-purple-400'
                                : 'bg-[#0e1324]/80 border-white/15 hover:border-purple-500/50 hover:bg-purple-950/10'
                            }`}
                          >
                            <input
                              ref={fileInputRef}
                              type="file"
                              multiple
                              accept=".pdf,.doc,.docx,.txt,.csv"
                              onChange={handleFileUpload}
                              className="hidden"
                            />
                            <div className="w-11 h-11 rounded-2xl bg-purple-500/15 border border-purple-500/25 flex items-center justify-center text-purple-400 mb-3 group-hover:scale-110 transition-transform shadow-md">
                              <Upload size={20} />
                            </div>
                            <div className="text-sm font-medium text-white">
                              Drag and drop files here, or <span className="text-purple-400 underline">click to browse</span>
                            </div>
                            <p className="text-xs text-white/50 mt-1">
                              Supports PDF, DOC, DOCX, TXT, CSV (Max 50MB per file)
                            </p>
                          </div>

                          {/* Content Suggestions Guide */}
                          <div className="lg:col-span-5 p-4 sm:p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] flex flex-col justify-between space-y-3">
                            <div>
                              <div className="flex items-center gap-2 mb-1.5">
                                <span className="text-sm font-medium text-white">💡 What to Upload?</span>
                              </div>
                              <p className="text-xs text-white/50 mb-2.5">
                                Upload high-quality business material for accurate agent responses:
                              </p>
                              <ul className="space-y-1.5 text-xs text-white/50">
                                <li className="flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />
                                  <span>Product catalogs & pricing sheets</span>
                                </li>
                                <li className="flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />
                                  <span>Service packages & specifications</span>
                                </li>
                                <li className="flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />
                                  <span>Refund, warranty & legal policies</span>
                                </li>
                                <li className="flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />
                                  <span>Brochures, user manuals & guidelines</span>
                                </li>
                              </ul>
                            </div>
                            <div className="pt-2 border-t border-white/[0.06] text-xs text-zinc-500">
                              Documents are chunked and embedded in Vector DB
                            </div>
                          </div>
                        </div>

                        {/* Uploaded Files Section */}
                        <div className="p-4 sm:p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
                            <h3 className="text-sm font-medium text-white flex items-center gap-2">
                              <span>Uploaded Documents</span>
                              <span className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 text-xs font-normal border border-purple-500/25">
                                {uploadedDocumentFiles.length}
                              </span>
                            </h3>
                            {uploadedDocumentFiles.length > 0 && (
                              <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="text-sm text-purple-400 hover:text-purple-300 font-normal cursor-pointer"
                              >
                                + Upload More
                              </button>
                            )}
                          </div>

                          <div className="space-y-2">
                            {uploadedDocumentFiles.length === 0 ? (
                              <div className="p-7 rounded-xl bg-[#0a0f1e]/60 border border-dashed border-white/10 text-center space-y-2">
                                <div className="w-10 h-10 rounded-xl bg-white/[0.05] mx-auto flex items-center justify-center text-zinc-500">
                                  <FileText size={18} />
                                </div>
                                <div className="text-sm text-zinc-300 font-normal">No documents uploaded yet</div>
                                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                                  Upload your documents above to give your agent proprietary domain knowledge.
                                </p>
                              </div>
                            ) : (
                              uploadedDocumentFiles.map((file) => (
                                <div
                                  key={file.id}
                                  className="p-3.5 rounded-xl bg-[#12182d] border border-white/10 flex items-center justify-between gap-4 hover:border-purple-500/35 transition-colors"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-9 h-9 rounded-lg bg-purple-500/15 border border-purple-500/25 flex items-center justify-center text-purple-400 shrink-0">
                                      <FileText size={16} />
                                    </div>
                                    <div className="truncate">
                                      <div className="text-sm font-normal text-white truncate">{file.name}</div>
                                      <div className="text-xs text-white/50 mt-0.5">
                                        {file.size} • {file.time}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3 shrink-0">
                                    <span
                                      className={`text-xs font-normal px-2.5 py-0.5 rounded-full border ${
                                        file.status === 'Synced'
                                          ? 'bg-teal-500/10 text-teal-400 border-teal-500/20'
                                          : file.status === 'Error'
                                          ? 'bg-red-500/10 text-red-400 border-red-500/20'
                                          : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                      }`}
                                    >
                                      {file.status}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteFile(file)}
                                      className="text-zinc-500 hover:text-red-400 transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer"
                                      title="Remove file"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Tab: Website Links */}
                    {knowledgeTab === 'website' && (
                      <div className="space-y-5">
                        <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                          <h3 className="text-sm font-medium text-white">Sync Website URL</h3>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="url"
                              placeholder="https://yourwebsite.com/faq"
                              value={newWebsiteUrl}
                              onChange={(e) => setNewWebsiteUrl(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddWebsiteUrl();
                                }
                              }}
                              className="flex-1 bg-[#13192e] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/60"
                            />
                            <button
                              type="button"
                              disabled={isKnowledgeBusy || !newWebsiteUrl.trim()}
                              onClick={handleAddWebsiteUrl}
                              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 disabled:opacity-50 text-white text-sm font-medium cursor-pointer inline-flex items-center justify-center gap-1.5 shadow-md shadow-purple-900/30 shrink-0"
                            >
                              {isKnowledgeBusy ? <Loader2 size={13} className="animate-spin" /> : null}
                              <span>+ Add URL</span>
                            </button>
                          </div>
                          <p className="text-xs text-white/50">
                            The agent will periodically crawl and index information on this website into this agent&apos;s private collection in Vector DB.
                          </p>
                        </div>

                        {/* Synced Website URLs List */}
                        <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
                            <h3 className="text-sm font-medium text-white flex items-center gap-2">
                              <span>Synced Website URLs</span>
                              <span className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 text-xs font-normal border border-purple-500/25">
                                {websiteUrlsList.length}
                              </span>
                            </h3>
                          </div>

                          <div className="space-y-2">
                            {websiteUrlsList.length === 0 ? (
                              <div className="p-7 rounded-xl bg-[#0a0f1e]/60 border border-dashed border-white/10 text-center space-y-2">
                                <div className="w-10 h-10 rounded-xl bg-white/[0.05] mx-auto flex items-center justify-center text-zinc-500">
                                  <Globe size={18} />
                                </div>
                                <div className="text-sm text-zinc-300 font-normal">No website URLs added yet</div>
                                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                                  Enter a URL above and click &quot;+ Add URL&quot; to index your website or documentation pages.
                                </p>
                              </div>
                            ) : (
                              websiteUrlsList.map((urlItem) => (
                                <div
                                  key={urlItem.id}
                                  className="p-3.5 rounded-xl bg-[#12182d] border border-white/10 flex items-center justify-between gap-4 hover:border-purple-500/35 transition-colors"
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    <div className="w-9 h-9 rounded-lg bg-sky-500/10 flex items-center justify-center text-sky-400 shrink-0 border border-sky-500/20">
                                      <Globe size={16} />
                                    </div>
                                    <div className="truncate flex-1 min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-sm font-normal text-white truncate">{urlItem.url}</span>
                                        <a
                                          href={urlItem.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-white/50 hover:text-white transition-colors shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink size={12} />
                                        </a>
                                      </div>
                                      <div className="text-xs text-white/50 mt-0.5">
                                        {urlItem.time}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3 shrink-0">
                                    <span
                                      className={`text-xs font-normal px-2.5 py-0.5 rounded-full border ${
                                        urlItem.status === 'Synced' || urlItem.status === 'Indexed'
                                          ? 'bg-teal-500/10 text-teal-400 border-teal-500/20'
                                          : urlItem.status === 'Syncing' || urlItem.status === 'Indexing'
                                          ? 'bg-purple-500/10 text-purple-400 border-purple-500/20 animate-pulse'
                                          : urlItem.status === 'Error'
                                          ? 'bg-red-500/10 text-red-400 border-red-500/20'
                                          : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                      }`}
                                    >
                                      {urlItem.status}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteWebsiteUrl(urlItem.url, urlItem.entry_id || urlItem.id)}
                                      className="text-zinc-500 hover:text-red-400 transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer"
                                      title="Remove URL"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Tab: FAQs */}
                    {knowledgeTab === 'faq' && (
                      <div className="space-y-5">
                        <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
                            <div>
                              <h3 className="text-sm font-medium text-white flex items-center gap-2">
                                <span>Custom FAQs</span>
                                <span className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 text-xs font-normal border border-purple-500/25">
                                  {formData.knowledge_config.faqs.length}
                                </span>
                              </h3>
                              <p className="text-xs text-white/50 mt-0.5">
                                Provide exact questions and answers for direct matching during customer chats.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowAddFaqModal(true)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-sm font-medium shadow-md shadow-purple-900/30 cursor-pointer shrink-0"
                            >
                              <Plus size={14} />
                              <span>Add FAQ</span>
                            </button>
                          </div>

                          <div className="space-y-2.5">
                            {formData.knowledge_config.faqs.length === 0 ? (
                              <div className="p-7 rounded-xl bg-[#0a0f1e]/60 border border-dashed border-white/10 text-center space-y-2">
                                <div className="w-10 h-10 rounded-xl bg-white/[0.05] mx-auto flex items-center justify-center text-zinc-500">
                                  <FileText size={18} />
                                </div>
                                <div className="text-sm text-zinc-300 font-normal">No custom FAQs added yet</div>
                                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                                  Click &quot;+ Add FAQ&quot; above to provide direct answers for common customer questions.
                                </p>
                              </div>
                            ) : (
                              formData.knowledge_config.faqs.map((faq) => (
                                <div
                                  key={faq.id}
                                  className="p-4 rounded-xl bg-[#12182d] border border-white/10 flex items-start justify-between gap-4 hover:border-purple-500/35 transition-colors"
                                >
                                  <div className="space-y-1">
                                    <div className="text-sm font-medium text-white flex items-center gap-2">
                                      <span className="text-purple-400 font-medium">Q:</span>
                                      <span>{faq.question}</span>
                                    </div>
                                    <div className="text-sm text-white/50 pl-4">
                                      <span className="text-emerald-400 font-medium mr-1">A:</span>
                                      {faq.answer}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteFaq(faq)}
                                    className="text-white/50 hover:text-red-400 transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer shrink-0"
                                    title="Delete FAQ"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Vector DB Isolation Info Bar */}
                    <div className="px-4 py-3 rounded-xl bg-[#0a0e1b] border border-white/[0.06] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-white/50">
                      <div className="flex items-center gap-2.5">
                        <div className="w-6 h-6 rounded-lg bg-purple-500/15 flex items-center justify-center text-purple-400 shrink-0">
                          <Database size={13} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-zinc-300 font-normal">Vector DB Collection:</span>
                          <span className="text-purple-300 text-xs font-mono bg-purple-950/40 px-2 py-0.5 rounded-md border border-purple-500/25">
                            {formData.knowledge_config.collection || 'agent_collection'}
                          </span>
                          <span className="text-zinc-500 text-xs hidden sm:inline">• Chunks are partitioned under this tag</span>
                        </div>
                      </div>
                      <span className="text-xs text-zinc-500">Auto-managed vector isolation</span>
                    </div>
                  </motion.div>
                )}

                {/* ============================================================ */}
                {/* STEP 5: REVIEW & CREATE */}
                {/* ============================================================ */}
                {currentStep === 5 && (
                  <motion.div
                    key="step5"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-5"
                  >
                    <div>
                      <h2 className="text-base font-medium text-white tracking-tight">Review & Create</h2>
                      <p className="text-sm text-white/50 mt-0.5">
                        Review your configuration before creating your agent.
                      </p>
                    </div>

                    {/* Review Sections 2x2 Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* 1. Agent Summary */}
                      <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                        <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
                          <h3 className="text-xs font-medium text-white uppercase tracking-wider">
                            Agent Summary
                          </h3>
                          <button
                            type="button"
                            onClick={() => jumpToStep(1)}
                            className="text-sm text-purple-400 hover:text-purple-300 font-normal cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between items-center py-0.5">
                            <span className="text-white/50">Profile Image</span>
                            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-violet-600 to-purple-600 flex items-center justify-center text-white shadow-sm overflow-hidden border border-purple-400/30">
                              {formData.avatar_url ? (
                                <img src={formData.avatar_url} alt="Avatar" className="w-full h-full object-cover" />
                              ) : (
                                <Bot size={15} />
                              )}
                            </div>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Name</span>
                            <span className="font-medium text-white text-right truncate">{formData.name || '—'}</span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Type</span>
                            <span className="text-white/70 capitalize text-right">
                              {formData.agent_type.replace('_', ' ')}
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Description</span>
                            <span className="text-zinc-300 text-right max-w-[220px] truncate">
                              {formData.description || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Language</span>
                            <span className="text-white/70 text-right">{formData.language}</span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Tone</span>
                            <span className="text-white/70 text-right">{formData.tone_of_voice}</span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Business</span>
                            <span className="text-white/70 text-right truncate">{formData.business_name || '—'}</span>
                          </div>
                          {formData.website_url && (
                            <div className="flex justify-between py-0.5 gap-4">
                              <span className="text-white/50 shrink-0">Website</span>
                              <span className="text-purple-300 truncate max-w-[200px] text-right">
                                {formData.website_url}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 2. Channels & Settings */}
                      <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] flex flex-col justify-between space-y-3">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
                            <h3 className="text-xs font-medium text-white uppercase tracking-wider">
                              Selected Channels & Settings
                            </h3>
                            <button
                              type="button"
                              onClick={() => jumpToStep(2)}
                              className="text-sm text-purple-400 hover:text-purple-300 font-normal cursor-pointer"
                            >
                              Edit
                            </button>
                          </div>
                          <div className="space-y-2">
                            {Object.entries(formData.channels_config).filter(([, v]) => v?.enabled).length === 0 ? (
                              <div className="p-3 rounded-xl bg-[#13192e] text-xs text-white/50 text-center">
                                No channels enabled yet.
                              </div>
                            ) : (
                              Object.entries(formData.channels_config)
                                .filter(([, v]) => v?.enabled)
                                .map(([k]) => {
                                  const channelLabel = k === 'whatsapp' ? 'WhatsApp Business' : k === 'instagram' ? 'Instagram' : k === 'twilio' ? 'Twilio SMS' : k;
                                  const channelTone = formData.channel_settings?.channel_specific_tone
                                    ? (formData.channel_settings?.channel_tones?.[k] || formData.tone_of_voice)
                                    : formData.tone_of_voice;
                                  return (
                                    <div
                                      key={k}
                                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#13192e] border border-white/[0.05] text-sm"
                                    >
                                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                        <span className="font-medium text-white">{channelLabel}</span>
                                        <span className="text-xs text-purple-300/85 font-normal truncate">• Tone: {channelTone}</span>
                                      </div>
                                      <span className="text-xs text-emerald-400 font-normal flex items-center gap-1 shrink-0">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                        Enabled
                                      </span>
                                    </div>
                                  );
                                })
                            )}
                          </div>
                        </div>
                        <div className="pt-3 border-t border-white/[0.06] grid grid-cols-2 gap-2 text-xs text-white/50">
                          <div>Auto-Reply: <span className="text-white font-normal">{formData.channel_settings?.auto_reply ? 'Enabled' : 'Disabled'}</span></div>
                          <div>CRM Sync: <span className="text-white font-normal">{formData.channel_settings?.sync_crm ? 'Enabled' : 'Disabled'}</span></div>
                        </div>
                      </div>

                      {/* 3. AI Configuration */}
                      <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                        <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
                          <h3 className="text-xs font-medium text-white uppercase tracking-wider">
                            AI Configuration
                          </h3>
                          <button
                            type="button"
                            onClick={() => jumpToStep(3)}
                            className="text-sm text-purple-400 hover:text-purple-300 font-normal cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                        <div className="space-y-1.5 text-sm">
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Model Provider</span>
                            <span className="text-white capitalize">{formData.ai_config.provider}</span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Model</span>
                            <span className="text-purple-300 text-right truncate">{formData.ai_config.model}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Temperature</span>
                            <span className="text-zinc-200">{formData.ai_config.temperature}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Max Tokens</span>
                            <span className="text-zinc-200">{formData.ai_config.max_tokens}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Top P</span>
                            <span className="text-zinc-200">{formData.ai_config.top_p}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Tone</span>
                            <span className="text-purple-300 font-normal">{formData.tone_of_voice}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Format</span>
                            <span className="text-zinc-200 capitalize">{formData.ai_config.response_format}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Razorpay Links</span>
                            <span className={formData.enable_razorpay_links ? 'text-sky-400 font-normal' : 'text-white/50'}>
                              {formData.enable_razorpay_links ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                            <span className="text-white/50 text-xs block">System Prompt Preview</span>
                            <p className="text-xs text-zinc-300 bg-[#13192e] border border-white/[0.05] p-2.5 rounded-xl line-clamp-3 leading-relaxed">
                              {formData.ai_config.system_prompt || 'No system prompt defined.'}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* 4. Knowledge Sources */}
                      <div className="p-5 rounded-2xl bg-[#0e1324]/90 border border-white/[0.08] space-y-3">
                        <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
                          <h3 className="text-xs font-medium text-white uppercase tracking-wider">
                            Knowledge Sources
                          </h3>
                          <button
                            type="button"
                            onClick={() => jumpToStep(4)}
                            className="text-sm text-purple-400 hover:text-purple-300 font-normal cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Vector Collection</span>
                            <span className="text-purple-300 text-xs font-mono truncate">{formData.knowledge_config.collection || 'agent_default'}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">Files Uploaded</span>
                            <span className="text-white">{uploadedDocumentFiles.length} files</span>
                          </div>
                          <div className="flex justify-between py-0.5 gap-4">
                            <span className="text-white/50 shrink-0">Website URLs Synced</span>
                            <span className="text-purple-300 text-right truncate">
                              {websiteUrlsList.length > 0 ? `${websiteUrlsList.length} URLs synced` : (formData.website_url || 'None')}
                            </span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span className="text-white/50">FAQs Added</span>
                            <span className="text-white">{formData.knowledge_config.faqs.length} questions</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Unified Bottom Action Footer Bar */}
            <footer className="px-5 sm:px-6 lg:px-7 py-3.5 border-t border-white/[0.07] bg-[#080b16]/95 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 sticky bottom-0 z-10">
              <div>
                {currentStep > 1 && (
                  <button
                    type="button"
                    onClick={handleBack}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-sm font-normal text-zinc-300 hover:text-white transition-all cursor-pointer"
                  >
                    <ArrowLeft size={14} />
                    <span>Back</span>
                  </button>
                )}
              </div>

              <div>
                {currentStep < 5 ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-sm font-medium shadow-lg shadow-purple-900/35 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleCreateAgent}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-sm font-medium shadow-lg shadow-purple-900/35 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Saving Agent...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} />
                        <span>{editId ? 'Save Changes' : 'Create AI Agent'}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </footer>
          </div>
        </div>
      </div>

      {/* Add FAQ Modal */}
      {showAddFaqModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0e1324] border border-purple-500/25 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <h3 className="text-base font-medium text-white">Add Custom FAQ</h3>
              <button
                type="button"
                onClick={() => setShowAddFaqModal(false)}
                className="text-white/50 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-sm text-zinc-300">Question</label>
                <input
                  type="text"
                  placeholder="e.g. What are your delivery hours?"
                  value={newFaq.question}
                  onChange={(e) => setNewFaq({ ...newFaq, question: e.target.value })}
                  className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500/60"
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-zinc-300">Answer</label>
                <textarea
                  rows={3}
                  placeholder="e.g. We deliver between 9 AM and 8 PM daily."
                  value={newFaq.answer}
                  onChange={(e) => setNewFaq({ ...newFaq, answer: e.target.value })}
                  className="w-full bg-[#13192e] border border-white/10 rounded-xl px-3 py-2 text-sm text-white resize-none focus:outline-none focus:border-purple-500/60"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddFaqModal(false)}
                className="px-4 py-2 rounded-xl border border-white/10 text-sm font-normal text-zinc-300 hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isKnowledgeBusy || !newFaq.question.trim() || !newFaq.answer.trim()}
                onClick={handleAddFaq}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 disabled:opacity-50 text-white text-sm font-medium cursor-pointer inline-flex items-center gap-1.5"
              >
                {isKnowledgeBusy ? <Loader2 size={13} className="animate-spin" /> : null}
                <span>Save FAQ</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
