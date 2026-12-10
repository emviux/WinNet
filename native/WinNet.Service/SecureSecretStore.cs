using System.Security.Cryptography;
using System.Text;

namespace WinNet.Service;

/// <summary>
/// Windows DPAPI secret storage for optional Multipath Relay keys.
/// Ensures relay authentication keys or certificates are NEVER written in plaintext inside
/// exported JSON configuration profiles or localStorage.
/// </summary>
public sealed class SecureSecretStore
{
    private static readonly byte[] AppEntropy = Encoding.UTF8.GetBytes("WinNetControl.DPAPI.v3");
    private readonly string _secretsDirectory;

    public SecureSecretStore()
    {
        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        _secretsDirectory = Path.Combine(programData, "WinNetControl", "Secrets");
    }

    public void StoreProtectedSecret(string secretName, string plaintextValue)
    {
        if (!OperatingSystem.IsWindows())
        {
            throw new PlatformNotSupportedException("Windows DPAPI secret storage requires Windows 10/11.");
        }

        var safeName = SanitizeSecretKey(secretName);
        Directory.CreateDirectory(_secretsDirectory);
        var path = Path.Combine(_secretsDirectory, $"{safeName}.dpapi");

        var rawBytes = Encoding.UTF8.GetBytes(plaintextValue);
        var protectedBytes = ProtectedData.Protect(rawBytes, AppEntropy, DataProtectionScope.LocalMachine);
        File.WriteAllBytes(path, protectedBytes);
    }

    public string? ReadProtectedSecret(string secretName)
    {
        if (!OperatingSystem.IsWindows()) return null;

        var safeName = SanitizeSecretKey(secretName);
        var path = Path.Combine(_secretsDirectory, $"{safeName}.dpapi");
        if (!File.Exists(path)) return null;

        var protectedBytes = File.ReadAllBytes(path);
        var rawBytes = ProtectedData.Unprotect(protectedBytes, AppEntropy, DataProtectionScope.LocalMachine);
        return Encoding.UTF8.GetString(rawBytes);
    }

    private static string SanitizeSecretKey(string secretName)
    {
        if (string.IsNullOrWhiteSpace(secretName))
        {
            throw new ArgumentException("Secret name must not be empty.", nameof(secretName));
        }

        var cleaned = new string(secretName.Where(c => char.IsLetterOrDigit(c) || c == '-' || c == '_').ToArray());
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            throw new ArgumentException("Secret name contains no valid identifier characters.", nameof(secretName));
        }
        return cleaned;
    }
}
