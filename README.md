# Catchy Brows Beauty Studio

A dedicated website and business-management platform for Catchy Brows Beauty Studio, delivered by Swayphics.

## Project status

**Stage:** Project foundation  
**Production status:** Not deployed  
**Application stack:** Cloudflare Workers + Supabase (client-selected; implementation and deployment gates pending)  
**Requirements:** See [Project baseline](docs/PROJECT-BASELINE.md).

## Working principles

- Keep this repository and all client data, credentials, and assets isolated from other Swayphics projects.
- Preserve the approved requirements baseline and record unresolved decisions before implementation.
- Never commit secrets or real customer information.
- Validate changes before proposing release or deployment.
- No production deployment or destructive production operation without explicit approval.

## Development

The selected architecture is Next.js + TypeScript on Cloudflare Workers with a dedicated CBBS Supabase project. Implementation remains gated on project-access verification and a synthetic-data compatibility proof-of-concept. PayFast and Yoco are the approved payment-provider direction; live activation remains unauthorised.
