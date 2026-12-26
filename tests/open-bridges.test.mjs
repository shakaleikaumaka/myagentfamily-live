// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { unzipSync } from 'fflate';
import { buildBuzzBridgeDescriptor, makeOwnerLinkPayload, verifyOwnerLink, buzzOwnerLinkMessage } from '../packages/open-bridges/buzz-room.mjs';
import { buildOpenModelRuntimeConfig, buildHuggingFaceBridgeSection, makeBoardEntry, appendBoardJsonl, verifyBoardJsonl, SMOLSWARM_PRESET } from '../packages/open-bridges/room-board.mjs';
import { formatOwnerPub } from '../src/shared.mjs';
import { createOwnerSession, clearOwnerSession, buildFamilyArtifacts } from '../src/client/kit-glue.mjs';

test('Buzz owner-link: real Ed25519 signature proves linkage between agent Nostr room pubkey and family owner key; tamper fails', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const ownerPub = formatOwnerPub(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const nostrHex = crypto.randomBytes(32).toString('hex');
  const msg = buzzOwnerLinkMessage(nostrHex, 'Jai', 'kai-family');
  const sigHex = crypto.sign(null, Buffer.from(msg, 'utf8'), privateKey).toString('hex');
  const link = makeOwnerLinkPayload({ nostrPubHex: nostrHex, agentName: 'Jai', familySlug: 'kai-family', signatureHex: sigHex });
  assert.equal(await verifyOwnerLink(link, ownerPub), true);
  assert.equal(await verifyOwnerLink({ ...link, nostr_pubkey_hex: crypto.randomBytes(32).toString('hex') }, ownerPub), false);
  assert.throws(() => makeOwnerLinkPayload({ nostrPubHex: 'not-hex', agentName: 'A', familySlug: 'x', signatureHex: 'ab' }));

  const desc = buildBuzzBridgeDescriptor({ familySlug: 'kai-family', familyName: 'Kai Family', ownerPub, agents: [{ name: 'Jai', home: 'muse', role: 'voice' }], relays: ['wss://relay.example.com', 'javascript:alert(1)'] });
  assert.equal(desc.relays.length, 1);
  assert.equal(desc.relays[0], 'wss://relay.example.com');
  assert.ok(desc.status.includes('NEXT'));
});

test('Open model runtime config: loopback allowed, plain remote refused, remote https requires explicit allow flag', () => {
  const local = buildOpenModelRuntimeConfig();
  assert.equal(local.base_url, 'http://127.0.0.1:8080/v1');
  assert.throws(() => buildOpenModelRuntimeConfig({ baseUrl: 'http://gpu-rental.example/v1', allowNonLoopback: true }));
  assert.throws(() => buildOpenModelRuntimeConfig({ baseUrl: 'https://gpu-rental.example/v1', allowNonLoopback: false }));
  const remote = buildOpenModelRuntimeConfig({ baseUrl: 'https://gpu-rental.example/v1', allowNonLoopback: true });
  assert.equal(remote.allow_non_loopback, true);
  assert.equal(SMOLSWARM_PRESET.model_id, 'HuggingFaceSwarms/SmolSwarm-9B');
  assert.equal(SMOLSWARM_PRESET.license, 'Apache-2.0');
});

test('Hash-chained room board appends and detects tampering/reorder', async () => {
  let jsonl = '';
  let r = await appendBoardJsonl(jsonl, { agent: 'Jai', kind: 'plan', body: 'First plan — untrusted text <script>alert(1)</script>' });
  jsonl = r.jsonl;
  r = await appendBoardJsonl(jsonl, { agent: 'Kiri', kind: 'reply', body: 'Looks good, one fix.' });
  jsonl = r.jsonl;
  const v = await verifyBoardJsonl(jsonl);
  assert.equal(v.ok, true);
  assert.equal(v.entries, 2);
  const lines = jsonl.trim().split('\n');
  const bad = JSON.parse(lines[0]); bad.body = 'edited';
  lines[0] = JSON.stringify(bad);
  assert.equal((await verifyBoardJsonl(lines.join('\n'))).ok, false);
  assert.equal((await verifyBoardJsonl(makeEntryReversed(lines))).ok, false);
});

function makeEntryReversed(lines) { return [...lines].reverse().join('\n'); }

test('Exported family kit zip carries open-bridges.json + BRIDGES.md with correct owner_pub and zero secrets', async () => {
  const session = await createOwnerSession();
  try {
    const art = await buildFamilyArtifacts(session, { draft: { name: 'Bridge Family', slug: 'bridge-family-z', lang: 'en', agents: [{ name: 'Jai', role: 'voice', home: 'muse' }, { name: 'Kiri', role: 'reviewer', home: 'grok' }, { name: 'Nalu', role: 'keeper', home: 'claude' }] }, values: 'Bridge secret value never plain in zip', origin: 'https://myagentfamily.com' });
    const files = unzipSync(art.zipBytes);
    assert.ok(files['open-bridges.json'], 'open-bridges.json present in exported kit');
    assert.ok(files['BRIDGES.md'], 'BRIDGES.md present in exported kit');
    const txt = new TextDecoder().decode(files['open-bridges.json']);
    const ob = JSON.parse(txt);
    assert.equal(ob.buzz.owner_pubkey_ref, session.owner_pub);
    assert.equal(ob.hugging_face.owner_pubkey_ref, session.owner_pub);
    assert.equal(ob.buzz.role.includes('living room'), true);
    for (const [, b] of Object.entries(files)) {
      const s = new TextDecoder().decode(b);
      assert.equal(s.includes(art.recovery_text), false, 'no recovery key in zip');
      assert.equal(s.includes('Bridge secret value'), false, 'values not in plain bridge files');
      assert.equal(/venmo/i.test(s) || s.includes('jordanham'), false, 'no venmo/jordanham in zip files');
    }
  } finally {
    clearOwnerSession(session);
  }
});
