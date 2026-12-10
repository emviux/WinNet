using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging;
using WinNet.Core;

namespace WinNet.Service;

/// <summary>
/// Live running-process network monitor and graceful socket reconnect utility.
/// Uses Windows IP Helper APIs (GetExtendedTcpTable / GetExtendedUdpTable) to correlate active
/// TCP/UDP sockets to canonical process identities (PID + StartTimeUtc + ExecutablePath) so
/// PID reuse never causes misrouting. Supports optional graceful TCP socket reset via SetTcpEntry
/// (MIB_TCP_STATE_DELETE_TCB) without ever terminating user applications.
/// </summary>
public sealed class LiveProcessMonitor
{
    private readonly ILogger<LiveProcessMonitor> _logger;

    public LiveProcessMonitor(ILogger<LiveProcessMonitor> logger)
    {
        _logger = logger;
    }

    public IReadOnlyList<RunningProcessDescriptor> EnumerateRunningNetworkProcesses(
        IReadOnlyList<VpnProviderProfile> vpnProviders)
    {
        var results = new List<RunningProcessDescriptor>();
        if (!OperatingSystem.IsWindows())
        {
            return results;
        }

        var tcpCountsByPid = ReadTcpSocketCountsByPid();
        var udpCountsByPid = ReadUdpSocketCountsByPid();

        foreach (var proc in Process.GetProcesses())
        {
            try
            {
                var exePath = proc.MainModule?.FileName;
                if (string.IsNullOrWhiteSpace(exePath)) continue;

                var startUtc = proc.StartTime.ToUniversalTime();
                var tcpCount = tcpCountsByPid.GetValueOrDefault(proc.Id, 0);
                var udpCount = udpCountsByPid.GetValueOrDefault(proc.Id, 0);
                var totalSockets = tcpCount + udpCount;
                var isVpn = PolicyEvaluator.IsVpnClientExecutable(exePath, vpnProviders);

                if (totalSockets == 0 && !isVpn) continue;

                var vpnMatch = vpnProviders.FirstOrDefault(v =>
                    string.Equals(v.ClientExecutablePath, exePath, StringComparison.OrdinalIgnoreCase) ||
                    v.HelperExecutablePaths.Any(h => string.Equals(h, exePath, StringComparison.OrdinalIgnoreCase)));

                results.Add(new RunningProcessDescriptor(
                    Pid: proc.Id,
                    ProcessStartTimeUtc: startUtc.ToString("O"),
                    ParentPid: null,
                    AppName: proc.ProcessName,
                    ExecutablePath: exePath,
                    IsVpnClientProcess: isVpn,
                    VpnProviderId: vpnMatch?.Id,
                    IsChildProcess: false,
                    ActiveSocketCount: totalSockets,
                    ExistingConnectionsOnOldPath: 0,
                    MeasuredAdapterId: null,
                    EnforcementStatus: "NotApplied",
                    Source: "NativeIpHelperApi"));
            }
            catch
            {
                // System / PPL protected processes cannot be queried for MainModule or StartTime
            }
            finally
            {
                proc.Dispose();
            }
        }

        return results.OrderByDescending(p => p.ActiveSocketCount).ToList();
    }

    /// <summary>
    /// Safely resets established TCP sockets owned by the verified (PID + StartTimeUtc + Path)
    /// process using SetTcpEntry(MIB_TCP_STATE_DELETE_TCB) so the app reconnects over the newly
    /// enforced route WITHOUT terminating the process.
    /// </summary>
    public (bool Success, int ResetSockets, string Message) ReconnectProcessSocketsSafely(
        ProcessIdentity expectedIdentity)
    {
        if (!OperatingSystem.IsWindows())
        {
            return (false, 0, "Graceful TCP socket reconnect requires Windows 10/11.");
        }

        Process? proc = null;
        try
        {
            proc = Process.GetProcessById(expectedIdentity.Pid);
            var actualPath = proc.MainModule?.FileName ?? string.Empty;
            var actualIdentity = new ProcessIdentity(
                proc.Id,
                proc.StartTime.ToUniversalTime(),
                actualPath);

            if (!PolicyEvaluator.VerifyProcessIdentityMatch(expectedIdentity, actualIdentity))
            {
                return (false, 0,
                    $"PID-reuse guard triggered: PID {expectedIdentity.Pid} no longer matches expected start time or canonical executable path.");
            }

            var rows = ReadEstablishedTcpRowsForPid(expectedIdentity.Pid);
            var resetCount = 0;

            foreach (var row in rows)
            {
                var deleteRow = new MIB_TCPROW
                {
                    dwState = MIB_TCP_STATE_DELETE_TCB,
                    dwLocalAddr = row.dwLocalAddr,
                    dwLocalPort = row.dwLocalPort,
                    dwRemoteAddr = row.dwRemoteAddr,
                    dwRemotePort = row.dwRemotePort
                };

                var status = SetTcpEntry(ref deleteRow);
                if (status == 0)
                {
                    resetCount++;
                }
            }

            _logger.LogInformation(
                "Gracefully reset {ResetCount} TCP socket(s) for PID {Pid} ({Exe}) without terminating process.",
                resetCount,
                expectedIdentity.Pid,
                actualPath);

            return (true, resetCount,
                $"Gracefully closed {resetCount} established TCP socket(s) for PID {expectedIdentity.Pid}; process remains running and new sockets follow the updated route.");
        }
        catch (ArgumentException)
        {
            return (false, 0, $"Process PID {expectedIdentity.Pid} is no longer running.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Socket reconnect failed for PID {Pid}.", expectedIdentity.Pid);
            return (false, 0, $"Socket reconnect failed: {ex.Message}");
        }
        finally
        {
            proc?.Dispose();
        }
    }

