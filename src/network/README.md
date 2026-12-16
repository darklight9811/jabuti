# network
How home nodes connect without making the root expensive.

**Principles**: outbound-first (everything works from outbound TLS on 443), direct when possible and relayed when not, the root only does discovery and signalling (a few hundred bytes per node), every connection is bound to an identity (`src/identity`), relays see only ciphertext.

## The ladder (`connect(a, b)` in `nat.ts`)
1. **Direct dial** (either side public, or both have global IPv6).
2. **Port mapping** (UPnP / NAT-PMP / PCP) on either side.
3. **Hole punching** (UDP simultaneous open, signalled through the root or a shared ancestor). Works cone<->cone and cone<->symmetric when the cone side does not filter by port; never symmetric<->symmetric or CGNAT<->symmetric; never without UDP.
4. **Relay** (always available: any node that can make an outbound TLS connection reaches one). UDP-blocked and 443-only peers use WSS.
`classify(observation)` turns STUN-like probe results (mapped address seen by two servers, unsolicited inbound from another IP / port, UDP/TCP reachability, shared-address space) into a NAT class; the node publishes it in a signed, TTL'd `Reach` record (`ReachDirectory`, served by root-lite at `/reach`, `/relays`).

## Relays (`relay.ts`, `server.ts`)
- Circuits join two named, authenticated nodes only (no exit to arbitrary hosts). Quotas: circuits per relay and per node, bytes, frame size, duration. A breach closes the circuit for both ends with a reason.
- End to end: each side signs an X25519 ephemeral key with its Ed25519 identity (`Channel.establish`), so a relay cannot substitute keys; frames are AES-256-GCM with a counter nonce, so tampering and replay/reordering fail. The relay log holds metadata only (who, when, bytes).
- Start relayed, tell the peer your direct address over the encrypted channel, dial it, continue on the direct path (shown in the test with a real WebSocket relay and a real direct listener).
- Relay selection, credits and abuse handling: issue 49. NAT-pair simulation at scale: issue 48.

## Library decision
Hand-rolled over what Bun ships (WebSocket-over-TLS for the relay path, WebCrypto X25519 + AES-GCM + Ed25519, a small circuit protocol) instead of libp2p or WebRTC: libp2p's QUIC/WebTransport/circuit-relay-v2/DCUtR stack does not run on Bun reliably yet and brings a large dependency tree; Bun has no WebRTC data channels, and ICE would need a native module. The ladder is transport-independent (`Link` is unchanged), so a WebRTC/libp2p transport can be added as another rung when Bun supports it; browsers can use WebRTC data channels with the same signalling records.

## Threat model
| threat | mitigation | residual |
|---|---|---|
| relay reads or edits traffic | e2e AEAD, handshake signed by identity | relay still sees who talks to whom, when, and how much (documented, optional subtree-only relaying) |
| relay abuse (hogging, free proxy) | per-node and global quotas, authenticated members only, no exit | sybil nodes can open many circuits within their quotas: sponsor chain + reputation (49) |
| IP exposure | records are handed only to the peer being connected / the parent; "relay only" mode keeps home IPs private | a direct connection reveals the IP to that peer |
| eclipse / sybil on relay discovery | relays are chosen by capability granted by roots, from the signed directory, with randomisation (49) | a compromised root-granted relay set |
| stale or forged reachability | signed by the owner, TTL, no rollback | clock skew tolerance equals the TTL |

## Not done / honest limits
- Hole punching is a model (`punches`) plus real relayed and "direct upgrade" sockets in the test; real NAT boxes are not emulated here (no network namespaces on this Windows machine). The simulator (issue 48) exercises the model at scale; a container/netns harness is the cross-check to add on Linux.
- STUN servers and UPnP clients are not implemented: `classify` takes the observations as input.
