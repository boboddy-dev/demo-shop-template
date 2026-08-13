# Base image ships browser system deps; the exact chromium build (1212) the
# Boboddy web-repro template's MCP config expects is baked in as a layer so
# containers never download it at start.
FROM mcr.microsoft.com/playwright:v1.59.0-noble

RUN PLAYWRIGHT_BROWSERS_PATH=/ms-playwright npx -y playwright@1.59.0-alpha-1771104257000 install chromium
