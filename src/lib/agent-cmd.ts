export type AgentCmdOptions = {
  endpoint: string;
  scriptUrl: string;
  token: string;
};

/** Encodes a UTF-8 string to standard Base64 safely in both browser and Node/Vitest. */
export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** Escapes single quotes for PowerShell single-quoted string literals. */
function psSingleQuote(value: string): string {
  return value.replace(/'/g, "''");
}

function assertValidOptions(opts: AgentCmdOptions) {
  const endpoint = opts.endpoint.trim();
  const scriptUrl = opts.scriptUrl.trim();
  const token = opts.token.trim();
  if (!endpoint || !/^https?:\/\/\S+$/i.test(endpoint)) {
    throw new Error('URL ปลายทางสำหรับรับข้อมูลไม่ถูกต้อง');
  }
  if (!scriptUrl || !/^https?:\/\/\S+$/i.test(scriptUrl)) {
    throw new Error('URL ดาวน์โหลดสคริปต์ไม่ถูกต้อง');
  }
  if (!token) {
    throw new Error('กรุณากรอก AGENT_INGEST_TOKEN ก่อนดาวน์โหลดไฟล์');
  }
  if (/[\r\n]/.test(token)) {
    throw new Error('Token ต้องไม่มีการขึ้นบรรทัดใหม่');
  }
  return { endpoint, scriptUrl, token };
}

/**
 * Generates a self-contained Windows .cmd file that users/IT can double-click on any PC.
 * - Uses local collect-windows-asset.ps1 if placed next to the .cmd, otherwise downloads it automatically.
 * - Passes the token via Base64 so special characters (@, %, &, $, !, ^) never break cmd.exe parsing.
 * - Requires NO Administrator privileges and cleans up its temporary script after uploading.
 */
export function buildOneShotAgentCmd(opts: AgentCmdOptions): string {
  const { endpoint, scriptUrl, token } = assertValidOptions(opts);
  const tokenB64 = utf8ToBase64(token);
  const safeEndpoint = psSingleQuote(endpoint);
  const safeScriptUrl = psSingleQuote(scriptUrl);

  const psInline = [
    "$ErrorActionPreference='Stop';",
    'try{[Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12}catch{};',
    `$tok=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${tokenB64}'));`,
    "$localPs=Join-Path $env:CM_CMD_DIR 'collect-windows-asset.ps1';",
    "$tmpPs=$null;",
    'if(Test-Path $localPs){$scriptPath=$localPs}else{',
    "$tmpPs=Join-Path $env:TEMP ('cm-asset-360-' + [guid]::NewGuid().ToString('N') + '.ps1');",
    `Write-Host '[1/2] Downloading collector script...';`,
    `Invoke-WebRequest -Uri '${safeScriptUrl}' -OutFile $tmpPs -UseBasicParsing;`,
    '$scriptPath=$tmpPs};',
    'try{',
    "Write-Host '[2/2] Collecting hardware/software specs and uploading...';",
    `& $scriptPath -Endpoint '${safeEndpoint}' -Token $tok;`,
    'if($LASTEXITCODE -and $LASTEXITCODE -ne 0){exit $LASTEXITCODE}',
    '}finally{if($tmpPs -and (Test-Path $tmpPs)){Remove-Item $tmpPs -Force -ErrorAction SilentlyContinue}}',
  ].join(' ');

  const lines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul',
    'title CM Asset 360 - Send Computer Specs',
    'echo ========================================================',
    'echo   CM Asset 360 - Windows Hardware ^& Software Collector',
    'echo ========================================================',
    'echo.',
    'set "CM_CMD_DIR=%~dp0"',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${psInline}"`,
    'set "RC=%ERRORLEVEL%"',
    'echo.',
    'if "%RC%"=="0" (',
    '  echo [OK] Upload completed! You can now refresh CM Asset 360.',
    ') else (',
    '  echo [ERROR] Failed to send specs (code %RC%^). Check internet connection or AGENT_INGEST_TOKEN.',
    ')',
    'echo.',
    'pause',
    'exit /b %RC%',
    '',
  ];
  return lines.join('\r\n');
}

