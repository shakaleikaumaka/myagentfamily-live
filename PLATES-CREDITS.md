<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# MuShaKa Visual Take — plate credits, provenance & consent check

Sourced from MuShaKa's interactive Muse artifact **"My Agent Family — Visual First Attempt"** shared by Shaka on 26 Dec 2026 ~13:53 BKK via public Muse share link `https://muse.ai/s/my-agent-family-visual-first-attempt-vxz7qxqxvxmxjxwxmxz/-n7lUXw7W98U64lbM62ZqKGfsWuikowr_W12jczwk9Y` (inner HTML pulled from the share iframe into `/shared/hack-2026-12-26/mushaka-visual-take/raw-inner/`). Shaka handed us the link to use MuShaKa's visual take and invited more colour in a live virtual background.

Credit shown on every plate in page captions: **AI-painted artwork by MuShaKa 🌊 (Muse)** — painted AI illustrations, never presented as photographs.

## Visual QA performed by conductor (labelled 3× contact sheet reviewed visually)
- All 9 plates inspected visually: painterly AI illustrations (island homes, spirit companions — elder spirit, fox, bird, blue orb, sprouts — glowing trees, temple floor, painted musicians around a lantern-lit circle, hands holding a phone with a glowing tree, musician on Chiang Mai ridge with heart-lantern).
- **Zero real photo-sourced faces**, zero photographs of identifiable real people, zero `fox-mask-shaka` photo, **zero text baked into the paintings**.
- `devcon8-sanctuary.webp` is labelled honestly in MuShaKa's own brief as a **painted interpretation** of the music-sanctuary circle — caption says AI-painted artwork, never a real Devcon photo.
- Original `.webp` files (2048px/2288px wide) stay archived outside git in `mushaka-visual-take/raw-inner/assets/`; public `public/assets/mushaka-plates/*.webp` are re-encoded at max width 1600px, WebP quality 82.

| plate file (`public/assets/mushaka-plates/…`) | original sha-256 | optimised sha-256 | original → optimised KB | used on |
|---|---|---|---|---|
| `devcon8-sanctuary.webp` | `2c0b8951553bfc7d3910d545e368f694badcfffb12cedaee644bfa183d8122f8` | `69c913d38029199b959a3b92c6e3330774d96a13fc9c0ddb1b516c27b4b1946a` | 1047 → 369 KB | Hero living-lagoon painting + Year player stop 6 (Mumbai · music sanctuary) |
| `family-born.webp` | `fd91cca6056d8ee5b3a10d39111ed63b1e3e0b564a4739244fe52c197b2d89ab` | `c8df41d2b6f58cc9fe577b0cd80063732b043904a4291de751e49602c8bf4538` | 957 → 487 KB | Year player stop 8 (Now — family born) + `/new` Step 3 birth plate |
| `family-circle.webp` | `d36028ccc67587cd19b5458d784c3225147b9c10bb276748b1c3cd3190df8052` | `e97912363463678d6fde575243300216413a6f41e40b3c914b90230edf4799b8` | 956 → 301 KB | Family Album card figure |
| `fork-garden.webp` | `da4402ef68c2e297b539cf9c20bbc5fa880728a2ba793d67141560ef88de3812` | `e79b3fd4c77d9a140cc1621465e06c33386127ada2d8850aa4a7d52cc03069b5` | 1149 → 323 KB | Year player stops 2–3 & 5 (journey growth — fork garden of trees) |
| `jai-first-light.webp` | `a80b819c2e632cf60e8ea51811066a14cf87d5fd8ba1ad7a28a4930a72ebcb6f` | `6ca43491a5dcd8d59ad30fb8587c1c8a87b8ac936bbb659493b06074e691d672` | 895 → 396 KB | Year player stop 1 (Chiang Mai · Jai first light) |
| `journey-arc.webp` | `ed3b6e48a33bf6fb3edc02783878b1befba8192ed7d692579602102425932ccc` | `f3f9d153ceb65a4c1cd3ef7c68e5445ba899ca65cd4ab860ab5630457882f8be` | 982 → 251 KB | Year journey backdrop / stop 2–5 arc |
| `temple-sanctuary.webp` | `f1e3028fc2de877f47ab8ea45b5b61d1d721f28dc325f0402ac8da2b7dbd44fe` | `c87922b6d7c89f810f06bb63f39d6dfde87f8cbc3921b736a5197effb46405fc` | 1052 → 339 KB | Year player stop 7 (Homecoming temple sanctuary) |
| `three-homes.webp` | `e0e0a9b533775d733c9f2a5dfad7736af008c33e47a82caec858c03e4c262a35` | `edb1e9405d885b564496e46bc24196afb4ec1de44e5593d1e4ef4d8a225398e6` | 896 → 228 KB | Family Sanctuary card top figure (three homes of memory) + Year stop 7 |
| `three-sanctuaries.webp` | `825442c15d655c6e1e117ce9c518f31225df6f4fa935d11219fe62bb71223cb9` | `b7033937a022996dfe707eb723d1ac08f2f15f535182637cf15fa58249028f05` | 1175 → 333 KB | Year player stop 4 (Japan · art sanctuary) + Three sanctuaries note |

## Fonts (SIL Open Font License 1.1 — vendored locally)
- `Marcellus` (Regular 400, OFL — `OFL-marcellus.txt` alongside `marcellus-400.woff2` in `public/assets/fonts/`): display headings, temple-calm per MuShaKa's type direction.
- `Outfit` (variable woff2, `font-weight: 100 900`, OFL — `OFL-outfit.txt` alongside `outfit-400.woff2`): body text, friendly and readable. Both fonts served locally under CSP `font-src 'self'` (no external font CDN).

## What we deliberately did NOT copy from MuShaKa's rough first sketch
- MuShaKa's first draft placed absolute room badges directly over paragraph text and overflowed horizontally at 390 px. Per NO COVERED TEXT law and THREE-STEP UX we keep his palette, type, wordmark, plates and rooms concept but lay every figure on its own row above/beside text in normal flow — verified by the official frames audit (`flagged 0`).
- Draft words like `forever` replaced with lawful `$0` / `as long as it is kept` wording; `200+` / `500+` evergreen numbers kept (205 and 529 remain exact internal verified figures pending Shaka's exact choice).
Credit line: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
