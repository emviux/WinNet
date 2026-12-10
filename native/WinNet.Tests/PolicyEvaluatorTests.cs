using WinNet.Core;
using Xunit;

namespace WinNet.Tests;

public sealed class PolicyEvaluatorTests
{
    private static RoutingPolicySnapshot BuildSnapshot(
        AdapterStatus vpnStatus = AdapterStatus.Up,
        AdapterStatus ethStatus = AdapterStatus.Up,
        AdapterStatus wifiStatus = AdapterStatus.Up,
        VpnConnectionState vpnConnState = VpnConnectionState.Connected,
        string? layerAPrimaryAdapterId = "nic-eth")
    {
        var adapters = new List<AdapterDescriptor>
        {
            new("nic-eth", "Ethernet", "Ethernet", ethStatus, "192.168.1.40", "", new[] { "1.1.1.1" }, 15, 1000),
            new("nic-wifi", "Wi-Fi", "Wi-Fi", wifiStatus, "192.168.50.118", "", new[] { "9.9.9.9" }, 25, 866),
            new("nic-usb", "Ethernet 2", "USB Tethering", AdapterStatus.Up, "172.20.10.4", "", new[] { "8.8.8.8" }, 40, 425),
            new("nic-vpn", "WindscribeWireguard", "VPN", vpnStatus, "10.66.66.12", "", new[] { "10.66.66.1" }, 35, 500, IsVpnVirtualAdapter: true, VpnProviderId: "vpn-windscribe")
        };

        var providers = new List<VpnProviderProfile>
        {
            new(
                "vpn-windscribe",
                "Windscribe VPN",
                "Windscribe",
                "ConnectedAndUsable",
                vpnConnState,
                "nic-vpn",
                @"C:\Program Files\Windscribe\Windscribe.exe",
                new[] { "WindscribeService" },
                new[] { @"C:\Program Files\Windscribe\WindscribeService.exe" },
                "WireGuard",
                SupportsMultiInterfaceTransport: false)
        };

        var transportRules = new List<VpnTransportRule>
        {
            new(
                "tr-windscribe",
                "vpn-windscribe",
                VpnTransportMode.StrictPhysical,
                layerAPrimaryAdapterId ?? "nic-eth",
                new[] { "nic-eth", "nic-wifi" },
                new[] { "nic-eth", "nic-wifi" },
                StrictFailClosed: true,
                IncludeServiceAndHelperProcesses: true,
                PreventTunnelSelfLoop: true,
                Enabled: true)
        };

        var routes = new List<AppRouteRule>
        {
            new(
                "r-chrome",
                "Chrome",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                "nic-vpn",
                RoutingMode.Strict,
                new[] { "nic-vpn" },
                AppDnsBehavior.AdapterDNS,
                "",
                true,
                true,
                VpnPolicy: AppVpnPolicyMode.VpnRequired,
                TargetVpnProviderId: "vpn-windscribe",
                PhysicalAdapterId: "nic-eth",
                StrictPhysicalBinding: false,
                VpnFallbackBehavior: VpnFallbackBehavior.BlockFailClosed,
                KillSwitchEnabled: true,
                Ipv6Policy: AppIpv6Policy.BlockIpv6ToPreventLeak),
            new(
                "r-steam",
                "Steam",
                @"C:\Program Files (x86)\Steam\steam.exe",
                "nic-wifi",
                RoutingMode.Strict,
                new[] { "nic-wifi" },
                AppDnsBehavior.AdapterDNS,
                "",
                true,
                true,
                VpnPolicy: AppVpnPolicyMode.PhysicalAdapterOnly,
                PhysicalAdapterId: "nic-wifi",
                StrictPhysicalBinding: true,
                KillSwitchEnabled: true,
                Ipv6Policy: AppIpv6Policy.FollowAdapter),
            new(
                "r-idm",
                "IDM",
                @"C:\Program Files (x86)\Internet Download Manager\IDMan.exe",
                "nic-eth",
                RoutingMode.MultiConnection,
                new[] { "nic-eth", "nic-wifi" },
                AppDnsBehavior.AdapterDNS,
                "",
                true,
                true,
                VpnPolicy: AppVpnPolicyMode.Automatic)
        };

        var multipath = new MultipathPolicy(
            ConnectionDistributionEnabled: true,
            Algorithm: DistributionAlgorithm.Weighted,
            Participants: new[]
            {
                new MultipathParticipant("nic-eth", 50, true),
                new MultipathParticipant("nic-wifi", 30, true),
                new MultipathParticipant("nic-usb", 20, true)
            },
            BondingEnabled: false,
            BondingProtocol: "MultipathQUIC",
            RelayEndpoint: "",
            RelayPort: 4433,
            JitterBufferMs: 35);

        return new RoutingPolicySnapshot(3, "WfpKernelCallout", "p1", "Workstation", adapters, routes, multipath, providers, transportRules);
    }

    [Fact]
    public void LayerA_BindsWindscribeTransportToEthernetAndIncludesServiceHelper()
    {
        var snapshot = BuildSnapshot();
        var layerA = PolicyEvaluator.EvaluateAllLayerA(snapshot).Single();

        Assert.Equal(LayerATransportState.BoundToPhysical, layerA.State);
        Assert.Equal("192.168.1.40", layerA.SourceIpv4);
        Assert.Contains(@"C:\Program Files\Windscribe\WindscribeService.exe", layerA.BoundProcesses);
        Assert.True(layerA.LoopPreventionActive);
    }

