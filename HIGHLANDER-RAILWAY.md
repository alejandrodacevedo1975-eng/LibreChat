# HIGHLANDER — Railway pilot (up to 10 invited testers)

This is a **deployment checklist**, not evidence of a successful deployment. Use branch `highlander-light-deploy`, root Dockerfile and railway.json. Do not deploy the upstream docker-compose.yml: it starts MongoDB, RAG, Meilisearch and pgvector services.

## Prerequisites
- Existing MongoDB Atlas cluster reachable from Railway, database user with correct credentials, Atlas network access configured.
- OpenRouter API key with a verified working free model and spending limit.
- Railway Hobby subscription and an explicit usage limit/alert set in Railway before deployment. Review Railway's current billing controls; usage caps and subscription charges are distinct.

## Railway variables (service only)
```text
HOST=0.0.0.0
APP_TITLE=HIGHLANDER
CONFIG_PATH=./librechat.yaml
ALLOW_EMAIL_LOGIN=true
ALLOW_SOCIAL_LOGIN=false
ALLOW_REGISTRATION=false
MONGO_URI=<secret MongoDB Atlas URI>
OPENROUTER_KEY=<secret OpenRouter API key>
CREDS_KEY=<random unique 64 hex characters>
CREDS_IV=<random unique 32 hex characters>
JWT_SECRET=<random unique 64 hex characters>
JWT_REFRESH_SECRET=<random unique 64 hex characters>
```
Railway supplies PORT dynamically; do not force PORT=3080 unless the provider specifically requires it. Never paste secrets in public repo, chat, or screenshots. The `<...>` placeholders are not valid values.

## Verification after deployment
1. Confirm Docker build completes and service listens on Railway-provided PORT.
2. Confirm Atlas connection without authentication or network errors.
3. Open the Railway public URL on a phone; verify page loads and sign-in works.
4. Enable registration **temporarily** only to create invited accounts; then disable it again. Or use supported administrator user creation tooling.
5. Test one prompt with `openrouter/free`, inspect logs and OpenRouter usage. A free model may be unavailable or rate-limited.
6. Test a second account and confirm conversations are private and persisted after a restart.
7. Check CPU/RAM and Railway usage before inviting all ten investors. Restrict public access and monitor spending.

## Limitations
- Not yet live-tested. Docker build may need more resources than runtime. External MongoDB and model API must work.
- File/RAG, search and agents requiring auxiliary services are **not validated** in this minimal deployment.
- LibreChat is open-source; owning a fork and brand is not owning/training the underlying AI models. Preserve required attribution/licensing.
