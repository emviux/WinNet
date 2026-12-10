using System.IO.Pipes;
using System.Net;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using WinNet.Core;

namespace WinNet.Service;

public sealed record ReconnectProcessRequest(
    int Pid,
    string ProcessStartTimeUtc,
    string ExecutablePath
);

public sealed class SecureIpcHostedService : BackgroundService
{
    public const string PipeName = "WinNetControl.IPC";
    private const int MaxPayloadBytes = 1024 * 1024; // 1 MB limit
    private readonly RoutingOrchestrator _orchestrator;
    private readonly WindowsNetworkInventory _inventory;
    private readonly VpnDiscoveryService _vpnDiscovery;
    private readonly LiveProcessMonitor _processMonitor;
    private readonly ILogger<SecureIpcHostedService> _logger;
    private readonly string _ephemeralToken;
    private readonly JsonSerializerOptions _jsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };

    public SecureIpcHostedService(
        RoutingOrchestrator orchestrator,
        WindowsNetworkInventory inventory,
        VpnDiscoveryService vpnDiscovery,
        LiveProcessMonitor processMonitor,
        ILogger<SecureIpcHostedService> logger)
    {
        _orchestrator = orchestrator;
        _inventory = inventory;
        _vpnDiscovery = vpnDiscovery;
        _processMonitor = processMonitor;
        _logger = logger;
        _ephemeralToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "Starting hardened Named Pipe IPC server at \\\\.\\pipe\\{PipeName} (SDDL: LocalSystem + BuiltinAdministrators).",
            PipeName);

        var pipeTask = RunNamedPipeLoopAsync(stoppingToken);
        var httpTask = RunLoopbackHttpBridgeAsync(stoppingToken);

        await Task.WhenAll(pipeTask, httpTask);
    }

    private PipeSecurity CreateHardenedPipeSecurity()
    {
        var security = new PipeSecurity();
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            PipeAccessRights.ReadWrite,
            AccessControlType.Allow));
        return security;
    }

    private async Task RunNamedPipeLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var pipeServer = NamedPipeServerStreamAcl.Create(
                    PipeName,
                    PipeDirection.InOut,
                    NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Message,
                    PipeOptions.Asynchronous,
                    inBufferSize: 65536,
                    outBufferSize: 65536,
                    CreateHardenedPipeSecurity());

                await pipeServer.WaitForConnectionAsync(ct);

                using var reader = new StreamReader(pipeServer, Encoding.UTF8, leaveOpen: true);
                using var writer = new StreamWriter(pipeServer, Encoding.UTF8, leaveOpen: true) { AutoFlush = true };

                var line = await reader.ReadLineAsync(ct);
                if (string.IsNullOrWhiteSpace(line) || Encoding.UTF8.GetByteCount(line) > MaxPayloadBytes)
                {
                    await writer.WriteLineAsync("{\"ok\":false,\"error\":\"Invalid or oversized IPC payload\"}");
                    continue;
                }

                var responseJson = await HandleIpcCommandAsync(line, ct);
                await writer.WriteLineAsync(responseJson);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Named Pipe IPC error.");
                await Task.Delay(500, ct);
            }
        }
    }

    private async Task RunLoopbackHttpBridgeAsync(CancellationToken ct)
    {
        using var listener = new HttpListener();
        listener.Prefixes.Add("http://127.0.0.1:47892/");

        try
        {
            listener.Start();
            _logger.LogInformation("Authenticated loopback bridge listening strictly on http://127.0.0.1:47892/");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Loopback HTTP bridge could not bind 127.0.0.1:47892; Named Pipe IPC remains active.");
            return;
        }

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var ctx = await listener.GetContextAsync().WaitAsync(ct);
                _ = Task.Run(() => HandleHttpRequestAsync(ctx, ct), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Loopback HTTP listener exception.");
            }
        }
    }

    private async Task HandleHttpRequestAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = ctx.Request;
        var res = ctx.Response;

        try
        {
            var origin = req.Headers["Origin"];
            if (!string.IsNullOrEmpty(origin) &&
                (origin.Equals("https://winnet.local", StringComparison.OrdinalIgnoreCase) ||
                 origin.Equals("http://localhost:3000", StringComparison.OrdinalIgnoreCase) ||
                 origin.Equals("http://127.0.0.1:3000", StringComparison.OrdinalIgnoreCase)))
            {
                res.Headers["Access-Control-Allow-Origin"] = origin;
                res.Headers["Vary"] = "Origin";
                res.Headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-WinNet-Client";
                res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
            }

            if (req.HttpMethod.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                res.StatusCode = 204;
                res.Close();
                return;
            }

            if (!IsAuthorized(req.Headers["Authorization"]))
            {
                await WriteJsonAsync(res, 401, new { ok = false, error = "Unauthorized: valid session bearer token required." });
                return;
            }

            var path = req.Url?.AbsolutePath ?? string.Empty;

            if (path == "/api/v1/health" && req.HttpMethod == "GET")
            {
                await WriteJsonAsync(res, 200, new
                {
                    serviceVersion = "2.0.0-net8-lts-vpn",
                    backendActive = _orchestrator.ActiveBackendId,
                    wfpDriverLoaded = _orchestrator.IsWfpDriverReachable,
                    wfpDriverSigned = false
                });
                return;
            }

            if (path == "/api/v1/inventory" && req.HttpMethod == "GET")
            {
                await WriteJsonAsync(res, 200, new
                {
                    adapters = _inventory.EnumerateLiveAdapters(),
                    apps = _inventory.DiscoverRunningApplications()
                });
                return;
            }

            if (path == "/api/v1/vpns" && req.HttpMethod == "GET")
            {
                await WriteJsonAsync(res, 200, new
                {
                    vpns = _vpnDiscovery.DiscoverInstalledAndActiveVpns()
                });
                return;
            }

            if (path == "/api/v1/processes" && req.HttpMethod == "GET")
            {
                var vpns = _vpnDiscovery.DiscoverInstalledAndActiveVpns();
                await WriteJsonAsync(res, 200, new
                {
                    processes = _processMonitor.EnumerateRunningNetworkProcesses(vpns)
                });
                return;
            }

            if (path == "/api/v1/audit" && req.HttpMethod == "GET")
            {
                await WriteJsonAsync(res, 200, new
                {
                    entries = _orchestrator.GetAuditLog()
                });
                return;
            }

            if (path == "/api/v1/process/reconnect" && req.HttpMethod == "POST")
            {
                if (req.ContentLength64 > MaxPayloadBytes)
                {
                    await WriteJsonAsync(res, 413, new { ok = false, error = "Payload exceeds 1 MB limit." });
                    return;
                }

                using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                var body = await reader.ReadToEndAsync(ct);
                var payload = JsonSerializer.Deserialize<ReconnectProcessRequest>(body, _jsonOptions);
                if (payload is null ||
                    payload.Pid <= 0 ||
                    !DateTime.TryParse(payload.ProcessStartTimeUtc, out var startUtc) ||
                    !PolicyEvaluator.IsValidWindowsExecutablePath(payload.ExecutablePath))
                {
                    await WriteJsonAsync(res, 400, new { ok = false, error = "Invalid process identity (PID + StartTimeUtc + Canonical Path required)." });
                    return;
                }

                var reconnect = _processMonitor.ReconnectProcessSocketsSafely(
                    new ProcessIdentity(payload.Pid, startUtc.ToUniversalTime(), payload.ExecutablePath));
                await WriteJsonAsync(res, reconnect.Success ? 200 : 409, new
                {
                    ok = reconnect.Success,
                    resetSockets = reconnect.ResetSockets,
                    message = reconnect.Message
                });
                return;
            }

            if (path == "/api/v1/policy/apply" && req.HttpMethod == "POST")
            {
                if (req.ContentLength64 > MaxPayloadBytes)
                {
                    await WriteJsonAsync(res, 413, new { ok = false, error = "Payload exceeds 1 MB limit." });
                    return;
                }

                using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                var body = await reader.ReadToEndAsync(ct);
                var snapshot = JsonSerializer.Deserialize<RoutingPolicySnapshot>(body, _jsonOptions);
                if (snapshot is null)
                {
                    await WriteJsonAsync(res, 400, new { ok = false, error = "Invalid routing policy snapshot." });
                    return;
                }

                var applyResult = await _orchestrator.ApplyPolicyAsync(snapshot, ct);
                await WriteJsonAsync(res, applyResult.Success ? 200 : 422, applyResult);
                return;
            }

            await WriteJsonAsync(res, 404, new { ok = false, error = "Unknown IPC endpoint." });
        }
        finally
        {
            res.Close();
        }
    }

    private bool IsAuthorized(string? authHeader)
    {
        if (string.IsNullOrWhiteSpace(authHeader) || !authHeader.StartsWith("Bearer ", StringComparison.Ordinal))
        {
            return false;
        }
        var provided = Encoding.UTF8.GetBytes(authHeader["Bearer ".Length..].Trim());
        var expected = Encoding.UTF8.GetBytes(_ephemeralToken);
        return provided.Length == expected.Length && CryptographicOperations.FixedTimeEquals(provided, expected);
    }

    private async Task<string> HandleIpcCommandAsync(string json, CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(json);
        var type = doc.RootElement.TryGetProperty("type", out var t) ? t.GetString() : null;

        if (string.Equals(type, "HEALTH", StringComparison.OrdinalIgnoreCase))
        {
            return JsonSerializer.Serialize(new
            {
                ok = true,
                serviceVersion = "2.0.0-net8-lts-vpn",
                backendActive = _orchestrator.ActiveBackendId,
                wfpDriverLoaded = _orchestrator.IsWfpDriverReachable
            }, _jsonOptions);
        }

        if (string.Equals(type, "GET_VPNS", StringComparison.OrdinalIgnoreCase))
        {
            return JsonSerializer.Serialize(new
            {
                ok = true,
                vpns = _vpnDiscovery.DiscoverInstalledAndActiveVpns()
            }, _jsonOptions);
        }

        if (string.Equals(type, "GET_PROCESSES", StringComparison.OrdinalIgnoreCase))
        {
            var vpns = _vpnDiscovery.DiscoverInstalledAndActiveVpns();
            return JsonSerializer.Serialize(new
            {
                ok = true,
                processes = _processMonitor.EnumerateRunningNetworkProcesses(vpns)
            }, _jsonOptions);
        }

        if (string.Equals(type, "RECONNECT_PROCESS_SOCKETS", StringComparison.OrdinalIgnoreCase) &&
            doc.RootElement.TryGetProperty("payload", out var reconnectEl))
        {
            var payload = reconnectEl.Deserialize<ReconnectProcessRequest>(_jsonOptions);
            if (payload is null ||
                payload.Pid <= 0 ||
                !DateTime.TryParse(payload.ProcessStartTimeUtc, out var startUtc) ||
                !PolicyEvaluator.IsValidWindowsExecutablePath(payload.ExecutablePath))
            {
                return "{\"ok\":false,\"error\":\"Invalid process identity\"}";
            }

            var reconnect = _processMonitor.ReconnectProcessSocketsSafely(
                new ProcessIdentity(payload.Pid, startUtc.ToUniversalTime(), payload.ExecutablePath));
            return JsonSerializer.Serialize(new
            {
                ok = reconnect.Success,
                resetSockets = reconnect.ResetSockets,
                message = reconnect.Message
            }, _jsonOptions);
        }

        if (string.Equals(type, "APPLY_POLICY", StringComparison.OrdinalIgnoreCase) &&
            doc.RootElement.TryGetProperty("payload", out var payloadEl))
        {
            var snapshot = payloadEl.Deserialize<RoutingPolicySnapshot>(_jsonOptions);
            if (snapshot is null)
            {
                return "{\"ok\":false,\"error\":\"Malformed policy payload\"}";
            }
            var result = await _orchestrator.ApplyPolicyAsync(snapshot, ct);
            return JsonSerializer.Serialize(result, _jsonOptions);
        }

        return "{\"ok\":false,\"error\":\"Unsupported IPC message type\"}";
    }

    private async Task WriteJsonAsync(HttpListenerResponse res, int statusCode, object payload)
    {
        res.StatusCode = statusCode;
        res.ContentType = "application/json; charset=utf-8";
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload, _jsonOptions));
        await res.OutputStream.WriteAsync(bytes);
    }
}
