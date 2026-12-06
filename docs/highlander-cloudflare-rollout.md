# Cloudflare Free — HIGHLANDER perimeter rollout

Status: preparation only. Railway production custom hostname www.highlander-ai.com is verified, certificate valid, port 3080; www CNAME currently points to eybtzcdq.up.railway.app. Separate public Railway service hostname remains enabled. Registrar historically confirmed as Spaceship. No Cloudflare account access is available via the current tools.

## Before migration
Export or inventory the entire active DNS zone in Spaceship, including MX, SPF, DKIM (Spacemail and SES), DMARC, Google verification, Railway verification TXT and every other existing record. Do not rely on automatic discovery alone. Keep mail and verification records DNS-only. Do not enable Cloudflare Email Routing or replace existing mail records. Preserve DNSSEC settings and coordinate DS changes if enabled. Keep the current nameserver values for rollback.

## Free setup
Add highlander-ai.com to Cloudflare Free (do not transfer the registrar). Compare all imported records to the existing zone. Set www CNAME to the Railway-confirmed target. Begin DNS-only, validate records, then update nameservers at Spaceship only after review. Activate proxy for www after zone activation and verify SSL. Railway documentation calls for Full mode with its proxied domains; do not use Flexible. Review origin authentication limitations before treating perimeter as complete. Leave mail records DNS-only.

## Security and compatibility
Enable/verify Free Managed Ruleset and DDoS protection. Test narrowly scoped rate limits and bot protection; do not challenge authenticated API/streaming endpoints indiscriminately. Keep private API/auth/stream/file responses uncached. Verify Google OAuth, email delivery, SSE, PDF/photo upload and download, image editing, and password recovery as configured. Free Cloudflare upload/timeout limits may affect large/slow requests; test. Review direct origin and Railway alternative hostname access before considering WAF protection effective; do not remove a live hostname until dependencies and rollback are checked. No DNS changes made in this commit.

## Sources
https://docs.railway.com/networking/domains/working-with-domains
https://developers.cloudflare.com/dns/zone-setups/full-setup/
https://developers.cloudflare.com/dns/troubleshooting/email-issues/
https://developers.cloudflare.com/waf/
https://developers.cloudflare.com/ddos-protection/
