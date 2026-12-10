using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using WinNet.Core;

namespace WinNet.Service;

/// <summary>
/// Live Windows OS adapter enumeration, running executable discovery, and safe hosts file writer.
/// </summary>
public sealed class WindowsNetworkInventory
{
    public IReadOnlyList<AdapterDescriptor> EnumerateLiveAdapters()
    {
        var results = new List<AdapterDescriptor>();
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
            var ipProps = nic.GetIPProperties();
            var ipv4 = ipProps.UnicastAddresses
                .FirstOrDefault(u => u.Address.AddressFamily == AddressFamily.InterNetwork)?.Address.ToString() ?? string.Empty;
            var ipv6 = ipProps.UnicastAddresses
                .FirstOrDefault(u => u.Address.AddressFamily == AddressFamily.InterNetworkV6)?.Address.ToString() ?? string.Empty;
            var dns = ipProps.DnsAddresses.Select(d => d.ToString()).ToList();

            var status = nic.OperationalStatus switch
            {
                OperationalStatus.Up => AdapterStatus.Up,
                OperationalStatus.Dormant or OperationalStatus.LowerLayerDown => AdapterStatus.Degraded,
                _ => AdapterStatus.Down
            };

            var typeLabel = nic.NetworkInterfaceType switch
            {
                NetworkInterfaceType.Wireless80211 => "Wi-Fi",
                NetworkInterfaceType.Tunnel => "VPN",
                _ => nic.Description.Contains("NDIS", StringComparison.OrdinalIgnoreCase)
                    ? "USB Tethering"
                    : "Ethernet"
            };

            results.Add(new AdapterDescriptor(
                Id: nic.Id,
                InterfaceAlias: nic.Name,
                Type: typeLabel,
                Status: status,
                Ipv4Address: ipv4,
                Ipv6Address: ipv6,
                DnsServers: dns,
                Metric: 25,
                LinkSpeedMbps: (int)Math.Max(1, nic.Speed / 1_000_000)
            ));
        }
        return results;
    }

    public IReadOnlyList<DiscoveredApplication> DiscoverRunningApplications()
    {
        var seen = new Dictionary<string, DiscoveredApplication>(StringComparer.OrdinalIgnoreCase);
        foreach (var proc in Process.GetProcesses())
        {
            try
            {
                var path = proc.MainModule?.FileName;
                if (string.IsNullOrWhiteSpace(path)) continue;
                if (!seen.ContainsKey(path))
                {
                    seen[path] = new DiscoveredApplication(proc.ProcessName, path, proc.Id);
                }
            }
            catch
            {
                // Protected system processes may deny MainModule access; skip safely
            }
            finally
            {
                proc.Dispose();
            }
        }
        return seen.Values.OrderBy(a => a.ProcessName).ToList();
    }

    public static async Task WriteHostsFileSafelyAsync(string content, CancellationToken ct)
    {
        var systemDir = Environment.GetFolderPath(Environment.SpecialFolder.System);
        var hostsPath = Path.GetFullPath(Path.Combine(systemDir, "drivers", "etc", "hosts"));
        var expectedRoot = Path.GetFullPath(Path.Combine(systemDir, "drivers", "etc")) + Path.DirectorySeparatorChar;

        if (!hostsPath.StartsWith(expectedRoot, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Resolved hosts path failed directory confinement check.");
        }

        var backupPath = hostsPath + ".winnet.bak";
        if (File.Exists(hostsPath))
        {
            File.Copy(hostsPath, backupPath, overwrite: true);
        }

        var tempPath = hostsPath + ".winnet.tmp";
        await File.WriteAllTextAsync(tempPath, content, ct);
        File.Move(tempPath, hostsPath, overwrite: true);
    }
}

public sealed record DiscoveredApplication(string ProcessName, string ExecutablePath, int Pid);
