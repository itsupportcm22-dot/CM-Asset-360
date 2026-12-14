<#
.SYNOPSIS
  CM Asset 360 - Windows Hardware & Software Inventory Collector
.DESCRIPTION
  Collects complete IT asset inventory (Hostname, IP, MAC, Serial, Manufacturer, Model,
  CPU, RAM, Storage, GPU, OS, Domain, Antivirus, Logged-in User, Installed Software)
  and either prints JSON, saves to a JSON file, or pushes to CM Asset 360 Local Server / Supabase Edge Function.
.EXAMPLE
  # Test locally and print JSON
  powershell -ExecutionPolicy Bypass -File .\collect-windows-asset.ps1 -JsonOnly
.EXAMPLE
  # Push to IT Local Server or Supabase Edge Function (e.g. via GPO Startup Script / Scheduled Task)
  powershell -ExecutionPolicy Bypass -File .\collect-windows-asset.ps1 -Endpoint "http://192.168.10.5:5173/api/lan/ingest" -Token "YOUR_TOKEN"
.EXAMPLE
  # Sweep multiple domain PCs from IT workstation and push all results
  powershell -ExecutionPolicy Bypass -File .\collect-windows-asset.ps1 -Computers PC-01,PC-02 -Endpoint "http://127.0.0.1:5173/api/lan/ingest"
.EXAMPLE
  # Offline export to JSON file for USB import
  powershell -ExecutionPolicy Bypass -File .\collect-windows-asset.ps1 -OutFile ".\pc-inventory.json"