    private static Dictionary<int, int> ReadTcpSocketCountsByPid()
    {
        var counts = new Dictionary<int, int>();
        var rows = ReadAllTcpRows();
        foreach (var row in rows)
        {
            var pid = unchecked((int)row.dwOwningPid);
            counts[pid] = counts.GetValueOrDefault(pid, 0) + 1;
        }
        return counts;
    }

    private static Dictionary<int, int> ReadUdpSocketCountsByPid()
    {
        var counts = new Dictionary<int, int>();
        var bufferSize = 0;
        _ = GetExtendedUdpTable(IntPtr.Zero, ref bufferSize, false, AF_INET, UDP_TABLE_OWNER_PID, 0);
        if (bufferSize <= 0) return counts;

        var buffer = Marshal.AllocHGlobal(bufferSize);
        try
        {
            if (GetExtendedUdpTable(buffer, ref bufferSize, false, AF_INET, UDP_TABLE_OWNER_PID, 0) != 0)
            {
                return counts;
            }

            var rowCount = Marshal.ReadInt32(buffer);
            var rowPtr = IntPtr.Add(buffer, sizeof(int));
            var rowSize = Marshal.SizeOf<MIB_UDPROW_OWNER_PID>();
            for (var i = 0; i < rowCount; i++)
            {
                var row = Marshal.PtrToStructure<MIB_UDPROW_OWNER_PID>(rowPtr);
                var pid = unchecked((int)row.dwOwningPid);
                counts[pid] = counts.GetValueOrDefault(pid, 0) + 1;
                rowPtr = IntPtr.Add(rowPtr, rowSize);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
        return counts;
    }

    private static List<MIB_TCPROW_OWNER_PID> ReadEstablishedTcpRowsForPid(int pid)
    {
        return ReadAllTcpRows()
            .Where(r => unchecked((int)r.dwOwningPid) == pid && r.dwState == MIB_TCP_STATE_ESTAB)
            .ToList();
    }

    private static List<MIB_TCPROW_OWNER_PID> ReadAllTcpRows()
    {
        var rows = new List<MIB_TCPROW_OWNER_PID>();
        var bufferSize = 0;
        _ = GetExtendedTcpTable(IntPtr.Zero, ref bufferSize, false, AF_INET, TCP_TABLE_OWNER_PID_ALL, 0);
        if (bufferSize <= 0) return rows;

        var buffer = Marshal.AllocHGlobal(bufferSize);
        try
        {
            if (GetExtendedTcpTable(buffer, ref bufferSize, false, AF_INET, TCP_TABLE_OWNER_PID_ALL, 0) != 0)
            {
                return rows;
            }

            var rowCount = Marshal.ReadInt32(buffer);
            var rowPtr = IntPtr.Add(buffer, sizeof(int));
            var rowSize = Marshal.SizeOf<MIB_TCPROW_OWNER_PID>();
            for (var i = 0; i < rowCount; i++)
            {
                rows.Add(Marshal.PtrToStructure<MIB_TCPROW_OWNER_PID>(rowPtr));
                rowPtr = IntPtr.Add(rowPtr, rowSize);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
        return rows;
    }

    private const int AF_INET = 2;
    private const int TCP_TABLE_OWNER_PID_ALL = 5;
    private const int UDP_TABLE_OWNER_PID = 1;
    private const uint MIB_TCP_STATE_ESTAB = 5;
    private const uint MIB_TCP_STATE_DELETE_TCB = 12;

    [StructLayout(LayoutKind.Sequential)]
    private struct MIB_TCPROW_OWNER_PID
    {
        public uint dwState;
        public uint dwLocalAddr;
        public uint dwLocalPort;
        public uint dwRemoteAddr;
        public uint dwRemotePort;
        public uint dwOwningPid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MIB_TCPROW
    {
        public uint dwState;
        public uint dwLocalAddr;
        public uint dwLocalPort;
        public uint dwRemoteAddr;
        public uint dwRemotePort;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MIB_UDPROW_OWNER_PID
    {
        public uint dwLocalAddr;
        public uint dwLocalPort;
        public uint dwOwningPid;
    }

    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern uint GetExtendedTcpTable(
        IntPtr pTcpTable,
        ref int dwOutBufLen,
        bool sort,
        int ipVersion,
        int tblClass,
        uint reserved);

    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern uint GetExtendedUdpTable(
        IntPtr pUdpTable,
        ref int dwOutBufLen,
        bool sort,
        int ipVersion,
        int tblClass,
        uint reserved);

    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern uint SetTcpEntry(ref MIB_TCPROW pTcpRow);
}
