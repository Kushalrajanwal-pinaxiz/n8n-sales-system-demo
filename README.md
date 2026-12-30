# n8n sales system (demo)

**[Watch the demo video](https://youtu.be/hxsl2GcYSFI)**

A demo with test data, not client work. Seven linked n8n workflows: lead capture, AI scoring, human approval
of replies, follow-up, booking, a weekly report and failure handling.

The AI step is a real model (Llama 3.1 8B on Cloudflare Workers AI). The CRM, SMS, email, team chat and
calendar are stand-ins in `services.mjs`.

![Workflow](screenshots/workflow-1.png)
![Dashboard](screenshots/dashboard.png)

## Run it

    npm install
    ./run.sh import     # first time, with n8n stopped
    ./run.sh services   # terminal 1 (use `AI=rules ./run.sh services` to run without a Cloudflare account)
    ./run.sh n8n        # terminal 2, http://127.0.0.1:5678
    node test.mjs       # end-to-end checks
