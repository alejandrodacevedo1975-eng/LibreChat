# Investor demo integration

Preserves current production storage release and existing plan UI. Includes tested wallet and creative planning modules, not yet connected to a live entitlement or payment system.

Private native image generation: explicit creation request in a new chat, authenticated allowlisted user, fixed FLUX 3 Image Klein, separate provider-capped HIGHLANDER_DEMO_IMAGE_KEY, HIGHLANDER_DEMO_IMAGE_ENABLED=true, HIGHLANDER_DEMO_USER_IDS verified account IDs and /data persistent volume. Ten lifetime attempts shared by demo accounts, reserved before calls, no automated retries. Existing chat model uses existing OpenRouter key. No live calls or credentials added. Verify display and persistence end to end before investors. Provider docs: https://openrouter.ai/black-forest-labs/flux-3-image-klein and https://openrouter.ai/blog/tutorials/image-generation/.

Not complete: MuAPI/Replicate live credentials and shared execution, subscription payment confirmation, live unified credit balances, videos/voice/music, builder sandbox, generated documents, storage quotas, auto-recharge. Keep production pinned until storage restore is verified and CI passes. Do not represent untested features as working.
