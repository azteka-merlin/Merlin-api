using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

internal static class ManifestCredentialTests
{
    private static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static void Main()
    {
        string root = Path.Combine(Path.GetTempPath(), "merlin-manifest-credentials-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            string file = Path.Combine(root, "hubcap-key.bin");
            ManifestCredentialStore store = new ManifestCredentialStore(file);
            Check(store.Load() == "", "Missing credential must be empty.");
            store.Save("test-only-hubcap-key-first");
            Check(store.Load() == "test-only-hubcap-key-first", "DPAPI round trip failed.");
            Check(!Encoding.UTF8.GetString(File.ReadAllBytes(file)).Contains("test-only-hubcap-key"), "Plaintext was persisted.");
            store.Save("test-only-hubcap-key-replacement");
            Check(store.Load() == "test-only-hubcap-key-replacement", "Replacement failed.");
            Check(Directory.GetFiles(root).Length == 1, "Temporary files leaked.");
            File.WriteAllBytes(file, new byte[] { 1, 2, 3 });
            bool rejected = false;
            try { store.Load(); } catch (CryptographicException) { rejected = true; }
            Check(rejected, "Corrupt credential must be rejected.");
            store.Save("test-only-hubcap-key-recovered");
            Check(store.Load() == "test-only-hubcap-key-recovered", "Recovery failed.");
            string keep = Path.Combine(root, "keep.txt");
            File.WriteAllText(keep, "unrelated");
            store.Clear(); store.Clear();
            Check(store.Load() == "" && File.ReadAllText(keep) == "unrelated", "Forget must remove only the credential.");
            Console.WriteLine("PASS: DPAPI round trip, ciphertext, replace, corrupt input, recovery and scoped deletion.");
        }
        finally
        {
            if (Path.GetDirectoryName(root) != Path.GetTempPath().TrimEnd(Path.DirectorySeparatorChar)) throw new Exception("Invalid fixture path.");
            Directory.Delete(root, true);
        }
    }
}
