import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The AppHost defines the local Langfuse's port and key pair. The agent
 * tooling repeats them: `npm run langfuse` in package.json and the `langfuse`
 * MCP server in .mcp.json, which cannot import anything. These tests keep the
 * copies equal to the AppHost's.
 */

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function appHostConstant(name: string): string {
  const match = read('aspire-apphost/apphost.mts').match(new RegExp(`const ${name} = ['"]?([^'";]+)['"]?;`));
  if (!match?.[1]) throw new Error(`${name} not found in aspire-apphost/apphost.mts`);
  return match[1];
}

const local = {
  url: `http://localhost:${appHostConstant('LANGFUSE_PORT')}`,
  publicKey: appHostConstant('LANGFUSE_PUBLIC_KEY'),
  secretKey: appHostConstant('LANGFUSE_SECRET_KEY'),
};

describe('the agent tooling for the local Langfuse', () => {
  it('runs npm run langfuse against the AppHost address with its key pair', () => {
    const script: string = JSON.parse(read('package.json')).scripts.langfuse;

    expect(script).toContain(`LANGFUSE_BASE_URL=${local.url} `);
    expect(script).toContain(`LANGFUSE_HOST=${local.url} `);
    expect(script).toContain(`LANGFUSE_PUBLIC_KEY=${local.publicKey} `);
    expect(script).toContain(`LANGFUSE_SECRET_KEY=${local.secretKey} `);
  });

  it('points the langfuse MCP server at the AppHost address with its key pair', () => {
    const server = JSON.parse(read('.mcp.json')).mcpServers.langfuse;
    const [scheme, token] = String(server.headers.Authorization).split(' ');

    expect(server.url).toBe(`${local.url}/api/public/mcp`);
    expect(scheme).toBe('Basic');
    expect(Buffer.from(token ?? '', 'base64').toString('utf8')).toBe(`${local.publicKey}:${local.secretKey}`);
  });
});