    [Fact]
    public void LayerA_PreventsTunnelSelfLoop_WhenTargetIsVirtualVpnAdapter()
    {
        var snapshot = BuildSnapshot(layerAPrimaryAdapterId: "nic-vpn");
        var layerA = PolicyEvaluator.EvaluateAllLayerA(snapshot).Single();

        Assert.Equal(LayerATransportState.LoopPrevented, layerA.State);
        Assert.True(layerA.EnforceFailClosedBlock);
    }

    [Fact]
    public void LayerB_RoutesVpnRequiredAppThroughTunnelAndBlocksIpv6Leak()
    {
        var snapshot = BuildSnapshot();
        var chrome = PolicyEvaluator.EvaluateAll(snapshot).Single(d => d.RuleId == "r-chrome");

        Assert.Equal(EnforcementState.VpnTunnelBound, chrome.State);
        Assert.Equal("10.66.66.12", chrome.SourceIpv4);
        Assert.True(chrome.UsesVpnTunnel);
        Assert.True(chrome.BlockIpv6Leak);
    }

    [Fact]
    public void LayerB_VpnRequiredAppTriggersKillSwitch_WhenVpnDisconnectsOrLayerAEthernetDrops()
    {
        var vpnDown = BuildSnapshot(vpnStatus: AdapterStatus.Down, vpnConnState: VpnConnectionState.Disconnected);
        var chromeOnVpnDown = PolicyEvaluator.EvaluateAll(vpnDown).Single(d => d.RuleId == "r-chrome");
        Assert.Equal(EnforcementState.KillSwitchBlocked, chromeOnVpnDown.State);
        Assert.True(chromeOnVpnDown.EnforceFailClosedBlock);

        // Even if VPN virtual adapter still reports Up, Layer A strict Ethernet drop cascades kill-switch
        var ethDown = BuildSnapshot(ethStatus: AdapterStatus.Down);
        var chromeOnEthDown = PolicyEvaluator.EvaluateAll(ethDown).Single(d => d.RuleId == "r-chrome");
        Assert.Equal(EnforcementState.KillSwitchBlocked, chromeOnEthDown.State);
    }

    [Fact]
    public void LayerB_PhysicalAdapterOnly_BypassesVpnAndBlocksWhenWifiDrops()
    {
        var upSnapshot = BuildSnapshot();
        var steamUp = PolicyEvaluator.EvaluateAll(upSnapshot).Single(d => d.RuleId == "r-steam");
        Assert.Equal(EnforcementState.VpnBypassedPhysical, steamUp.State);
        Assert.Equal("192.168.50.118", steamUp.SourceIpv4);
        Assert.False(steamUp.UsesVpnTunnel);

        var wifiDown = BuildSnapshot(wifiStatus: AdapterStatus.Down);
        var steamDown = PolicyEvaluator.EvaluateAll(wifiDown).Single(d => d.RuleId == "r-steam");
        Assert.Equal(EnforcementState.KillSwitchBlocked, steamDown.State);
        Assert.True(steamDown.EnforceFailClosedBlock);
    }

    [Fact]
    public void MultiConnectionScheduler_DistributesAcrossPhysicalAdaptersOnly()
    {
        var snapshot = BuildSnapshot();
        var scheduler = new MultiConnectionScheduler();
        var counts = new Dictionary<string, int>();

        for (var i = 0; i < 100; i++)
        {
            var chosen = scheduler.SelectAdapterForNextSocket(snapshot);
            Assert.NotNull(chosen);
            Assert.False(chosen!.IsVpnVirtualAdapter);
            counts[chosen.Id] = counts.GetValueOrDefault(chosen.Id) + 1;
        }

        Assert.Equal(50, counts["nic-eth"]);
        Assert.Equal(30, counts["nic-wifi"]);
        Assert.Equal(20, counts["nic-usb"]);
    }

    [Fact]
    public void ProcessIdentity_DetectsPidReuseWhenStartTimeOrPathDiffers()
    {
        var start = new DateTime(2026, 5, 1, 10, 0, 0, DateTimeKind.Utc);
        var expected = new ProcessIdentity(4412, start, @"C:\Program Files\Google\Chrome\Application\chrome.exe");
        var same = new ProcessIdentity(4412, start.AddMilliseconds(200), @"c:\program files\google\chrome\application\chrome.exe");
        var reusedPid = new ProcessIdentity(4412, start.AddMinutes(5), @"C:\Windows\System32\svchost.exe");

        Assert.True(PolicyEvaluator.VerifyProcessIdentityMatch(expected, same));
        Assert.False(PolicyEvaluator.VerifyProcessIdentityMatch(expected, reusedPid));
    }

    [Theory]
    [InlineData(@"C:\Program Files\Google\Chrome\Application\chrome.exe", true)]
    [InlineData(@"C:\Program Files\..\Windows\cmd.exe", false)]
    [InlineData("chrome.exe", false)]
    public void PathValidation_RejectsTraversalAndRelativePaths(string path, bool expected)
    {
        Assert.Equal(expected, PolicyEvaluator.IsValidWindowsExecutablePath(path));
    }
}