#>
param(
  [string]$Endpoint = "",
  [string]$Token = "",
  [string]$OutFile = "",
  [string[]]$Computers = @(),
  [switch]$FromAD,
  [switch]$JsonOnly
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$CollectBlock = {
  $ErrorActionPreference = "SilentlyContinue"
  $cs   = Get-CimInstance Win32_ComputerSystem
  $bios = Get-CimInstance Win32_BIOS
  $os   = Get-CimInstance Win32_OperatingSystem
  $cpu  = Get-CimInstance Win32_Processor | Select-Object -First 1
  $enc  = Get-CimInstance Win32_SystemEnclosure | Select-Object -First 1
  $gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -and $_.Name -notmatch 'Basic Display' })
  $disks = @(Get-CimInstance Win32_DiskDrive | Where-Object { $_.Size -gt 0 })

  # Pick active private IPv4 NIC (strongly prefer physical NIC with DefaultIPGateway over WSL/Hyper-V/Virtual adapters)
  $nics = @(Get-CimInstance Win32_NetworkAdapterConfiguration | Where-Object { $_.IPEnabled -eq $true -and $_.MACAddress })
  $sortedNics = @(
    $nics | Sort-Object -Property `
      @{ Expression = { if ($_.DefaultIPGateway) { 0 } else { 1 } } }, `
      @{ Expression = { if ($_.Description -match 'Hyper-V|WSL|Virtual|VMware|VirtualBox|Loopback|TAP|Bluetooth') { 1 } else { 0 } } }
  )
  $primaryNic = $null
  $primaryIp = $null
  foreach ($nic in $sortedNics) {
    foreach ($ip in @($nic.IPAddress)) {
      if ($ip -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)') {
        $primaryNic = $nic
        $primaryIp = $ip
        break
      }
    }
    if ($primaryNic) { break }
  }
  if (-not $primaryNic -and $nics.Count -gt 0) {
    $primaryNic = $nics[0]
    $primaryIp = @($primaryNic.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' }) | Select-Object -First 1
  }

  $mac = $null
  if ($primaryNic -and $primaryNic.MACAddress) {
    $mac = ($primaryNic.MACAddress.Trim() -replace '-', ':').ToUpper()
  }

  # Classify Laptop / Desktop / Server
  $laptopChassis = @(8, 9, 10, 11, 14, 30, 31, 32)
  $chassisTypes = @($enc.ChassisTypes)
  $itType = "Desktop"
  if ($os.ProductType -in @(2, 3)) {
    $itType = "Server"
  } elseif (($chassisTypes | Where-Object { $laptopChassis -contains $_ }).Count -gt 0) {
    $itType = "Laptop"
  } elseif ($cs.Model -match 'ThinkPad|Latitude|EliteBook|ProBook|MacBook|XPS|ZenBook|IdeaPad|Surface|Laptop|Notebook') {
    $itType = "Laptop"
  }

  # Format RAM and Storage
  $ramGb = if ($cs.TotalPhysicalMemory) { [math]::Round($cs.TotalPhysicalMemory / 1GB) } else { 0 }
  $diskSummary = ($disks | ForEach-Object {
    $gb = [math]::Round($_.Size / 1GB)
    $sizeText = if ($gb -ge 1000) { "$([math]::Round($gb / 1000, 1)) TB" } else { "$gb GB" }
    $label = if ($_.MediaType -match 'SSD|Solid' -or $_.Model -match 'NVMe|SSD') { 'SSD' } else { 'HDD' }
    "$sizeText $label"
  }) -join ' + '

  # Antivirus (Windows Security Center)
  $avList = @(Get-CimInstance -Namespace root\SecurityCenter2 -ClassName AntiVirusProduct | Select-Object -ExpandProperty displayName -Unique)
  $av = ($avList | Where-Object { $_ }) -join ', '

  # Installed software (64-bit & 32-bit HKLM Uninstall)
  $regPaths = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  $software = @(
    Get-ItemProperty $regPaths |
      Where-Object { $_.DisplayName -and -not $_.SystemComponent -and $_.DisplayName -notmatch '^(Update for|Security Update|Hotfix)' } |
      Sort-Object DisplayName -Unique |
      Select-Object -First 150 |
      ForEach-Object {
        [PSCustomObject]@{
          name      = [string]$_.DisplayName
          version   = if ($_.DisplayVersion) { [string]$_.DisplayVersion } else { $null }
          publisher = if ($_.Publisher) { [string]$_.Publisher } else { $null }
        }
      }
  )

  $serial = if ($bios.SerialNumber) { $bios.SerialNumber.Trim() } else { $null }
  if ($serial -match '^(To Be Filled|Default|None|0+|N/A|System Serial Number)$') { $serial = $null }

  [PSCustomObject]@{
    source             = 'windows_agent'
    hostname           = $env:COMPUTERNAME
    ip_address         = $primaryIp
    mac_address        = $mac
    serial_number      = $serial
    manufacturer       = if ($cs.Manufacturer) { $cs.Manufacturer.Trim() } else { $null }
    model              = if ($cs.Model) { $cs.Model.Trim() } else { $null }
    it_type            = $itType
    operating_system   = if ($os.Caption) { $os.Caption.Trim() } else { $null }
    os_version         = if ($os.Version) { "$($os.Version) (Build $($os.BuildNumber))" } else { $null }
    cpu                = if ($cpu.Name) { ($cpu.Name -replace '\s+', ' ').Trim() } else { $null }
    ram                = if ($ramGb -gt 0) { "${ramGb} GB" } else { $null }
    storage            = if ($diskSummary) { $diskSummary } else { $null }
    gpu                = if ($gpus.Count -gt 0) { ($gpus | Select-Object -ExpandProperty Name -Unique) -join ' / ' } else { $null }
    domain             = if ($cs.PartOfDomain) { $cs.Domain } else { 'WORKGROUP' }
    antivirus          = if ($av) { $av } else { $null }
    logged_in_user     = if ($cs.UserName) { $cs.UserName } else { $env:USERNAME }
    installed_software = $software
    last_seen_at       = (Get-Date).ToUniversalTime().ToString('o')
  }
}

$targets = @()
if ($FromAD) {
  Import-Module ActiveDirectory -ErrorAction SilentlyContinue
  $adComps = Get-ADComputer -Filter 'Enabled -eq $true' | Select-Object -ExpandProperty Name
  if ($adComps) { $targets += $adComps }
}
if ($Computers.Count -gt 0) {
  $targets += $Computers
}

$cred = $null
if ($env:CM_REMOTE_USER -and $env:CM_REMOTE_PASS) {
  $secPass = ConvertTo-SecureString $env:CM_REMOTE_PASS -AsPlainText -Force
  $cred = New-Object System.Management.Automation.PSCredential ($env:CM_REMOTE_USER, $secPass)
}

