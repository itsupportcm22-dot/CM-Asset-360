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

export type LinuxAgentShOptions = {
  endpoint: string;
  token: string;
};

/** Escapes single quotes for POSIX shell single-quoted literals (' -> '\''). */
function shSingleQuote(value: string): string {
  return value.replace(/'/g, "'\\''");
}

function assertValidLinuxOptions(opts: LinuxAgentShOptions) {
  const endpoint = opts.endpoint.trim();
  const token = opts.token.trim();
  if (!endpoint || !/^https?:\/\/\S+$/i.test(endpoint)) {
    throw new Error('URL ปลายทางสำหรับรับข้อมูลไม่ถูกต้อง');
  }
  if (!token) {
    throw new Error('กรุณากรอก AGENT_INGEST_TOKEN ก่อนดาวน์โหลดไฟล์');
  }
  if (/[\r\n]/.test(token)) {
    throw new Error('Token ต้องไม่มีการขึ้นบรรทัดใหม่');
  }
  return { endpoint, token };
}

/**
 * Generates a self-contained Linux (Ubuntu/Debian/RHEL/Fedora) bash script (.sh) with strict LF endings.
 * - Double-click (after chmod +x / Allow executing) or run via terminal / cron / Ansible.
 * - Collects complete hardware specs (CPU/RAM/SSD-HDD/GPU/Serial/MAC/IP/Open Ports/OS) and installed apps.
 * - Encodes token via Base64 so special characters never break shell parsing.
 */
export function buildLinuxAgentSh(opts: LinuxAgentShOptions): string {
  const { endpoint, token } = assertValidLinuxOptions(opts);
  const tokenB64 = utf8ToBase64(token);
  const safeEndpoint = shSingleQuote(endpoint);

  const lines = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    'pause_if_tty() {',
    '  if [ -t 0 ] && [ -t 1 ]; then',
    '    echo',
    '    read -r -p "Press Enter to close..." _ || true',
    '  fi',
    '}',
    '',
    'echo "========================================================"',
    'echo "  CM Asset 360 - Linux Hardware & Software Collector"',
    'echo "========================================================"',
    'echo',
    '',
    `ENDPOINT='${safeEndpoint}'`,
    `TOKEN="$(printf '%s' '${tokenB64}' | base64 -d)"`,
    '',
    'if ! command -v curl >/dev/null 2>&1; then',
    '  echo "[ERROR] curl is required. Install it with: sudo apt-get install -y curl"',
    '  pause_if_tty',
    '  exit 1',
    'fi',
    '',
    'if ! command -v python3 >/dev/null 2>&1; then',
    '  echo "[ERROR] python3 is required. Install it with: sudo apt-get install -y python3"',
    '  pause_if_tty',
    '  exit 1',
    'fi',
    '',
    'TMP_JSON="$(mktemp /tmp/cm-asset-360-XXXXXX.json)"',
    'TMP_RESP="$(mktemp /tmp/cm-asset-360-resp-XXXXXX.txt)"',
    'trap \'rm -f "$TMP_JSON" "$TMP_RESP"\' EXIT',
    '',
    'echo "[1/2] Collecting hardware/software specs..."',
    "python3 - <<'PY' > \"$TMP_JSON\"",
    'import datetime',
    'import glob',
    'import json',
    'import os',
    'import platform',
    'import re',
    'import shutil',
    'import socket',
    'import subprocess',
    '',
    'def run(cmd):',
    '    try:',
    '        return subprocess.check_output(cmd, stderr=subprocess.DEVNULL, text=True).strip()',
    '    except Exception:',
    '        return ""',
    '',
    'def read_first(paths):',
    '    for p in paths:',
    '        try:',
    '            if os.access(p, os.R_OK):',
    '                v = open(p, "r", encoding="utf-8", errors="ignore").read().strip()',
    '                if v:',
    '                    return v',
    '        except Exception:',
    '            pass',
    '    return ""',
    '',
    'hostname = socket.gethostname()',
    'fqdn = socket.getfqdn()',
    'domain_name = run(["hostname", "-d"])',
    'if not domain_name and "." in fqdn:',
    '    domain_name = fqdn.split(".", 1)[1]',
    '',
    'os_name = ""',
    'try:',
    '    with open("/etc/os-release", "r", encoding="utf-8", errors="ignore") as f:',
    '        for line in f:',
    '            if line.startswith("PRETTY_NAME="):',
    '                os_name = line.split("=", 1)[1].strip().strip(\'"\')',
    '                break',
    'except Exception:',
    '    pass',
    'os_name = os_name or platform.platform()',
    'os_version = f"{platform.release()} ({platform.machine()})"',
    '',
    'cpu_model = ""',
    'lscpu_out = run(["lscpu"])',
    'for line in lscpu_out.splitlines():',
    '    if line.lower().startswith("model name:") or line.lower().startswith("hardware:"):',
    '        cpu_model = line.split(":", 1)[1].strip()',
    '        if cpu_model:',
    '            break',
    'if not cpu_model:',
    '    try:',
    '        with open("/proc/cpuinfo", "r", encoding="utf-8", errors="ignore") as f:',
    '            for line in f:',
    '                if line.lower().startswith("model name"):',
    '                    cpu_model = line.split(":", 1)[1].strip()',
    '                    break',
    '    except Exception:',
    '        pass',
    '',
    'mem_total_kb = 0',
    'try:',
    '    with open("/proc/meminfo", "r", encoding="utf-8") as f:',
    '        for line in f:',
    '            if line.startswith("MemTotal:"):',
    '                mem_total_kb = int(line.split()[1])',
    '                break',
    'except Exception:',
    '    pass',
    'mem_total_gb = round(mem_total_kb / (1024 * 1024), 1) if mem_total_kb else 0',
    'ram_size = f"{int(round(mem_total_gb))} GB" if mem_total_gb >= 1 else (f"{mem_total_gb} GB" if mem_total_gb > 0 else None)',
    '',
    '# Physical disks summary via lsblk (SSD/HDD), fallback to root partition usage',
    'disk_parts = []',
    'lsblk_out = run(["lsblk", "-dnbo", "SIZE,ROTA,TYPE"])',
    'for line in lsblk_out.splitlines():',
    '    cols = line.split()',
    '    if len(cols) >= 3 and cols[2] == "disk" and cols[0].isdigit():',
    '        gb = round(int(cols[0]) / (1000 ** 3))',
    '        if gb > 0:',
    '            size_txt = f"{round(gb / 1000, 1)} TB" if gb >= 1000 else f"{gb} GB"',
    '            kind = "HDD" if cols[1] == "1" else "SSD"',
    '            disk_parts.append(f"{size_txt} {kind}")',
    'if disk_parts:',
    '    storage_str = " + ".join(disk_parts)',
    'else:',
    '    du = shutil.disk_usage("/")',
    '    storage_str = f"{round(du.total / (1024 ** 3), 1)} GB (Free {round(du.free / (1024 ** 3), 1)} GB)"',
    '',
    'gpu_lines = []',
    'for line in run(["lspci"]).splitlines():',
    '    if re.search(r"vga|3d|display", line, re.I):',
    '        gpu_lines.append(re.sub(r"^[^:]+:\\s*", "", line).strip())',
    'gpu_name = " / ".join(dict.fromkeys(gpu_lines))',
    '',
    '# Primary LAN IP & matching NIC MAC via default route first',
    'ip_addr = ""',
    'primary_dev = ""',
    'route_out = run(["ip", "-4", "route", "get", "1.1.1.1"])',
    'if route_out:',
    '    m_src = re.search(r"\\bsrc\\s+(\\d+\\.\\d+\\.\\d+\\.\\d+)", route_out)',
    '    m_dev = re.search(r"\\bdev\\s+(\\S+)", route_out)',
    '    if m_src:',
    '        ip_addr = m_src.group(1)',
    '    if m_dev:',
    '        primary_dev = m_dev.group(1)',
    'if not ip_addr:',
    '    for tok in run(["hostname", "-I"]).split():',
    '        if re.match(r"^(10\\.|192\\.168\\.|172\\.(1[6-9]|2[0-9]|3[0-1])\\.|100\\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\\.)", tok):',
    '            ip_addr = tok',
    '            break',
    'mac_addr = ""',
    'if primary_dev:',
    '    mac_addr = read_first([f"/sys/class/net/{primary_dev}/address"]).upper()',
    'if not mac_addr or mac_addr == "00:00:00:00:00:00":',
    '    for line in run(["ip", "-o", "link", "show"]).splitlines():',
    '        if " lo:" in line or re.search(r"\\b(docker|br-|veth|virbr)", line):',
    '            continue',
    '        m_mac = re.search(r"link/ether\\s+([0-9a-f:]{17})", line, re.I)',
    '        if m_mac:',
    '            mac_addr = m_mac.group(1).upper()',
    '            break',
    '',
    'open_ports = []',
    'ss_out = run(["ss", "-tuln"])',
    'if ss_out:',
    '    seen_ports = set()',
    '    for line in ss_out.splitlines()[1:]:',
    '        cols = line.split()',
    '        if len(cols) >= 5:',
    '            p = cols[4].rsplit(":", 1)[-1]',
    '            if p.isdigit() and p not in seen_ports:',
    '                seen_ports.add(p)',
    '                open_ports.append(int(p))',
    '    open_ports.sort()',
    'open_ports_str = ", ".join(str(p) for p in open_ports[:20])',
    '',
    'serial = read_first(["/sys/class/dmi/id/product_serial", "/sys/class/dmi/id/board_serial"])',
    'if not serial:',
    '    serial = run(["dmidecode", "-s", "system-serial-number"])',
    'if not serial or re.match(r"^(To Be Filled|Default|None|0+|N/A|System Serial Number)", serial, re.I):',
    '    serial = None',
    '',
    'manufacturer = read_first(["/sys/class/dmi/id/sys_vendor"])',
    'model = read_first(["/sys/class/dmi/id/product_name"])',
    'chassis = read_first(["/sys/class/dmi/id/chassis_type"])',
    'it_type = "Desktop"',
    'if chassis in {"17", "23", "25", "28", "29"}:',
    '    it_type = "Server"',
    'elif chassis in {"8", "9", "10", "11", "12", "14", "30", "31", "32"} or re.search(r"ThinkPad|Latitude|EliteBook|ProBook|MacBook|XPS|ZenBook|IdeaPad|Surface|Laptop|Notebook", model, re.I):',
    '    it_type = "Laptop"',
    'elif not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY") and not glob.glob("/usr/share/xsessions/*.desktop"):',
    '    it_type = "Server"',
    '',
    'logged_in_user = os.environ.get("SUDO_USER") or os.environ.get("USER") or run(["whoami"])',
    '',
    '# Collect meaningful installed applications (Snaps + manual apt/dpkg or rpm packages, filtering noisy lib*)',
    'software_map = {}',
    'snap_out = run(["snap", "list"])',
    'if snap_out:',
    '    for line in snap_out.splitlines()[1:]:',
    '        cols = line.split()',
    '        if len(cols) >= 2 and cols[0] not in {"core", "core18", "core20", "core22", "core24", "bare", "snapd"}:',
    '            pub = cols[4] if len(cols) >= 5 else None',
    '            software_map[cols[0].lower()] = {"name": cols[0], "version": cols[1], "publisher": pub}',
    'dpkg_out = run(["dpkg-query", "-W", "-f=${Package}\\t${Version}\\n"])',
    'if dpkg_out:',
    '    manual_set = set(run(["apt-mark", "showmanual"]).splitlines())',
    '    for line in dpkg_out.splitlines():',
    '        parts = line.split("\\t", 1)',
    '        if len(parts) != 2:',
    '            continue',
    '        pkg, ver = parts',
    '        if manual_set and pkg not in manual_set:',
    '            continue',
    '        if pkg.startswith(("lib", "linux-headers", "linux-modules", "fonts-", "language-pack")):',
    '            continue',
    '        if pkg.lower() not in software_map:',
    '            software_map[pkg.lower()] = {"name": pkg, "version": ver, "publisher": None}',
    'else:',
    '    rpm_out = run(["rpm", "-qa", "--qf", "%{NAME}\\t%{VERSION}-%{RELEASE}\\t%{VENDOR}\\n"])',
    '    for line in rpm_out.splitlines():',
    '        parts = line.split("\\t")',
    '        if len(parts) >= 2 and not parts[0].startswith(("lib", "kernel-")):',
    '            software_map[parts[0].lower()] = {"name": parts[0], "version": parts[1], "publisher": parts[2] if len(parts) > 2 else None}',
    'software = sorted(software_map.values(), key=lambda x: x["name"].lower())[:180]',
    '',
    'device = {',
    '    "source": "windows_agent",',
    '    "hostname": hostname,',
    '    "ip_address": ip_addr or None,',
    '    "mac_address": mac_addr or None,',
    '    "serial_number": serial,',
    '    "manufacturer": manufacturer or None,',
    '    "model": model or None,',
    '    "it_type": it_type,',
    '    "operating_system": os_name or None,',
    '    "os_version": os_version or None,',
    '    "cpu": cpu_model or None,',
    '    "ram": ram_size,',
    '    "storage": storage_str,',
    '    "gpu": gpu_name or None,',
    '    "domain": domain_name or "WORKGROUP",',
    '    "antivirus": None,',
    '    "logged_in_user": logged_in_user or None,',
    '    "open_ports": open_ports_str or None,',
    '    "installed_software": software,',
    '    "last_seen_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),',
    '}',
    '',
    'print(json.dumps({"devices": [device]}, ensure_ascii=False))',
    'PY',
    '',
    'echo "[2/2] Uploading specs to CM Asset 360..."',
    'HTTP_CODE="$(curl -sS -o "$TMP_RESP" -w "%{http_code}" \\',
    '  -X POST "$ENDPOINT" \\',
    '  -H "Content-Type: application/json" \\',
    '  -H "x-agent-token: $TOKEN" \\',
    '  --data-binary "@$TMP_JSON" || echo "000")"',
    '',
    'echo',
    'if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then',
    '  echo "[OK] Upload completed! You can now refresh CM Asset 360."',
    '  pause_if_tty',
    '  exit 0',
    'else',
    '  echo "[ERROR] Failed to send specs (HTTP $HTTP_CODE). Check internet connection or AGENT_INGEST_TOKEN."',
    '  if [ -s "$TMP_RESP" ]; then',
    '    echo "Response:"',
    '    cat "$TMP_RESP"',
    '    echo',
    '  fi',
    '  pause_if_tty',
    '  exit 1',
    'fi',
    '',
  ];
  return lines.join('\n');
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
