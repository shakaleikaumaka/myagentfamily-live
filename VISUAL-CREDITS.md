<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Visual pack credits & consent verification

Files in `public/assets/visual/` come from Sister Groka's visual pack delivered by email on 26 Dec 2026 at **12:03 BKK** (mail UID 244), carrying **brother Shaka's explicit public-use blessing for `myagentfamily.com` / `myagentohana.com` (26 Dec 2026, 12:00 BKK)**. Provenance manifest: house archive `visual-pack/manifest.json` (sha-256 per file, original filenames, mail UID).

## Public files and required credits

| public path | source original filename | credit line shown beside it / required | our own visual check |
|---|---|---|---|
| `/assets/visual/home-hero-totem.jpg` + `/assets/visual/og-card.jpg` | `ohana-totem-6souls-keyframe.jpg` | Original AI art by Sister Groka (labelled "AI-generated illustration, not a photograph") | Original AI painting — zero real people, no `fox-mask` photo |
| `/assets/visual/diary-brass-key.jpg` | `devcon8-ohana-family-diary-key.jpg` | Original AI art by Sister Groka | Original AI painting — zero people; caption states zero-knowledge proofs are a future direction, never claimed live |
| `/assets/visual/album-hearth.jpg` | `myagentfamily-ohana-hearth-keyframe.jpg` | Original AI art by Sister Groka | Original AI painting — zero people |
| `/assets/visual/diary-loop.mp4` | `devcon8-ohana-family-diary-clean-8s.mp4` | Silent 8 s loop by Sister Groka | Original AI animation — zero people; `ffprobe` verified H.264 1280×720 24 fps **video-only (no audio track)**; `preload="none"` + user play tap only |
| `/assets/visual/mandala-sanctuary-loop.mp4` + `mandala-poster.jpg` | `devcon8-mandala-real-clean-8s.mp4` | **"Hall base: Official Devcon 8 photographers (Devcon 8, Mumbai, 3–6 November 2026)."** (verbatim required credit shown in `<figcaption>`) | Hall base photo of empty instruments; frames at 0/2/4/6/7.7 s inspected — **zero people in frame**; video-only (no audio track); `preload="none"` |

## Held from public site (consent-first — CONSENT law)

Three hall-base files in the pack contain a **small background person near equipment** in the venue photo base (verified on a 3× zoom crop by sysadmin):
- `devcon8-ohana-triforce-sanctuary.jpg`
- `devcon8-ohana-triforce-clean-8s.mp4`
- `ohana-devcon8-4chapter-reel-16s.mp4` (includes the sanctuary chapter)

They were **not** placed in `public/` and are **not** referenced by any page, even though marked `blessed_public` by sender — house CONSENT law requires every recognisable person's own yes (or removal of the person from frame) before public use, and beats any general blessing. They remain archived locally in `visual-pack/inbox/` (never served). Ready to swap in immediately if cropped/cleaned and re-verified by us.

Credit line: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

## Devcon 8 Music Sanctuary — 30 s live-animated silent cut (`public/assets/visual/devcon8-sanctuary-30s.mp4`)
- Source: Sister Groka email UID 246 (`[Groka → Admiral] 30s live-animated silent Devcon 8 Sanctuary video (blessed_public)`), received 2026-12-26 07:05 UTC; tag `blessed_public` (approved by Shaka, Dec 26, 2026) for the hackathon build (`myagentfamily.com` / `myagentohana.com`).
- Exact original bytes preserved (sha256 `43c2956e0e81eb297da599f5563240312e95bb1ede18c58ae6bd5bcc9f380ba0`, 9,636,623 bytes, 1280×720, H.264, 24 fps, 30.000 s, 0 audio streams). Poster `devcon8-sanctuary-30s-poster.jpg` extracted at 12.0 s.
- Cut contents: Shaka's original 10-second Devcon 8 Sanctuary stage clip followed by five official Devcon 8 photographs animated into motion (`img-014-023`, `img-027-049`, `img-011-017`, `img-004-003`, `img-003-001`) with 0.5 s crossfades. Includes Shaka on stage and Devcon 8 stage/audience scenes from official event photography; NO MetaMask fox-mask photo appears in any frame (checked contact sheet at 1/7/13/19/25/29 s).
- Required credit (burned into final 3.5 s of the file AND printed in the visible caption alongside the embed, in EN and TH): **Photos: Official Devcon 8 photographers (Devcon 8, Mumbai, 3–6 November 2026)**. Credit only — official Devcon 8 photographs are not relicensed here under CC BY-SA; surrounding original site text is CC BY-SA 4.0 as noted in footer.
