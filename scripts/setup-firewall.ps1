$ErrorActionPreference = 'Stop'
$RuleName = 'Pharmacy Manager TCP 4174 (Local Network + Tailscale)'
$RemoteAddresses = @('LocalSubnet', '100.64.0.0/10')

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Administrator permission is required. Run SETUP_LOCAL_NETWORK.cmd and approve the Windows prompt.'
}

$legacyNames = @(
  'Pharmacy Manager TCP 4173 (Tailscale)',
  'Pharmacy Manager TCP 4173 (Trusted Local Network)',
  'Pharmacy Manager TCP 4174 (Tailscale + Local Network)',
  'Pharmacy Manager TCP 4174 (Tailscale only)'
)
foreach ($name in $legacyNames) {
  Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
}
Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4174 -RemoteAddress $RemoteAddresses -Profile Any -Enabled True -EdgeTraversalPolicy Block | Out-Null
$rule = Get-NetFirewallRule -DisplayName $RuleName -ErrorAction Stop
$portFilter = $rule | Get-NetFirewallPortFilter
$addressFilter = $rule | Get-NetFirewallAddressFilter
$addressDifference = Compare-Object -ReferenceObject ($RemoteAddresses | Sort-Object) -DifferenceObject (@($addressFilter.RemoteAddress) | Sort-Object)
if ($rule.Enabled -ne 'True' -or $rule.Direction -ne 'Inbound' -or $rule.Action -ne 'Allow' -or
    $portFilter.Protocol -ne 'TCP' -or [string]$portFilter.LocalPort -ne '4174' -or
    $addressDifference) {
  throw 'Windows did not retain the expected Pharmacy Manager private-network firewall rule.'
}
Write-Host 'Nearby-device access enabled for the directly connected local subnet and Tailscale on TCP 4174.' -ForegroundColor Green
Write-Host 'This rule does not allow access from arbitrary private subnets or public internet addresses.' -ForegroundColor Green