function Collect-ViaCimDcom {
  param([string]$ComputerName, $Credential)
  $session = $null
  try {
    $opt = New-CimSessionOption -Protocol Dcom
    $sp = @{ ComputerName = $ComputerName; SessionOption = $opt; ErrorAction = 'Stop' }
    if ($Credential) { $sp.Credential = $Credential }
    $session = New-CimSession @sp

    $cs   = Get-CimInstance -CimSession $session -ClassName Win32_ComputerSystem -ErrorAction Stop
    $bios = Get-CimInstance -CimSession $session -ClassName Win32_BIOS -ErrorAction SilentlyContinue
    $os   = Get-CimInstance -CimSession $session -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
    $cpu  = Get-CimInstance -CimSession $session -ClassName Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
    $enc  = Get-CimInstance -CimSession $session -ClassName Win32_SystemEnclosure -ErrorAction SilentlyContinue | Select-Object -First 1
    $gpus = @(Get-CimInstance -CimSession $session -ClassName Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name -and $_.Name -notmatch 'Basic Display' })
    $disks = @(Get-CimInstance -CimSession $session -ClassName Win32_DiskDrive -ErrorAction SilentlyContinue | Where-Object { $_.Size -gt 0 })
    $nics = @(Get-CimInstance -CimSession $session -ClassName Win32_NetworkAdapterConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPEnabled -eq $true -and $_.MACAddress })

    $sortedNics = @(
      $nics | Sort-Object -Property `
        @{ Expression = { if ($_.DefaultIPGateway) { 0 } else { 1 } } }, `
        @{ Expression = { if ($_.Description -match 'Hyper-V|WSL|Virtual|VMware|VirtualBox|Loopback|TAP|Bluetooth') { 1 } else { 0 } } }
    )
    $primaryNic = $null
    $primaryIp = $null
    foreach ($nic in $sortedNics) {
      foreach ($ip in @($nic.IPAddress)) {
        if ($ip -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)') {
          $primaryNic = $nic
          $primaryIp = $ip
          break
        }
      }
      if ($primaryNic) { break }
    }
    $mac = if ($primaryNic) { ($primaryNic.MACAddress -replace '-', ':').ToUpper() } else { $null }
    $chassis = @($enc.ChassisTypes)
    $itType = 'Desktop'
    if ($os.ProductType -in 2, 3) { $itType = 'Server' }
    elseif ($chassis | Where-Object { $_ -in 8, 9, 10, 11, 12, 14, 18, 21, 30, 31, 32 }) { $itType = 'Laptop' }
    elseif ($cs.Model -match 'ThinkPad|Latitude|EliteBook|ProBook|MacBook|XPS|ZenBook|IdeaPad|Surface|Laptop|Notebook') { $itType = 'Laptop' }

    $ramGb = if ($cs.TotalPhysicalMemory) { [math]::Round($cs.TotalPhysicalMemory / 1GB) } else { 0 }
    $diskSummary = ($disks | ForEach-Object {
      $gb = [math]::Round($_.Size / 1GB)
      $sizeText = if ($gb -ge 1000) { "$([math]::Round($gb / 1000, 1)) TB" } else { "$gb GB" }
      $type = if ($_.MediaType -match 'SSD|Solid' -or $_.Model -match 'SSD|NVMe') { 'SSD' } else { 'HDD' }
      "$sizeText $type"
    }) -join ' + '

    $av = $null
    try {
      $avList = @(Get-CimInstance -CimSession $session -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction SilentlyContinue | Select-Object -ExpandProperty displayName -Unique)
      if ($avList.Count -gt 0) { $av = ($avList -join ', ') }
    } catch {}

    $serial = if ($bios.SerialNumber) { $bios.SerialNumber.Trim() } else { $null }
    if ($serial -match '^(To Be Filled|Default string|System Serial|None|0+|N/A)') { $serial = $null }

    return [PSCustomObject]@{
      source             = 'windows_agent'
      hostname           = if ($cs.Name) { $cs.Name.Trim() } else { $ComputerName }
      ip_address         = if ($primaryIp) { $primaryIp } elseif ($ComputerName -match '^\d+\.') { $ComputerName } else { $null }
      mac_address        = $mac
      serial_number      = $serial
      manufacturer       = if ($cs.Manufacturer) { $cs.Manufacturer.Trim() } else { $null }
      model              = if ($cs.Model) { $cs.Model.Trim() } else { $null }
      it_type            = $itType
      operating_system   = if ($os.Caption) { $os.Caption.Trim() } else { $null }
      os_version         = if ($os.Version) { "$($os.Version) (Build $($os.BuildNumber))" } else { $null }
      cpu                = if ($cpu.Name) { ($cpu.Name -replace '\s+', ' ').Trim() } else { $null }
      ram                = if ($ramGb -gt 0) { "${ramGb} GB" } else { $null }
      storage            = if ($diskSummary) { $diskSummary } else { $null }
      gpu                = if ($gpus.Count -gt 0) { ($gpus | Select-Object -ExpandProperty Name -Unique) -join ' / ' } else { $null }
      domain             = if ($cs.PartOfDomain) { $cs.Domain } else { 'WORKGROUP' }
      antivirus          = if ($av) { $av } else { $null }
      logged_in_user     = if ($cs.UserName) { $cs.UserName } else { $null }
      installed_software = @()
      last_seen_at       = (Get-Date).ToUniversalTime().ToString('o')
    }
  } finally {
    if ($session) { Remove-CimSession -CimSession $session -ErrorAction SilentlyContinue }
  }
}

