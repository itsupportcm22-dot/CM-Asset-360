import { describe, expect, it } from 'vitest';
import {
  buildAutoTaskInstallerCmd,
  buildOneShotAgentCmd,
  utf8ToBase64,
} from '../src/lib/agent-cmd';

describe('agent-cmd double-click .cmd builders', () => {
  const baseOpts = {
    endpoint: 'https://ubgysuwovokykuklvkbj.supabase.co/functions/v1/agent-ingest',
    scriptUrl: 'https://cm-assetcenter.vercel.app/collect-windows-asset.ps1',
    token: 'cmfsupport@2026!&%$#',
  };

  it('builds a self-contained CRLF one-shot .cmd encoding special token characters via Base64', () => {
    const cmd = buildOneShotAgentCmd(baseOpts);
    expect(cmd).toContain('\r\n');
    expect(cmd).toContain('@echo off');
    expect(cmd).toContain(baseOpts.endpoint);
    expect(cmd).toContain(baseOpts.scriptUrl);
    expect(cmd).toContain(utf8ToBase64(baseOpts.token));
    // Raw special characters from token must not appear unencoded in the .cmd line
    expect(cmd).not.toContain('cmfsupport@2026!&%$#');
  });

  it('builds an admin auto-sync Scheduled Task installer .cmd', () => {
    const cmd = buildAutoTaskInstallerCmd(baseOpts);
    expect(cmd).toContain('net session >nul 2>&1');
    expect(cmd).toContain('CM-Asset-360-Agent');
    expect(cmd).toContain('Register-ScheduledTask');
    expect(cmd).toContain(utf8ToBase64(baseOpts.token));
    // Verify the powershell -Command line has exactly 2 double quotes (opening and closing) so cmd.exe never breaks
    const psLine = cmd.split('\r\n').find((l) => l.startsWith('powershell.exe '))!;
    expect(psLine.match(/"/g)?.length).toBe(2);
  });

  it('rejects empty tokens or invalid endpoints', () => {
    expect(() => buildOneShotAgentCmd({ ...baseOpts, token: '   ' })).toThrow();
    expect(() => buildOneShotAgentCmd({ ...baseOpts, endpoint: 'not-a-url' })).toThrow();
  });
});
