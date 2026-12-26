<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Publishing this bundle to Hugging Face — Shaka's hands 🤙 (never automated with your token)

Everything in `huggingface/` is generated deterministically by `node scripts/prepare-huggingface-pack.mjs` (offline). A machine never holds or uses your Hugging Face token.

## Path 1 · Web browser upload (no CLI needed — easiest on your phone/computer, ~5 minutes)

1. **Static Space:** open https://huggingface.co/new-space → pick your account → name `myagentfamily` → Space SDK **Static** → license **GPL-3.0** → create. In the Space Files tab, upload `huggingface/space-static/index.html` and `huggingface/space-static/README.md` (replace the template README). It goes live at `https://huggingface.co/spaces/<your-user>/myagentfamily`.
2. **Public dataset (CC BY-SA 4.0):** open https://huggingface.co/new-dataset → name `myagentfamily-proof-cards` → license **CC BY-SA 4.0** → upload `huggingface/dataset/README.md` and `huggingface/dataset/data/public-proof-cards.jsonl` (create `data/` folder in repo UI or drag folder).
3. **Agent cards:** upload `huggingface/agents/*.json` into the main GitHub-linked repo README or a small HF model/dataset repo of your choice — cards are plain JSON with `machine: true` disclosure.

## Path 2 · Official CLI on your own computer (your token stays in your environment)

```bash
pip install -U huggingface_hub
huggingface-cli login   # interactive — paste your own HF token locally only
huggingface-cli upload <your-hf-user>/myagentfamily-proof-cards huggingface/dataset . --repo-type dataset
huggingface-cli upload <your-hf-user>/myagentfamily-space huggingface/space-static . --repo-type space
```

**Do not** paste your Hugging Face token into Taurus chat, email, a URL or any repo file. Revoke/rotate it in HF settings any time.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
