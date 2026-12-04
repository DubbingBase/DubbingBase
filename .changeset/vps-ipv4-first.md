---
"@app/website": patch
---

Document that the VPS service must resolve IPv4 first (`NODE_OPTIONS=--dns-result-order=ipv4first`): Google rejects the server's IPv6 address for the Gemini API with "User location is not supported", which made queue extractions fail.