/**
 * Generates an administrator .cmd installer that installs the collector into
 * C:\ProgramData\CM-Asset-360, runs it immediately once, and registers an hourly + startup
 * Windows Scheduled Task so hardware specs and Monitor online status stay current automatically.
 */
export function buildAutoTaskInstallerCmd(opts: AgentCmdOptions): string {
  const { endpoint, scriptUrl, token } = assertValidOptions(opts);
  const tokenB64 = utf8ToBase64(token);
  const safeEndpoint = psSingleQuote(endpoint);
  const safeScriptUrl = psSingleQuote(scriptUrl);

  const psSetup = [
    "$ErrorActionPreference='Stop';",
    'try{[Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12}catch{};',
    "$dir='C:\\ProgramData\\CM-Asset-360';",
    'New-Item -ItemType Directory -Path $dir -Force | Out-Null;',
    "$psFile=Join-Path $dir 'collect-windows-asset.ps1';",
    "$localPs=Join-Path $env:CM_CMD_DIR 'collect-windows-asset.ps1';",
    'if(Test-Path $localPs){Copy-Item $localPs $psFile -Force}else{',
    "Write-Host '[1/3] Downloading collector script...';",
    `Invoke-WebRequest -Uri '${safeScriptUrl}' -OutFile $psFile -UseBasicParsing};`,
    "$runner=Join-Path $dir 'run-agent.ps1';",
    `$line1='$tok = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(' + [char]39 + '${tokenB64}' + [char]39 + '))';`,
    `$line2='& ' + [char]39 + 'C:\\ProgramData\\CM-Asset-360\\collect-windows-asset.ps1' + [char]39 + ' -Endpoint ' + [char]39 + '${safeEndpoint}' + [char]39 + ' -Token $tok';`,
    'Set-Content -Path $runner -Value @($line1,$line2) -Encoding UTF8;',
    "Write-Host '[2/3] Registering Windows Scheduled Task (every 1 hour + startup)...';",
    "$arg='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ' + [char]34 + $runner + [char]34;",
    "$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg;",
    '$tStartup=New-ScheduledTaskTrigger -AtStartup;',
    '$tHourly=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650);',
    "$principal=New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest;",
    '$settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10);',
    "Register-ScheduledTask -TaskName 'CM-Asset-360-Agent' -Action $action -Trigger @($tStartup,$tHourly) -Principal $principal -Settings $settings -Force | Out-Null;",
    "Write-Host '[3/3] Sending initial inventory now...';",
    '& $runner;',
    'if($LASTEXITCODE -and $LASTEXITCODE -ne 0){exit $LASTEXITCODE}',
  ].join(' ');

  const lines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul',
    'title CM Asset 360 - Install Auto-Sync Agent',
    'echo ========================================================',
    'echo   CM Asset 360 - Install Auto-Sync Agent (Every 1 Hour)',
    'echo ========================================================',
    'echo.',
    'net session >nul 2>&1',
    'if %ERRORLEVEL% NEQ 0 (',
    '  echo [ADMIN REQUIRED] Please right-click this file and select "Run as administrator".',
    '  echo.',
    '  pause',
    '  exit /b 1',
    ')',
    'set "CM_CMD_DIR=%~dp0"',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${psSetup}"`,
    'set "RC=%ERRORLEVEL%"',
    'echo.',
    'if "%RC%"=="0" (',
    '  echo [OK] Installed! This PC will now report specs and online status automatically every hour.',
    ') else (',
    '  echo [ERROR] Installation failed (code %RC%^). Check internet connection or AGENT_INGEST_TOKEN.',
    ')',
    'echo.',
    'pause',
    'exit /b %RC%',
    '',
  ];
  return lines.join('\r\n');
}

export function triggerTextDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
