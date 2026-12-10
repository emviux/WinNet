using System.IO.Pipes;
using System.Text;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WinNet.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}

/// <summary>
/// Thin native Windows desktop host wrapping Microsoft Edge WebView2.
/// Serves the compiled React/TypeScript WinNet Control frontend from a virtual origin
/// (https://winnet.local) and relays IPC commands strictly over the SDDL-protected Named Pipe.
/// </summary>
public sealed class MainForm : Form
{
    private const string ServicePipeName = "WinNetControl.IPC";
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };

    public MainForm()
    {
        Text = "WinNet Control — Windows Internet Management";
        Width = 1440;
        Height = 900;
        MinimumSize = new System.Drawing.Size(1024, 680);
        BackColor = System.Drawing.Color.FromArgb(11, 15, 23);

        Controls.Add(_webView);
        Load += OnFormLoadAsync;
    }

    private async void OnFormLoadAsync(object? sender, EventArgs e)
    {
        await _webView.EnsureCoreWebView2Async();

        var wwwroot = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        if (!Directory.Exists(wwwroot))
        {
            MessageBox.Show(
                "Compiled React frontend assets (wwwroot/) not found next to WinNet.Desktop.exe. Run 'npm run build' and copy dist/ to wwwroot/.",
                "WinNet Control",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning);
            return;
        }

        _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
        _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
        _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
            "winnet.local",
            wwwroot,
            CoreWebView2HostResourceAccessKind.DenyCors);

        _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceivedAsync;
        _webView.CoreWebView2.Navigate("https://winnet.local/index.html");
    }

    private async void OnWebMessageReceivedAsync(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            var rawJson = e.WebMessageAsJson;
            if (string.IsNullOrWhiteSpace(rawJson) || rawJson.Length > 1024 * 1024) return;

            using var pipe = new NamedPipeClientStream(
                ".",
                ServicePipeName,
                PipeDirection.InOut,
                PipeOptions.Asynchronous);

            await pipe.ConnectAsync(2000);

            using var writer = new StreamWriter(pipe, Encoding.UTF8, leaveOpen: true) { AutoFlush = true };
            using var reader = new StreamReader(pipe, Encoding.UTF8, leaveOpen: true);

            await writer.WriteLineAsync(rawJson);
            var response = await reader.ReadLineAsync();
            if (!string.IsNullOrEmpty(response))
            {
                _webView.CoreWebView2.PostWebMessageAsJson(response);
            }
        }
        catch (Exception ex)
        {
            var errPayload = $"{{\"ok\":false,\"error\":\"WinNet.Service IPC unavailable: {ex.Message.Replace("\"", "'")}\"}}";
            _webView.CoreWebView2.PostWebMessageAsJson(errPayload);
        }
    }
}
