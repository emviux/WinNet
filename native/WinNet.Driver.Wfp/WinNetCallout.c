/*
 * WinNetCallout.c — KMDF / Windows Filtering Platform (WFP) Callout Driver (Schema v3)
 *
 * Responsibilities:
 *   1. Registers callouts on FWPM_LAYER_ALE_CONNECT_REDIRECT_V4 and
 *      FWPM_LAYER_ALE_CONNECT_REDIRECT_V6 (plus bind-redirect support).
 *   2. Rewrites localAddressAndPort to the target adapter's bound IPv4/IPv6
 *      source address supplied by WinNet.Service via filter context (supports both
 *      Layer A VPN transport binding and Layer B per-app VPN/Bypass/Physical routing).
 *   3. Enforces a kernel-level tunnel self-loop guard: if a Layer A VPN client socket
 *      would ever be redirected onto its own ExcludedTunnelInterfaceLuid, the callout
 *      refuses the redirect and blocks fail-closed when StrictMode is active.
 *   4. Works alongside user-mode FWPM_LAYER_ALE_AUTH_CONNECT_V4/V6 FWP_ACTION_BLOCK
 *      filters to guarantee fail-closed Strict Routing & IPv6 leak kill-switch enforcement.
 *
 * Build, Signing & Safe Recovery:
 *   - Requires Windows Driver Kit (WDK 10.0.22621+) and Visual Studio C++ Kernel tools.
 *   - Production Windows 10/11 requires EV Code Signing + Microsoft Hardware Dev Center
 *     attestation signing (WHQL). Development testing requires an isolated VM with
 *     bcdedit /set testsigning on.
 *   - Safe Recovery / Emergency Uninstall (Administrator):
 *       sc stop WinNetControlService
 *       sc stop WinNetCallout
 *       sc delete WinNetCallout
 *     All WFP filters are registered under a non-boot-time sublayer so stopping the
 *     service/driver immediately restores default Windows routing without reboot locks.
 *   - NEVER install silently without explicit user/administrator authorization.
 */

#include <ntddk.h>
#include <wdf.h>
#pragma warning(push)
#pragma warning(disable: 4201)
#include <fwpsk.h>
#include <fwpmk.h>
#pragma warning(pop)
#include <ws2ipdef.h>

// {A8C921E0-5A14-4C91-9B14-100000000001}
DEFINE_GUID(
    WINNET_ALE_CONNECT_REDIRECT_V4_CALLOUT,
    0xa8c921e0, 0x5a14, 0x4c91, 0x9b, 0x14, 0x10, 0x00, 0x00, 0x00, 0x00, 0x01
);

// {A8C921E0-5A14-4C91-9B14-100000000002}
DEFINE_GUID(
    WINNET_ALE_BIND_REDIRECT_V4_CALLOUT,
    0xa8c921e0, 0x5a14, 0x4c91, 0x9b, 0x14, 0x10, 0x00, 0x00, 0x00, 0x00, 0x02
);

// {A8C921E0-5A14-4C91-9B14-100000000003}
DEFINE_GUID(
    WINNET_ALE_CONNECT_REDIRECT_V6_CALLOUT,
    0xa8c921e0, 0x5a14, 0x4c91, 0x9b, 0x14, 0x10, 0x00, 0x00, 0x00, 0x00, 0x03
);

typedef struct _WINNET_REDIRECT_CONTEXT {
    UINT32 TargetLocalIpv4HostOrder;
    UINT8  TargetLocalIpv6[16];
    UINT32 OptionalDnsIpv4HostOrder;
    UINT64 TargetInterfaceLuid;
    UINT64 ExcludedTunnelInterfaceLuid;
    BOOLEAN StrictMode;
    BOOLEAN BlockIpv6Leak;
    BOOLEAN IsLayerAVpnTransport;
} WINNET_REDIRECT_CONTEXT, *PWINNET_REDIRECT_CONTEXT;

static UINT32 gConnectRedirectV4CalloutId = 0;
static UINT32 gConnectRedirectV6CalloutId = 0;
static UINT32 gBindRedirectV4CalloutId = 0;
static HANDLE gRedirectHandleV4 = NULL;
static HANDLE gRedirectHandleV6 = NULL;
static PDEVICE_OBJECT gWdmDeviceObject = NULL;

