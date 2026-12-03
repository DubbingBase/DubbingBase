---
"@app/website": patch
---

Build the Node (`node-server`) website for the VPS next to the Cloudflare build, with mock values and the production `SITE_URL`, and add a `deploy-vps` job that rsyncs it to the server and restarts the service. The job stays off until the `VPS_DEPLOY_ENABLED` repository variable is `true`. Add `docs/vps-deployment.md` with the server setup.
