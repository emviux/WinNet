using System.Diagnostics;
using System.Net.NetworkInformation;
using System.ServiceProcess;
using Microsoft.Extensions.Logging;
using WinNet.Core;

namespace WinNet.Service;

/// <summary>
/// Provider-independent Windows VPN discovery service.
/// Detects installed VPN clients, running VPN helper processes, Windows services, and active
/// virtual tunnel adapters (Wintun, WireGuard, OpenVPN TAP/DCO, Windscribe, Windows RAS/IKEv2)
/// WITHOUT ever accessing, reading, or storing VPN credentials or private keys.
/// </summary>
public sealed class VpnDiscoveryService
{
    private readonly ILogger<VpnDiscoveryService> _logger;

    private sealed record KnownProviderSignature(
        string Id,
        string Name,
        string Vendor,
        string[] ExecutableHints,
        string[] ServiceHints,
        string[] AdapterDescriptionHints,
        string DefaultProtocol,
        bool SupportsMultiInterfaceTransport);

    private static readonly KnownProviderSignature[] Signatures =
    {
        new(
            "vpn-windscribe",
            "Windscribe VPN",
            "Windscribe",
            new[]
            {
                @"C:\Program Files\Windscribe\Windscribe.exe",
                @"C:\Program Files\Windscribe\WindscribeService.exe",
                @"C:\Program Files (x86)\Windscribe\Windscribe.exe"
            },
            new[] { "WindscribeService" },
            new[] { "windscribe", "windscribewireguard", "windscribewintun", "windscribe ikev2" },
            "WireGuard",
            false),
        new(
            "vpn-wireguard",
            "WireGuard Official",
            "WireGuard",
            new[]
            {
                @"C:\Program Files\WireGuard\wireguard.exe"
            },
            new[] { "WireGuardManager", "WireGuardTunnel$" },
            new[] { "wireguard tunnel", "wintun" },
            "WireGuard",
            false),
        new(
            "vpn-openvpn",
            "OpenVPN / OpenVPN Connect",
            "OpenVPN",
            new[]
            {
                @"C:\Program Files\OpenVPN\bin\openvpn.exe",
                @"C:\Program Files\OpenVPN Connect\OpenVPNConnect.exe",
                @"C:\Program Files\OpenVPN\bin\openvpn-gui.exe"
            },
            new[] { "OpenVPNService", "OpenVPNServiceInteractive", "ovpnagent" },
            new[] { "tap-windows", "openvpn data channel offload", "wintun" },
            "OpenVPN-UDP",
            false),
        new(
            "vpn-windows-ras",
            "Windows Built-In VPN (IKEv2 / SSTP / L2TP)",
            "WindowsBuiltIn",
            new[]
            {
                @"C:\Windows\System32\svchost.exe"
            },
            new[] { "RasMan", "IKEEXT" },
            new[] { "wan miniport (ikev2)", "wan miniport (sstp)", "wan miniport (l2tp)" },
            "IKEv2",
            false)
    };

    public VpnDiscoveryService(ILogger<VpnDiscoveryService> logger)
    {
        _logger = logger;
    }

    public IReadOnlyList<VpnProviderProfile> DiscoverInstalledAndActiveVpns()
    {
        var results = new List<VpnProviderProfile>();
        if (!OperatingSystem.IsWindows())
        {
            return results;
        }

        var interfaces = NetworkInterface.GetAllNetworkInterfaces();
        var runningProcesses = SafeEnumerateProcessPaths();
        var services = SafeEnumerateServices();

        foreach (var sig in Signatures)
        {
            var matchedAdapter = interfaces.FirstOrDefault(ni =>
                sig.AdapterDescriptionHints.Any(h =>
                    ni.Description.Contains(h, StringComparison.OrdinalIgnoreCase) ||
                    ni.Name.Contains(h, StringComparison.OrdinalIgnoreCase)));

            var existingExes = sig.ExecutableHints
                .Where(File.Exists)
                .Concat(runningProcesses.Where(p =>
                    sig.ExecutableHints.Any(h => string.Equals(h, p, StringComparison.OrdinalIgnoreCase))))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var matchedServices = services
                .Where(s => sig.ServiceHints.Any(h =>
                    s.StartsWith(h, StringComparison.OrdinalIgnoreCase)))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var isDetected = matchedAdapter is not null || existingExes.Count > 0 || matchedServices.Count > 0;
            if (!isDetected) continue;

            var connectionState = matchedAdapter?.OperationalStatus switch
            {
                OperationalStatus.Up => VpnConnectionState.Connected,
                OperationalStatus.Dormant => VpnConnectionState.Connecting,
                OperationalStatus.Down => VpnConnectionState.Disconnected,
                _ => VpnConnectionState.Unknown
            };

            var integrationStatus = connectionState == VpnConnectionState.Connected
                ? "ConnectedAndUsable"
                : existingExes.Count > 0 || matchedServices.Count > 0
                    ? "Detected"
                    : "RequiresManualConfiguration";

            var primaryExe = existingExes.FirstOrDefault() ?? sig.ExecutableHints[0];
            var helpers = existingExes.Skip(1).ToList();

            results.Add(new VpnProviderProfile(
                Id: sig.Id,
                Name: sig.Name,
                Vendor: sig.Vendor,
                IntegrationStatus: integrationStatus,
                ConnectionState: connectionState,
                VirtualAdapterId: matchedAdapter?.Id,
                ClientExecutablePath: primaryExe,
                ServiceNames: matchedServices,
                HelperExecutablePaths: helpers,
                TunnelProtocol: sig.DefaultProtocol,
                SupportsMultiInterfaceTransport: sig.SupportsMultiInterfaceTransport));
        }

        _logger.LogInformation("Discovered {Count} Windows VPN provider(s) without accessing credentials.", results.Count);
        return results;
    }

    private static List<string> SafeEnumerateProcessPaths()
    {
        var paths = new List<string>();
        foreach (var proc in Process.GetProcesses())
        {
            try
            {
                var path = proc.MainModule?.FileName;
                if (!string.IsNullOrWhiteSpace(path))
                {
                    paths.Add(path);
                }
            }
            catch
            {
                // Protected / elevated process without access rights
            }
            finally
            {
                proc.Dispose();
            }
        }
        return paths;
    }

    private static List<string> SafeEnumerateServices()
    {
        try
        {
            return ServiceController.GetServices()
                .Select(s => s.ServiceName)
                .ToList();
        }
        catch
        {
            return new List<string>();
        }
    }
}