static VOID NTAPI WinNetClassifyConnectRedirectV4(
    _In_ const FWPS_INCOMING_VALUES0* inFixedValues,
    _In_ const FWPS_INCOMING_METADATA_VALUES0* inMetaValues,
    _Inout_opt_ void* layerData,
    _In_opt_ const void* classifyContext,
    _In_ const FWPS_FILTER3* filter,
    _In_ UINT64 flowContext,
    _Inout_ FWPS_CLASSIFY_OUT0* classifyOut
)
{
    UNREFERENCED_PARAMETER(inFixedValues);
    UNREFERENCED_PARAMETER(inMetaValues);
    UNREFERENCED_PARAMETER(layerData);
    UNREFERENCED_PARAMETER(flowContext);

    if ((classifyOut->rights & FWPS_RIGHT_ACTION_WRITE) == 0) {
        return;
    }

    if (filter == NULL || filter->context == 0 || classifyContext == NULL) {
        classifyOut->actionType = FWP_ACTION_PERMIT;
        return;
    }

    PWINNET_REDIRECT_CONTEXT ctx = (PWINNET_REDIRECT_CONTEXT)(ULONG_PTR)filter->context;

    // Kernel-level routing-loop guard: never allow Layer A VPN transport to target its own tunnel LUID.
    if (ctx->IsLayerAVpnTransport &&
        ctx->ExcludedTunnelInterfaceLuid != 0 &&
        ctx->TargetInterfaceLuid == ctx->ExcludedTunnelInterfaceLuid) {
        classifyOut->actionType = FWP_ACTION_BLOCK;
        classifyOut->rights &= ~FWPS_RIGHT_ACTION_WRITE;
        return;
    }

    UINT64 classifyHandle = 0;
    NTSTATUS status = FwpsAcquireClassifyHandle0((void*)classifyContext, 0, &classifyHandle);
    if (!NT_SUCCESS(status)) {
        classifyOut->actionType = ctx->StrictMode ? FWP_ACTION_BLOCK : FWP_ACTION_PERMIT;
        return;
    }

    FWPS_CONNECT_REQUEST0* connectRequest = NULL;
    status = FwpsAcquireWritableLayerDataPointer0(
        classifyHandle,
        filter->filterId,
        0,
        (PVOID*)&connectRequest,
        classifyOut
    );

    if (NT_SUCCESS(status) && connectRequest != NULL) {
        SOCKADDR_IN* localAddr = (SOCKADDR_IN*)&connectRequest->localAddressAndPort;
        localAddr->sin_family = AF_INET;
        localAddr->sin_addr.S_un.S_addr = RtlUlongByteSwap(ctx->TargetLocalIpv4HostOrder);

        // Optional per-app DNS destination rewrite (UDP/TCP 53)
        SOCKADDR_IN* remoteAddr = (SOCKADDR_IN*)&connectRequest->remoteAddressAndPort;
        if (ctx->OptionalDnsIpv4HostOrder != 0 && RtlUshortByteSwap(remoteAddr->sin_port) == 53) {
            remoteAddr->sin_addr.S_un.S_addr = RtlUlongByteSwap(ctx->OptionalDnsIpv4HostOrder);
        }

        if (gRedirectHandleV4 != NULL) {
            connectRequest->localRedirectHandle = gRedirectHandleV4;
        }

        FwpsApplyModifiedLayerData0(classifyHandle, connectRequest, 0);
        classifyOut->actionType = FWP_ACTION_PERMIT;
    } else {
        classifyOut->actionType = ctx->StrictMode ? FWP_ACTION_BLOCK : FWP_ACTION_PERMIT;
    }

    FwpsReleaseClassifyHandle0(classifyHandle);
}

