using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using WinNet.Core;
using WinNet.Service;

var builder = Host.CreateApplicationBuilder(args);

builder.Services.AddWindowsService(options =>
{
    options.ServiceName = "WinNetControlService";
});

builder.Services.AddSingleton<WindowsNetworkInventory>();
builder.Services.AddSingleton<VpnDiscoveryService>();
builder.Services.AddSingleton<LiveProcessMonitor>();
builder.Services.AddSingleton<SecureSecretStore>();
builder.Services.AddSingleton<MultiConnectionScheduler>();
builder.Services.AddSingleton<WfpRoutingBackend>();
builder.Services.AddSingleton<UserModeBindProxyBackend>();
builder.Services.AddSingleton<RoutingOrchestrator>();
builder.Services.AddHostedService<SecureIpcHostedService>();

var host = builder.Build();
var logger = host.Services.GetRequiredService<ILoggerFactory>().CreateLogger("WinNet.Service");
logger.LogInformation("WinNet Control Native Windows Service starting (.NET 8 LTS — Schema v3 VPN & Live Control).");

await host.RunAsync();
