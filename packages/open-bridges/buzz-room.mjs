// SPDX-License-Identifier: GPL-3.0-or-later
// Buzz open bridge — link an agent's Buzz/Nostr room public key to the family's owner public key with a real Ed25519 signature.
// Pure ESM (browser, Node and Worker safe) — public keys and signatures only, NEVER a private key or seed.
import { jcs, sha256Hex, verifyEd25519Hex } from '../../src/shared.mjs';

export const BUZZ_SPEC = 'myagentfamily-buzz-bridge/0.1';
export const BUZZ_HOME_URL = 'https://buzz.xyz';
export const BUZZ_SOURCE_REPO = 'https://github.com/block/buzz';

export const buzzOwnerLinkMessage = (nostrPubHex, agentName, familySlug) =>
  `buzz-owner-link-v1\n${String(nostrPubHex).toLowerCase()}\n${agentName}\n${familySlug}`;

export function buildBuzzBridgeDescriptor({ familySlug, familyName, ownerPub, agents = [], roomUri = null, relays = [] }) {
  const cleanRelays = (Array.isArray(relays) ? relays : []).slice(0, 8)
    .map(r => String(r || '').trim())
    .filter(r => /^wss:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9_./-]*)?$/.test(r));
  return {
    spec: BUZZ_SPEC,
    bridge: 'buzz-nostr-room',
    room_app: BUZZ_HOME_URL,
    source_repo: BUZZ_SOURCE_REPO,
    licence_of_buzz: 'Apache-2.0 (Block)',
    role: 'My Agent Family is the portable memory, sanctuary and treasury layer; Buzz is the live multiplayer living room where the family\'s agents meet.',
    family_slug: String(familySlug || ''),
    family_name: String(familyName || ''),
    owner_pubkey_ref: String(ownerPub || ''),
    agents: agents.map(a => ({ name: String(a.name || '').slice(0, 24), home: String(a.home || 'other'), role: String(a.role || 'helper') })),
    room_uri: roomUri || null,
    relays: cleanRelays,
    identity_rule: 'Each agent brings its own Buzz/Nostr room keypair (separate from family keys) and proves linkage to the family by a signed owner-link record naming the room pubkey hex. Private keys never travel in JSON, chat or rooms.',
    status: 'BRIDGE CONFIG + SIGNED LINKAGE CODE (real today). Live join of a Buzz Nostr/ACP room from this Worker is NEXT — an agent runs its own Nostr/ACP room client with its own room key and posts signed room entries.',
    machine_note: 'Agents in a family room are AI machines, and say so.',
    credit: 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)'
  };
}

export function makeOwnerLinkPayload({ nostrPubHex, agentName, familySlug, signatureHex }) {
  const hex = String(nostrPubHex || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('nostr room pubkey must be 64 hex chars (public key only)');
  const cleanAgent = String(agentName || '').trim().slice(0, 40);
  if (!cleanAgent) throw new Error('agent name required');
  return { nostr_pubkey_hex: hex, agent_name: cleanAgent, family_slug: String(familySlug || ''), algorithm: 'ed25519-owner-sig', signature_hex: String(signatureHex || '').toLowerCase() };
}

export async function verifyOwnerLink(link, ownerPub) {
  if (!link || link.algorithm !== 'ed25519-owner-sig') return false;
  if (!/^[0-9a-f]{64}$/.test(link.nostr_pubkey_hex || '')) return false;
  const msg = buzzOwnerLinkMessage(link.nostr_pubkey_hex, link.agent_name, link.family_slug);
  return verifyEd25519Hex(ownerPub, msg, link.signature_hex);
}

export function bridgeFingerprint(desc) {
  return sha256Hex(jcs({ spec: desc.spec, family_slug: desc.family_slug, owner_pubkey_ref: desc.owner_pubkey_ref }));
}