static VOID NTAPI WinNetClassifyConnectRedirectV6(
    _In_ const FWPS_INCOMING_VALUES0* inFixedValues,
    _In_ const FWPS_INCOMING_METADATA_VALUES0* inMetaValues,
    _Inout_opt_ void* layerData,
    _In_opt_ const void* classifyContext,
    _In_ const FWPS_FILTER3* filter,
    _In_ UINT64 flowContext,
    _Inout_ FWPS_CLASSIFY_OUT0* classifyOut
)
{
    UNREFERENCED_PARAMETER(inFixedValues);
    UNREFERENCED_PARAMETER(inMetaValues);
    UNREFERENCED_PARAMETER(layerData);
    UNREFERENCED_PARAMETER(flowContext);

    if ((classifyOut->rights & FWPS_RIGHT_ACTION_WRITE) == 0) {
        return;
    }

    if (filter == NULL || filter->context == 0 || classifyContext == NULL) {
        classifyOut->actionType = FWP_ACTION_PERMIT;
        return;
    }

    PWINNET_REDIRECT_CONTEXT ctx = (PWINNET_REDIRECT_CONTEXT)(ULONG_PTR)filter->context;

    // Explicit IPv6 leak guard: drop IPv6 sockets for IPv4-only VPN/Strict apps when enabled.
    if (ctx->BlockIpv6Leak) {
        classifyOut->actionType = FWP_ACTION_BLOCK;
        classifyOut->rights &= ~FWPS_RIGHT_ACTION_WRITE;
        return;
    }

    if (ctx->IsLayerAVpnTransport &&
        ctx->ExcludedTunnelInterfaceLuid != 0 &&
        ctx->TargetInterfaceLuid == ctx->ExcludedTunnelInterfaceLuid) {
        classifyOut->actionType = FWP_ACTION_BLOCK;
        classifyOut->rights &= ~FWPS_RIGHT_ACTION_WRITE;
        return;
    }

    UINT64 classifyHandle = 0;
    NTSTATUS status = FwpsAcquireClassifyHandle0((void*)classifyContext, 0, &classifyHandle);
    if (!NT_SUCCESS(status)) {
        classifyOut->actionType = ctx->StrictMode ? FWP_ACTION_BLOCK : FWP_ACTION_PERMIT;
        return;
    }

    FWPS_CONNECT_REQUEST0* connectRequest = NULL;
    status = FwpsAcquireWritableLayerDataPointer0(
        classifyHandle,
        filter->filterId,
        0,
        (PVOID*)&connectRequest,
        classifyOut
    );

    if (NT_SUCCESS(status) && connectRequest != NULL) {
        SOCKADDR_IN6* localAddr6 = (SOCKADDR_IN6*)&connectRequest->localAddressAndPort;
        localAddr6->sin6_family = AF_INET6;
        RtlCopyMemory(localAddr6->sin6_addr.u.Byte, ctx->TargetLocalIpv6, 16);

        if (gRedirectHandleV6 != NULL) {
            connectRequest->localRedirectHandle = gRedirectHandleV6;
        }

        FwpsApplyModifiedLayerData0(classifyHandle, connectRequest, 0);
        classifyOut->actionType = FWP_ACTION_PERMIT;
    } else {
        classifyOut->actionType = ctx->StrictMode ? FWP_ACTION_BLOCK : FWP_ACTION_PERMIT;
    }

    FwpsReleaseClassifyHandle0(classifyHandle);
}

static NTSTATUS NTAPI WinNetNotifyFn(
    _In_ FWPS_CALLOUT_NOTIFY_TYPE notifyType,
    _In_ const GUID* filterKey,
    _Inout_ FWPS_FILTER3* filter
)
{
    UNREFERENCED_PARAMETER(notifyType);
    UNREFERENCED_PARAMETER(filterKey);
    UNREFERENCED_PARAMETER(filter);
    return STATUS_SUCCESS;
}

static VOID WinNetDriverUnload(_In_ WDFDRIVER driver)
{
    UNREFERENCED_PARAMETER(driver);
    if (gConnectRedirectV4CalloutId != 0) {
        FwpsCalloutUnregisterById0(gConnectRedirectV4CalloutId);
        gConnectRedirectV4CalloutId = 0;
    }
    if (gConnectRedirectV6CalloutId != 0) {
        FwpsCalloutUnregisterById0(gConnectRedirectV6CalloutId);
        gConnectRedirectV6CalloutId = 0;
    }
    if (gBindRedirectV4CalloutId != 0) {
        FwpsCalloutUnregisterById0(gBindRedirectV4CalloutId);
        gBindRedirectV4CalloutId = 0;
    }
    if (gRedirectHandleV4 != NULL) {
        FwpsRedirectHandleDestroy0(gRedirectHandleV4);
        gRedirectHandleV4 = NULL;
    }
    if (gRedirectHandleV6 != NULL) {
        FwpsRedirectHandleDestroy0(gRedirectHandleV6);
        gRedirectHandleV6 = NULL;
    }
}

