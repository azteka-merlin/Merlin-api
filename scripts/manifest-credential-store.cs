using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

internal sealed class ManifestCredentialStore
{
    private readonly string file;
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Merlin.Manifests.Hubcap.v1");

    internal ManifestCredentialStore(string file) { this.file = file; }

    internal string Load()
    {
        if (!File.Exists(file)) return "";
        byte[] plaintext = ProtectedData.Unprotect(File.ReadAllBytes(file), Entropy, DataProtectionScope.CurrentUser);
        try { return Encoding.UTF8.GetString(plaintext); }
        finally { Array.Clear(plaintext, 0, plaintext.Length); }
    }

    internal void Save(string value)
    {
        if (String.IsNullOrWhiteSpace(value)) throw new ArgumentException("Informe a chave do Hubcap.");
        byte[] plaintext = Encoding.UTF8.GetBytes(value);
        byte[] encrypted;
        try { encrypted = ProtectedData.Protect(plaintext, Entropy, DataProtectionScope.CurrentUser); }
        finally { Array.Clear(plaintext, 0, plaintext.Length); }
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        string temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temporary, encrypted);
            if (File.Exists(file)) File.Replace(temporary, file, null);
            else
            {
                try { File.Move(temporary, file); }
                catch (IOException) { if (!File.Exists(file)) throw; File.Replace(temporary, file, null); }
            }
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    internal void Clear() { if (File.Exists(file)) File.Delete(file); }
}
