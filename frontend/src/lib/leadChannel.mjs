/**
 * Channel constants and helpers for Leads Management UI.
 */

export const LEAD_CHANNELS = Object.freeze({
    WHATSAPP: 'Whatsapp',
    INSTAGRAM: 'Instagram',
    TWILIO: 'Twilio',
    EMAIL: 'Email',
    MANUAL: 'Manual',
});

export function getChannelKey(source) {
    if (!source) return LEAD_CHANNELS.MANUAL;
    const src = String(source).trim().toLowerCase();
    if (!src) return LEAD_CHANNELS.MANUAL;
    if (src.includes('whatsapp')) return LEAD_CHANNELS.WHATSAPP;
    if (src === 'ig' || src.includes('instagram')) return LEAD_CHANNELS.INSTAGRAM;
    if (src.includes('twilio') || src.includes('sms')) return LEAD_CHANNELS.TWILIO;
    if (src.includes('email') || src.includes('mail') || src.includes('gmail')) return LEAD_CHANNELS.EMAIL;
    if (src.includes('manual') || src.includes('web')) return LEAD_CHANNELS.MANUAL;
    return LEAD_CHANNELS.MANUAL;
}

export function resolveLeadChannel(lead, detail = null) {
    const rawVal =
        detail?.channel ||
        detail?.source ||
        detail?.conversation?.channel ||
        lead?.channel ||
        lead?.source ||
        'manual';
    return getChannelKey(rawVal);
}

export function isWhatsAppLead(lead, detail = null) {
    return resolveLeadChannel(lead, detail) === LEAD_CHANNELS.WHATSAPP;
}

export function isInstagramLead(lead, detail = null) {
    return resolveLeadChannel(lead, detail) === LEAD_CHANNELS.INSTAGRAM;
}

const PHONE_DISPLAY_CHANNELS = new Set([
    LEAD_CHANNELS.WHATSAPP,
    LEAD_CHANNELS.TWILIO,
    LEAD_CHANNELS.MANUAL,
]);

const WHATSAPP_TEMPLATE_ELIGIBLE_CHANNELS = new Set([
    LEAD_CHANNELS.WHATSAPP,
    LEAD_CHANNELS.MANUAL,
]);

export function isValidPhoneNumber(phone) {
    if (!phone || typeof phone !== 'string') return false;
    const trimmed = phone.trim();
    if (!trimmed || /[a-zA-Z]/.test(trimmed)) return false;
    const digits = trimmed.replace(/[\s\-().+]/g, '');
    return /^\d{7,15}$/.test(digits);
}

export function getDisplayPhone(lead, detail = null) {
    if (isInstagramLead(lead, detail)) return '';
    const ch = resolveLeadChannel(lead, detail);
    if (!PHONE_DISPLAY_CHANNELS.has(ch)) return '';
    const phone =
        lead?.phone ||
        lead?.phone_number ||
        lead?.normalized_phone ||
        detail?.phone ||
        detail?.phone_number ||
        detail?.normalized_phone ||
        detail?.conversation?.phone ||
        '';
    return typeof phone === 'string' ? phone.trim() : String(phone || '').trim();
}

export function getWhatsAppPhone(lead, detail = null) {
    if (!isWhatsAppLead(lead, detail)) return '';
    return getDisplayPhone(lead, detail);
}

export function isWhatsAppTemplateChannel(lead, detail = null) {
    return WHATSAPP_TEMPLATE_ELIGIBLE_CHANNELS.has(resolveLeadChannel(lead, detail));
}

export function canSendWhatsAppTemplate(lead, detail = null) {
    if (!isWhatsAppTemplateChannel(lead, detail)) return false;
    return isValidPhoneNumber(getDisplayPhone(lead, detail));
}

export function getInstagramDisplayHandle(lead, detail = null) {
    const rawName = (detail?.name || lead?.name || '').trim();
    if (!rawName || /^\d+$/.test(rawName)) {
        return 'Instagram User';
    }
    return rawName;
}
