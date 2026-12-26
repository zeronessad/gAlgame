#!/usr/bin/env node
import { publicURL } from './service-paths.mjs';
await import(new URL('plugins/mcp-manager/mcp-server.mjs', publicURL));
