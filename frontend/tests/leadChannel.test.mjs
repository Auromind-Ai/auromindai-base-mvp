import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LEAD_CHANNELS,
  getChannelKey,
  resolveLeadChannel,
  isWhatsAppLead,
  isInstagramLead,
  isValidPhoneNumber,
  isWhatsAppTemplateChannel,
  getDisplayPhone,
  getWhatsAppPhone,
  canSendWhatsAppTemplate,
  getInstagramDisplayHandle,
} from '../src/lib/leadChannel.mjs';

test('WhatsApp: phone visible, template action eligible when phone is valid', () => {
  const waLead = { id: '1', name: 'Alice', source: 'whatsapp', phone: '+919876543210' };
  assert.equal(resolveLeadChannel(waLead), LEAD_CHANNELS.WHATSAPP);
  assert.equal(isWhatsAppLead(waLead), true);
  assert.equal(isWhatsAppTemplateChannel(waLead), true);
  assert.equal(getDisplayPhone(waLead), '+919876543210');
  assert.equal(getWhatsAppPhone(waLead), '+919876543210');
  assert.equal(canSendWhatsAppTemplate(waLead), true);
});

test('Instagram: phone and IGSID hidden, template action unavailable', () => {
  const igLeadWithIgsid = {
    id: 'ig-1',
    name: '@design_studio',
    source: 'instagram',
    channel: 'instagram',
    phone: '17841405793187218',
  };
  assert.equal(resolveLeadChannel(igLeadWithIgsid), LEAD_CHANNELS.INSTAGRAM);
  assert.equal(isInstagramLead(igLeadWithIgsid), true);
  assert.equal(isWhatsAppTemplateChannel(igLeadWithIgsid), false);
  assert.equal(getDisplayPhone(igLeadWithIgsid), '');
  assert.equal(getWhatsAppPhone(igLeadWithIgsid), '');
  assert.equal(canSendWhatsAppTemplate(igLeadWithIgsid), false);
  assert.equal(getInstagramDisplayHandle(igLeadWithIgsid), '@design_studio');
});

test('Twilio: phone visible, template action unavailable', () => {
  const twilioLead = { id: 'tw-1', name: 'SMS User', source: 'twilio', phone: '+15550110001' };
  assert.equal(resolveLeadChannel(twilioLead), LEAD_CHANNELS.TWILIO);
  assert.equal(isWhatsAppTemplateChannel(twilioLead), false);
  assert.equal(getDisplayPhone(twilioLead), '+15550110001');
  assert.equal(getWhatsAppPhone(twilioLead), '');
  assert.equal(canSendWhatsAppTemplate(twilioLead), false);
});

test('Manual: phone visible and template action available when eligible', () => {
  const manualLead = {
    lead_id: 'b0a1d539-3a90-471f-a854-267979dcff81',
    name: 'Vedant Arora',
    phone: '+15550120043',
    source: 'manual',
    channel: 'manual',
  };
  assert.equal(resolveLeadChannel(manualLead), LEAD_CHANNELS.MANUAL);
  assert.equal(isWhatsAppTemplateChannel(manualLead), true);
  assert.equal(getDisplayPhone(manualLead), '+15550120043');
  assert.equal(canSendWhatsAppTemplate(manualLead), true);

  const manualPhoneNumber = { id: 'mn-2', name: 'Priya', channel: 'Manual', phone_number: ' +919811122205 ' };
  assert.equal(getDisplayPhone(manualPhoneNumber), '+919811122205');
  assert.equal(canSendWhatsAppTemplate(manualPhoneNumber), true);

  const manualDetailPhone = { id: 'mn-3', source: 'web', phone: '' };
  const detail = { channel: 'manual', conversation: { channel: 'WEB', phone: '+15550120099' } };
  assert.equal(getDisplayPhone(manualDetailPhone, detail), '+15550120099');
  assert.equal(canSendWhatsAppTemplate(manualDetailPhone, detail), true);
});

test('Manual without phone: phone and template action unavailable', () => {
  const manualNoPhone = { id: 'mn-none', name: 'Bhavna Kulkarni', source: 'manual', phone: null };
  assert.equal(isWhatsAppTemplateChannel(manualNoPhone), true);
  assert.equal(getDisplayPhone(manualNoPhone), '');
  assert.equal(canSendWhatsAppTemplate(manualNoPhone), false);

  const manualBlankPhone = { id: 'mn-blank', name: 'Varun Menon', source: 'manual', phone: '   ' };
  assert.equal(getDisplayPhone(manualBlankPhone), '');
  assert.equal(canSendWhatsAppTemplate(manualBlankPhone), false);
});

test('Manual with invalid phone: template action unavailable', () => {
  const manualShortPhone = { id: 'mn-short', name: 'Short', source: 'manual', phone: '12345' };
  assert.equal(isValidPhoneNumber('12345'), false);
  assert.equal(getDisplayPhone(manualShortPhone), '12345');
  assert.equal(canSendWhatsAppTemplate(manualShortPhone), false);

  const manualAlphaPhone = { id: 'mn-alpha', name: 'Alpha', source: 'manual', phone: 'not-a-phone' };
  assert.equal(isValidPhoneNumber('not-a-phone'), false);
  assert.equal(canSendWhatsAppTemplate(manualAlphaPhone), false);
});

test('Email: phone and template action unavailable', () => {
  const emailLead = { id: 'em-1', name: 'Email Lead', source: 'gmail', email: 'user@example.com', phone: '+15550199999' };
  assert.equal(resolveLeadChannel(emailLead), LEAD_CHANNELS.EMAIL);
  assert.equal(isWhatsAppTemplateChannel(emailLead), false);
  assert.equal(getDisplayPhone(emailLead), '');
  assert.equal(canSendWhatsAppTemplate(emailLead), false);
  assert.equal(getChannelKey('gmail'), LEAD_CHANNELS.EMAIL);
});

test('LeadsWorkspace and CrmLeadsTable gate template modal and phone display via shared helpers', () => {
  const leadsWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/leads/LeadsWorkspace.jsx'),
    'utf8'
  );
  assert.match(leadsWorkspaceSrc, /isTemplateChannel\s*&&\s*onOpenTemplateModal/);
  assert.match(leadsWorkspaceSrc, /canSendWhatsAppTemplate\(selectedLead,\s*leadsDetails\[selectedLeadId\]\)/);
  assert.match(leadsWorkspaceSrc, /phone:\s*getDisplayPhone\(selectedLead,\s*leadsDetails\[selectedLeadId\]\)/);
  assert.match(leadsWorkspaceSrc, /getInstagramDisplayHandle\(lead,\s*leadDetail\)/);

  const crmTableSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/leads/CrmLeadsTable.jsx'),
    'utf8'
  );
  assert.match(crmTableSrc, /getDisplayPhone\(lead\)/);
});