$results = @()
$lastRemoteErr = $null
if ($targets.Count -gt 0) {
  foreach ($comp in ($targets | Select-Object -Unique)) {
    if (-not $JsonOnly) { Write-Host "Collecting $comp ..." }
    $item = $null
    try {
      $invokeParams = @{
        ComputerName = $comp
        ScriptBlock  = $CollectBlock
        ErrorAction  = 'Stop'
      }
      if ($cred) { $invokeParams.Credential = $cred }
      $item = Invoke-Command @invokeParams
    } catch {
      $lastRemoteErr = $_.Exception.Message
      # Fallback to classic WMI over DCOM (works on domain PCs even when WinRM is disabled)
      try {
        $item = Collect-ViaCimDcom -ComputerName $comp -Credential $cred
      } catch {
        $lastRemoteErr = $_.Exception.Message
        if (-not $JsonOnly) { Write-Warning "Failed to collect ${comp}: $lastRemoteErr" }
      }
    }
    if ($item) { $results += $item }
  }
  if ($JsonOnly -and $results.Count -eq 0) {
    [Console]::Error.WriteLine("REMOTE_COLLECT_FAILED: $lastRemoteErr")
    exit 1
  }
} else {
  $results += (& $CollectBlock)
}

$payloadObj = if ($results.Count -eq 1 -and $JsonOnly) { $results[0] } else { [PSCustomObject]@{ devices = $results } }
$json = $payloadObj | ConvertTo-Json -Depth 5 -Compress

if ($OutFile) {
  $json | Set-Content -Path $OutFile -Encoding UTF8
  if (-not $JsonOnly) { Write-Host "Saved $($results.Count) device(s) to $OutFile" }
}

if ($Endpoint) {
  # Ensure TLS 1.2+ on Windows PowerShell 5.1 (.NET 4.x) when posting to Supabase HTTPS endpoints.
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch {}
  $headers = @{ 'Content-Type' = 'application/json; charset=utf-8' }
  if ($Token) { $headers['x-agent-token'] = $Token }
  $utf8Bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  try {
    $resp = Invoke-RestMethod -Uri $Endpoint -Method Post -Headers $headers -Body $utf8Bytes -ErrorAction Stop
    if (-not $JsonOnly) { Write-Host "Uploaded $($results.Count) device(s) to $Endpoint -> $($resp | ConvertTo-Json -Compress)" }
  } catch {
    [Console]::Error.WriteLine("UPLOAD_FAILED: $($_.Exception.Message)")
    exit 1
  }
}

if ($JsonOnly -or (-not $OutFile -and -not $Endpoint)) {
  Write-Output $json
}
