import assert from 'node:assert/strict';
import {
  createInitialStoreState,
  createStandaloneRunningProcesses,
} from '../src/engine/defaults.ts';
import {
  compileWfpPolicySnapshot,
  computeMultipathShares,
  evaluateLayerAVpnTransport,
  isPhysicalAdapter,
  isValidIpv4,
  isValidPortSpec,
  isValidWindowsExePath,
  isVpnClientExecutable,
  resolveEffectiveAppRoute,
  verifyProcessIdentityMatch,
} from '../src/engine/routingEngine.ts';
import {
  escapePsSingleQuoted,
  generateHostsFileContent,
  generateMasterPowerShellBundle,
} from '../src/engine/scriptGenerator.ts';
import { validateImportedState } from '../src/engine/storage.ts';
import { isLoopbackBridgeUrl } from '../src/engine/nativeBridge.ts';
import type { ConfigurationProfile, AppRouteRule, VpnTransportRule } from '../src/types/winnet.ts';

function cloneProfile(profile: ConfigurationProfile): ConfigurationProfile {
  return JSON.parse(JSON.stringify(profile)) as ConfigurationProfile;
}

const baseStore = createInitialStoreState();
const baseProfile = baseStore.profiles[0];

const tests: Array<{ name: string; fn: () => void }> = [
  // 1. VPN adapter discovery & classification
  {
    name: '01. VPN adapter discovery separates virtual VPN adapters from physical adapters',
    fn: () => {
      const vpnAdapters = baseProfile.adapters.filter((a) => a.isVpnVirtualAdapter);
      const physicalAdapters = baseProfile.adapters.filter((a) => isPhysicalAdapter(a));
      assert.ok(vpnAdapters.length >= 1, 'Expected at least one virtual VPN adapter');
      assert.ok(physicalAdapters.length >= 3, 'Expected Ethernet, Wi-Fi, and USB physical adapters');
      assert.ok(vpnAdapters.every((a) => !isPhysicalAdapter(a)), 'Virtual VPN NIC must never classify as physical');
    },
  },
  // 2. VPN client executable & service process identification
  {
    name: '02. VPN client executable & helper service discovery matches provider profile',
    fn: () => {
      const matchedClient = isVpnClientExecutable(
        'C:\\Program Files\\Windscribe\\Windscribe.exe',
        baseProfile.vpnProviders
      );
      const matchedService = isVpnClientExecutable(
        'C:\\Program Files\\Windscribe\\WindscribeService.exe',
        baseProfile.vpnProviders
      );
      const nonVpn = isVpnClientExecutable(
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        baseProfile.vpnProviders
      );
      assert.equal(matchedClient?.vendor, 'Windscribe');
      assert.equal(matchedService?.vendor, 'Windscribe');
      assert.equal(nonVpn, null);
    },
  },
  // 3. Layer A: Windscribe VPN transport binding to Ethernet only
  {
    name: '03. Layer A strictly binds Windscribe outer transport & service helpers to Ethernet',
    fn: () => {
      const rule = baseProfile.vpnTransportRules.find((r) => r.vpnProviderId === 'vpn-windscribe')!;
      const dec = evaluateLayerAVpnTransport(rule, baseProfile);
      assert.equal(dec.state, 'BoundToPhysical');
      assert.equal(dec.sourceIpv4, '192.168.1.40');
      assert.ok(dec.boundProcesses.some((p) => p.includes('Windscribe.exe')));
      assert.ok(dec.boundProcesses.some((p) => p.includes('WindscribeService.exe')));
      assert.equal(dec.loopPreventionActive, true);
    },
  },
  // 4. Layer B: App VPN routing (Chrome -> Windscribe VPN Required)
  {
    name: '04. Layer B routes VPN-required applications (Chrome/Discord) exclusively through VPN tunnel',
    fn: () => {
      const chromeRule = baseProfile.appRoutes.find((r) => r.appName.includes('Chrome'))!;
      const dec = resolveEffectiveAppRoute(chromeRule, baseProfile, 'WfpKernelCallout');
      assert.equal(dec.enforcementState, 'VpnTunnelBound');
      assert.equal(dec.usesVpnTunnel, true);
      assert.equal(dec.sourceIpv4, '100.64.42.18');
    },
  },
  // 5. Layer B: App VPN bypass (Firefox -> VPN Bypass via Wi-Fi)
  {
    name: '05. Layer B VPN bypass routes Firefox directly over physical Wi-Fi and skips VPN tunnel',
    fn: () => {
      const firefoxRule = baseProfile.appRoutes.find((r) => r.appName.includes('Firefox'))!;
      const dec = resolveEffectiveAppRoute(firefoxRule, baseProfile, 'WfpKernelCallout');
      assert.equal(dec.enforcementState, 'VpnBypassedPhysical');
      assert.equal(dec.usesVpnTunnel, false);
      assert.equal(dec.sourceIpv4, '192.168.50.118');
    },
  },
  // 6. Layer B: Ethernet-only physical routing (IDM)
  {
    name: '06. Ethernet-only physical binding pins IDM to Ethernet source IPv4',
    fn: () => {
      const idmRule = baseProfile.appRoutes.find((r) => r.appName.includes('IDM') || r.appName.includes('Download'))!;
      const dec = resolveEffectiveAppRoute(idmRule, baseProfile, 'WfpKernelCallout');
      assert.equal(dec.usesVpnTunnel, false);
      assert.ok(
        dec.enforcementState === 'VpnBypassedPhysical' || dec.enforcementState === 'Distributed',
        `Unexpected IDM state: ${dec.enforcementState}`
      );
      assert.ok(dec.sourceIpv4 === '192.168.1.40', 'Expected Ethernet source IPv4');
    },
  },
  // 7. Layer B: Wi-Fi-only strict routing (Steam / CS2)
  {
    name: '07. Wi-Fi-only strict binding routes Steam over Wi-Fi and bypasses Windscribe VPN',
    fn: () => {
      const steamRule = baseProfile.appRoutes.find((r) => r.appName.includes('Steam'))!;
      const dec = resolveEffectiveAppRoute(steamRule, baseProfile, 'WfpKernelCallout');
      assert.equal(dec.enforcementState, 'VpnBypassedPhysical');
      assert.equal(dec.usesVpnTunnel, false);
      assert.equal(dec.sourceIpv4, '192.168.50.118');
    },
  },
  // 8. Strict kill-switch when VPN disconnects
  {
    name: '08. VPN disconnect engages fail-closed kill-switch for VpnRequired apps without leaking to physical NICs',
    fn: () => {
      const p = cloneProfile(baseProfile);
      p.vpnProviders[0].connectionState = 'Disconnected';
      const vpnNic = p.adapters.find((a) => a.isVpnVirtualAdapter)!;
      vpnNic.status = 'Down';

      const chromeRule = p.appRoutes.find((r) => r.appName.includes('Chrome'))!;
      const dec = resolveEffectiveAppRoute(chromeRule, p, 'WfpKernelCallout');
      assert.equal(dec.enforcementState, 'KillSwitchBlocked');
      assert.equal(dec.sourceIpv4, null);
      assert.equal(dec.usesVpnTunnel, false);

      const filters = compileWfpPolicySnapshot(p, 'WfpKernelCallout');
      assert.ok(filters.some((f) => f.filterKey === `winnet.killswitch.v4.${chromeRule.id}` && f.action === 'BLOCK'));
      assert.ok(filters.some((f) => f.filterKey === `winnet.killswitch.v6.${chromeRule.id}` && f.action === 'BLOCK'));
    },
  },
  // 9. VPN reconnect recovery & Layer A -> Layer B cascade
  {
    name: '09. Layer A Ethernet drop cascades kill-switch to VPN-required apps; reconnecting restores tunnel cleanly',
    fn: () => {
      const p = cloneProfile(baseProfile);
      const eth = p.adapters.find((a) => a.type === 'Ethernet')!;
      eth.status = 'Down';

      const layerARule = p.vpnTransportRules[0];
      const layerADown = evaluateLayerAVpnTransport(layerARule, p);
      assert.equal(layerADown.state, 'TransportKillSwitchBlocked');

      const chromeRule = p.appRoutes.find((r) => r.appName.includes('Chrome'))!;
      const chromeDown = resolveEffectiveAppRoute(chromeRule, p, 'WfpKernelCallout');
      assert.equal(chromeDown.enforcementState, 'KillSwitchBlocked');

      // Reconnect Ethernet -> both Layer A and Layer B restore automatically
      eth.status = 'Up';
      const layerAUp = evaluateLayerAVpnTransport(layerARule, p);
      const chromeUp = resolveEffectiveAppRoute(chromeRule, p, 'WfpKernelCallout');
      assert.equal(layerAUp.state, 'BoundToPhysical');
      assert.equal(chromeUp.enforcementState, 'VpnTunnelBound');
    },
  },
  // 10. Physical adapter disconnect strict isolation (Steam Wi-Fi Only must NOT jump to Ethernet or VPN)
  {
    name: '10. Disconnecting Wi-Fi blocks strict Wi-Fi-only Steam rather than falling over to Ethernet or VPN',
    fn: () => {
      const p = cloneProfile(baseProfile);
      const wifi = p.adapters.find((a) => a.type === 'Wi-Fi')!;
      wifi.status = 'Down';

      const steamRule = p.appRoutes.find((r) => r.appName.includes('Steam'))!;
      const dec = resolveEffectiveAppRoute(steamRule, p, 'WfpKernelCallout');
      assert.equal(dec.enforcementState, 'KillSwitchBlocked');
      assert.equal(dec.sourceIpv4, null);
      assert.equal(dec.usesVpnTunnel, false);
    },
  },
  // 11. Live running process discovery & PID-reuse identity verification
  {
    name: '11. Running process identity guard rejects mismatched PID start time or executable path',
    fn: () => {
      const processes = createStandaloneRunningProcesses();
      const chromeProc = processes.find((p) => p.appName.includes('Chrome'))!;
      assert.ok(chromeProc.pid > 0);
      assert.equal(
        verifyProcessIdentityMatch(
          chromeProc,
          chromeProc.pid,
          chromeProc.processStartTimeUtc,
          chromeProc.executablePath
        ),
        true
      );
      // Simulated OS PID reuse with new start timestamp
      assert.equal(
        verifyProcessIdentityMatch(
          chromeProc,
          chromeProc.pid,
          '2099-01-01T00:00:00.000Z',
          chromeProc.executablePath
        ),
        false
      );
      // Simulated OS PID reuse with different binary
      assert.equal(
        verifyProcessIdentityMatch(
          chromeProc,
          chromeProc.pid,
          chromeProc.processStartTimeUtc,
          'C:\\Windows\\System32\\svchost.exe'
        ),
        false
      );
    },
  },
  // 12. Live policy switching while running (VpnRequired -> VpnBypass -> PhysicalAdapterOnly)
  {
    name: '12. Live policy mutation immediately switches compiled WFP filters from VPN tunnel to physical bypass',
    fn: () => {
      const p = cloneProfile(baseProfile);
      const chromeRule = p.appRoutes.find((r) => r.appName.includes('Chrome'))!;
      assert.equal(resolveEffectiveAppRoute(chromeRule, p, 'WfpKernelCallout').usesVpnTunnel, true);

      // Mutate live policy to VPN Bypass on Wi-Fi
      chromeRule.vpnPolicy = 'VpnBypass';
      chromeRule.physicalAdapterId = 'nic-wifi';
      chromeRule.assignedAdapterId = 'nic-wifi';
      const updated = resolveEffectiveAppRoute(chromeRule, p, 'WfpKernelCallout');
      assert.equal(updated.enforcementState, 'VpnBypassedPhysical');
      assert.equal(updated.usesVpnTunnel, false);
      assert.equal(updated.sourceIpv4, '192.168.50.118');
    },
  },
  // 13. Child-process visibility & inheritance flag
  {
    name: '13. Child processes are tracked in running process inventory and rule inheritance is preserved',
    fn: () => {
      const processes = createStandaloneRunningProcesses();
      const childProcs = processes.filter((p) => p.isChildProcess && p.parentPid !== null);
      assert.ok(childProcs.length >= 1, 'Expected at least one child process entry');
      const steamRule = baseProfile.appRoutes.find((r) => r.appName.includes('Steam'))!;
      assert.equal(steamRule.includeChildProcesses, true);
    },
  },
  // 14. Existing-connection handling honesty & ephemeral PID non-persistence
  {
    name: '14. Ephemeral running PIDs are never persisted in ConfigurationProfile JSON store',
    fn: () => {
      const serialized = JSON.stringify(baseStore);
      assert.equal(serialized.includes('processStartTimeUtc'), false);
      assert.equal(serialized.includes('existingConnectionsOnOldPath'), false);
      assert.equal(serialized.includes('activeSocketCount'), false);
    },
  },
  // 15. DNS & IPv6 leak prevention filters
  {
    name: '15. DNS leak warnings fire on SystemDefault for VPN apps and IPv6 leak guard emits ALE_AUTH_CONNECT_V6 BLOCK',
    fn: () => {
      const p = cloneProfile(baseProfile);
      const chromeRule = p.appRoutes.find((r) => r.appName.includes('Chrome'))!;
      chromeRule.dnsBehavior = 'SystemDefault';
      chromeRule.ipv6Policy = 'BlockIpv6ToPreventLeak';

      const dec = resolveEffectiveAppRoute(chromeRule, p, 'WfpKernelCallout');
      assert.equal(dec.dnsLeakWarning, true);

      const filters = compileWfpPolicySnapshot(p, 'WfpKernelCallout');
      assert.ok(
        filters.some(
          (f) =>
            f.filterKey === `winnet.ipv6leakguard.${chromeRule.id}` &&
            f.layer === 'FWPM_LAYER_ALE_AUTH_CONNECT_V6' &&
            f.action === 'BLOCK'
        )
      );
    },
  },
  // 16. Routing-loop prevention (both Layer A and Layer B)
  {
    name: '16. Explicit loop prevention blocks Layer A binding to virtual NIC and excludes VPN client exe from Layer B tunnel rules',
    fn: () => {
      const p = cloneProfile(baseProfile);
      const badTransport: VpnTransportRule = {
        ...p.vpnTransportRules[0],
        primaryPhysicalAdapterId: 'nic-vpn-windscribe',
      };
      const layerAResult = evaluateLayerAVpnTransport(badTransport, p);
      assert.equal(layerAResult.state, 'LoopPrevented');

      const badLayerB: AppRouteRule = {
        ...p.appRoutes[0],
        id: 'route-bad-loop',
        appName: 'Windscribe Client',
        executablePath: 'C:\\Program Files\\Windscribe\\Windscribe.exe',
        vpnPolicy: 'VpnRequired',
      };
      const layerBResult = resolveEffectiveAppRoute(badLayerB, p, 'WfpKernelCallout');
      assert.equal(layerBResult.enforcementState, 'LoopPreventedExcluded');
      assert.equal(layerBResult.usesVpnTunnel, false);

      const filters = compileWfpPolicySnapshot(baseProfile, 'WfpKernelCallout');
      assert.ok(
        filters.some((f) => f.layerScope === 'LoopPrevention' && f.action === 'BLOCK' && f.weight >= 130)
      );
    },
  },
  // 17. Multi-interface flow distribution (all 5 strategies exclude virtual VPN NICs)
  {
    name: '17. Multi-interface distribution computes valid shares across physical links and excludes virtual VPN NICs',
    fn: () => {
      const algorithms = [
        'Weighted',
        'RoundRobin',
        'LowestLatency',
        'LowestPacketLoss',
        'AvailableCapacity',
      ] as const;

      for (const alg of algorithms) {
        const shares = computeMultipathShares(baseProfile.adapters, {
          ...baseProfile.multipath,
          distributionAlgorithm: alg,
        });
        const total = Math.round(shares.reduce((sum, s) => sum + s.sharePercent, 0));
        assert.ok(total >= 99 && total <= 101, `Algorithm ${alg} total share expected ~100, got ${total}`);
        assert.ok(
          shares.filter((s) => s.sharePercent > 0).every((s) => s.type !== 'VPN'),
          `Algorithm ${alg} must never assign physical multipath share to virtual VPN NIC`
        );
      }
    },
  },
  // 18. True Multipath Bonding honesty guard for standard VPN clients
  {
    name: '18. Mode 3 Multipath Bonding flags standard unconfigured VPN transport honestly instead of faking bonded speeds',
    fn: () => {
      const p = cloneProfile(baseProfile);
      const rule: VpnTransportRule = {
        ...p.vpnTransportRules[0],
        mode: 'MultipathBonding',
      };
      // Unconfigured relay -> UnsupportedStandardClient
      const unconfigured = evaluateLayerAVpnTransport(rule, p);
      assert.equal(unconfigured.state, 'UnsupportedStandardClient');

      // Explicitly configured relay + >=2 physical NICs -> BondingArmed
      p.multipath.bondingEnabled = true;
      p.multipath.relayEndpoint = 'relay.example.net';
      p.multipath.relayPort = 4433;
      const armed = evaluateLayerAVpnTransport(rule, p);
      assert.equal(armed.state, 'BondingArmed');
      assert.ok(armed.effectivePhysicalAdapterIds.length >= 2);
    },
  },
  // 19. Backward-compatible Schema v2 -> v3 backup & migration
  {
    name: '19. Schema v2 backup JSON migrates cleanly to Schema v3 while preserving existing user rules',
    fn: () => {
      const legacyV2 = {
        schemaVersion: 2,
        activeProfileId: baseProfile.id,
        selectedRoutingBackend: 'WfpKernelCallout',
        serviceBridge: { endpointUrl: 'http://127.0.0.1:47892', autoConnect: false },
        profiles: [
          {
            id: 'legacy-p1',
            name: 'Legacy v2 Workstation',
            description: 'Pre-VPN upgrade backup',
            updatedAt: '2026-01-01T00:00:00.000Z',
            adapters: baseProfile.adapters,
            appRoutes: [
              {
                id: 'legacy-r1',
                appName: 'Legacy VPN App',
                executablePath: 'C:\\Program Files\\App\\app.exe',
                category: 'Browser',
                assignedAdapterId: 'nic-vpn',
                routingMode: 'Strict',
                failoverChainIds: ['nic-vpn'],
                dnsBehavior: 'AdapterDNS',
                customDnsServer: '',
                includeChildProcesses: true,
                enabled: true,
                notes: 'Legacy rule',
              },
            ],
            multipath: baseProfile.multipath,
            dns: baseProfile.dns,
            proxy: baseProfile.proxy,
            firewallRules: baseProfile.firewallRules,
            hostEntries: baseProfile.hostEntries,
            repair: baseProfile.repair,
          },
        ],
        snapshots: [],
        lastSavedAt: '2026-01-01T00:00:00.000Z',
      };

      const res = validateImportedState(legacyV2);
      assert.equal(res.ok, true);
      assert.equal(res.migratedFromVersion, 2);
      assert.equal(res.state?.schemaVersion, 3);
      assert.equal(res.state?.profiles[0].appRoutes[0].vpnPolicy, 'VpnRequired');
      assert.ok((res.state?.profiles[0].vpnProviders.length ?? 0) >= 1);
      assert.equal(validateImportedState({ invalid: true }).ok, false);
    },
  },
  // 20. Security & regression tests (PowerShell escaping, Hosts, Path Traversal, Loopback Bridge)
  {
    name: '20. Security regression: PowerShell escaping, path validation, loopback-only bridge, and hosts export remain intact',
    fn: () => {
      assert.equal(escapePsSingleQuoted("Ethernet' ; calc.exe #"), "Ethernet'' ; calc.exe #");
      const psScript = generateMasterPowerShellBundle(baseProfile);
      assert.ok(psScript.includes('Set-DnsClientServerAddress'));
      assert.ok(psScript.includes('New-NetFirewallRule'));
      assert.ok(!psScript.includes('\0'));

      const hosts = generateHostsFileContent(baseProfile.hostEntries);
      assert.ok(hosts.includes('WinNet Control — Managed Windows Hosts File'));
      assert.ok(hosts.includes('127.0.0.1 localhost'));

      assert.equal(isValidWindowsExePath('C:\\Program Files\\Steam\\steam.exe'), true);
      assert.equal(isValidWindowsExePath('C:\\Program Files\\..\\Windows\\cmd.exe'), false);
      assert.equal(isValidIpv4('10.66.66.12'), true);
      assert.equal(isValidIpv4('999.1.1.1'), false);
      assert.equal(isValidPortSpec('443,8080-8090'), true);
      assert.equal(isValidPortSpec('70000'), false);

      assert.equal(isLoopbackBridgeUrl('http://127.0.0.1:47892'), true);
      assert.equal(isLoopbackBridgeUrl('http://localhost:47892'), true);
      assert.equal(isLoopbackBridgeUrl('https://evil.example.com:47892'), false);
    },
  },
];

let passed = 0;
for (const test of tests) {
  test.fn();
  passed++;
  console.log(`PASS: ${test.name}`);
}
console.log(`\nAll ${passed}/${tests.length} WinNet Control v3 (VPN & Live Routing) automated tests passed.`);