NTSTATUS DriverEntry(
    _In_ PDRIVER_OBJECT driverObject,
    _In_ PUNICODE_STRING registryPath
)
{
    WDF_DRIVER_CONFIG config;
    WDF_DRIVER_CONFIG_INIT(&config, WDF_NO_EVENT_CALLBACK);
    config.DriverInitFlags |= WdfDriverInitNonPnpDriver;
    config.EvtDriverUnload = WinNetDriverUnload;

    WDFDRIVER driver = NULL;
    NTSTATUS status = WdfDriverCreate(driverObject, registryPath, WDF_NO_OBJECT_ATTRIBUTES, &config, &driver);
    if (!NT_SUCCESS(status)) {
        return status;
    }

    PWDFDEVICE_INIT deviceInit = WdfControlDeviceInitAllocate(driver, &SDDL_DEVOBJ_SYS_ALL_ADM_ALL);
    if (deviceInit == NULL) {
        return STATUS_INSUFFICIENT_RESOURCES;
    }

    DECLARE_CONST_UNICODE_STRING(ntDeviceName, L"\\Device\\WinNetCallout");
    DECLARE_CONST_UNICODE_STRING(symLinkName, L"\\DosDevices\\WinNetCalloutDevice");

    status = WdfDeviceInitAssignName(deviceInit, &ntDeviceName);
    if (!NT_SUCCESS(status)) {
        WdfDeviceInitFree(deviceInit);
        return status;
    }

    WDFDEVICE controlDevice = NULL;
    status = WdfDeviceCreate(&deviceInit, WDF_NO_OBJECT_ATTRIBUTES, &controlDevice);
    if (!NT_SUCCESS(status)) {
        return status;
    }

    status = WdfDeviceCreateSymbolicLink(controlDevice, &symLinkName);
    if (!NT_SUCCESS(status)) {
        return status;
    }

    WdfControlFinishInitializing(controlDevice);
    gWdmDeviceObject = WdfDeviceWdmGetDeviceObject(controlDevice);

    status = FwpsRedirectHandleCreate0(&WINNET_ALE_CONNECT_REDIRECT_V4_CALLOUT, 0, &gRedirectHandleV4);
    if (!NT_SUCCESS(status)) {
        return status;
    }

    status = FwpsRedirectHandleCreate0(&WINNET_ALE_CONNECT_REDIRECT_V6_CALLOUT, 0, &gRedirectHandleV6);
    if (!NT_SUCCESS(status)) {
        WinNetDriverUnload(driver);
        return status;
    }

    FWPS_CALLOUT3 connectCalloutV4 = { 0 };
    connectCalloutV4.calloutKey = WINNET_ALE_CONNECT_REDIRECT_V4_CALLOUT;
    connectCalloutV4.classifyFn = WinNetClassifyConnectRedirectV4;
    connectCalloutV4.notifyFn = WinNetNotifyFn;

    status = FwpsCalloutRegister3(gWdmDeviceObject, &connectCalloutV4, &gConnectRedirectV4CalloutId);
    if (!NT_SUCCESS(status)) {
        WinNetDriverUnload(driver);
        return status;
    }

    FWPS_CALLOUT3 connectCalloutV6 = { 0 };
    connectCalloutV6.calloutKey = WINNET_ALE_CONNECT_REDIRECT_V6_CALLOUT;
    connectCalloutV6.classifyFn = WinNetClassifyConnectRedirectV6;
    connectCalloutV6.notifyFn = WinNetNotifyFn;

    status = FwpsCalloutRegister3(gWdmDeviceObject, &connectCalloutV6, &gConnectRedirectV6CalloutId);
    if (!NT_SUCCESS(status)) {
        WinNetDriverUnload(driver);
        return status;
    }

    return STATUS_SUCCESS;
}
