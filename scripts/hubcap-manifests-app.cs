using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class ManifestApp : Form
{
    private readonly TextBox key = new TextBox { UseSystemPasswordChar = true };
    private readonly TextBox folder = new TextBox();
    private readonly CheckBox zip = new CheckBox { Text = "Criar um ZIP por jogo", AutoSize = true };
    private readonly TextBox log = new TextBox {
        Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill
    };
    private readonly Label status = new Label { Text = "Pronto para executar.", AutoSize = true, Anchor = AnchorStyles.Left };
    private readonly Button run = new Button { Text = "Executar", AutoSize = true };
    private readonly Button browse = new Button { Text = "Escolher pasta…", AutoSize = true };
    private readonly Button results = new Button { Text = "Abrir resultados", AutoSize = true, Enabled = false };
    private readonly Button forgetKey = new Button { Text = "Esquecer chave", AutoSize = true };
    private readonly ManifestCredentialStore credentials = new ManifestCredentialStore(Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Merlin", "Manifests", "hubcap-key.bin"));
    private bool running;
    private string resultPath;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new ManifestApp());
    }

    private ManifestApp()
    {
        Text = "Merlin Manifests";
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Font;
        ClientSize = new Size(660, 425);
        MinimumSize = new Size(520, 350);

        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 2, RowCount = 7 };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        for (int i = 0; i < 6; i++) layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Insert(5, new RowStyle(SizeType.Percent, 100));
        Controls.Add(layout);

        AddWide(layout, new Label { Text = "Chave do Hubcap", AutoSize = true }, 0);
        key.Dock = DockStyle.Fill;
        AddWide(layout, key, 1);
        AddWide(layout, new Label { Text = "Pasta com os arquivos .lua", AutoSize = true }, 2);
        folder.Dock = DockStyle.Fill;
        var defaultFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "ABDM", "luas");
        if (Directory.Exists(defaultFolder)) folder.Text = defaultFolder;
        layout.Controls.Add(folder, 0, 3);
        layout.Controls.Add(browse, 1, 3);
        AddWide(layout, zip, 4);
        AddWide(layout, log, 5);

        var actions = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, WrapContents = false };
        actions.Controls.Add(run);
        actions.Controls.Add(results);
        actions.Controls.Add(forgetKey);
        actions.Controls.Add(status);
        AddWide(layout, actions, 6);
        AcceptButton = run;
        LoadSavedKey();
        forgetKey.Click += delegate {
            try { credentials.Clear(); key.Clear(); status.Text = "Chave salva removida."; }
            catch { status.Text = "Não foi possível remover a chave salva."; }
        };

        browse.Click += delegate {
            using (var dialog = new FolderBrowserDialog {
                Description = "Selecione a pasta com os arquivos .lua",
                SelectedPath = Directory.Exists(folder.Text) ? folder.Text : "",
                ShowNewFolderButton = false
            }) {
                if (dialog.ShowDialog(this) == DialogResult.OK) folder.Text = dialog.SelectedPath;
            }
        };
        run.Click += async delegate { await RunScript(); };
        results.Click += delegate {
            if (Directory.Exists(resultPath)) Process.Start(resultPath);
        };
        FormClosing += delegate(object sender, FormClosingEventArgs args) {
            if (running && args.CloseReason == CloseReason.UserClosing) {
                args.Cancel = true;
                status.Text = "Aguarde o processamento terminar.";
            }
        };
    }

    private static void AddWide(TableLayoutPanel layout, Control control, int row)
    {
        layout.Controls.Add(control, 0, row);
        layout.SetColumnSpan(control, 2);
    }

    private void AppendLine(string line)
    {
        if (line == null || IsDisposed || Disposing) return;
        if (InvokeRequired) {
            try { BeginInvoke(new Action<string>(AppendLine), line); }
            catch (InvalidOperationException) { }
            return;
        }
        log.AppendText(line + Environment.NewLine);
    }

    private void LoadSavedKey()
    {
        try {
            key.Text = credentials.Load();
            if (!String.IsNullOrWhiteSpace(key.Text)) status.Text = "Chave salva recuperada para este usuário.";
        } catch { status.Text = "Não foi possível ler a chave salva. Informe-a novamente."; }
    }

    private async Task RunScript()
    {
        if (running) return;
        var selected = folder.Text.Trim();
        if (!Directory.Exists(selected)) {
            status.Text = "Selecione uma pasta válida.";
            browse.Focus();
            return;
        }
        if (string.IsNullOrWhiteSpace(key.Text)) LoadSavedKey();
        if (string.IsNullOrWhiteSpace(key.Text)) {
            status.Text = "Informe a chave do Hubcap.";
            key.Focus();
            return;
        }

        running = true;
        key.Enabled = folder.Enabled = zip.Enabled = browse.Enabled = run.Enabled = results.Enabled = forgetKey.Enabled = false;
        resultPath = Path.Combine(selected, "results-package");
        log.Clear();
        status.Text = "Processando…";
        try {
            credentials.Save(key.Text.Trim());
            var startInfo = new ProcessStartInfo {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe"),
                Arguments = "-NoLogo -NoProfile -NonInteractive -Command -",
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            };
            var command = CreateScriptCommand(zip.Checked);
            startInfo.EnvironmentVariables["HBCP_KEY"] = key.Text.Trim();
            startInfo.EnvironmentVariables["MERLIN_MANIFEST_LUA_DIRECTORY"] = selected;
            key.Clear();
            using (var child = new Process { StartInfo = startInfo }) {
                child.OutputDataReceived += (sender, args) => AppendLine(args.Data);
                child.ErrorDataReceived += (sender, args) => AppendLine(args.Data);
                try { child.Start(); }
                finally { startInfo.EnvironmentVariables.Remove("HBCP_KEY"); }
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
                var code = await Task.Run(() => {
                    using (var input = child.StandardInput) input.WriteLine(command);
                    child.WaitForExit();
                    return child.ExitCode;
                });
                status.Text = code == 0 ? "Concluído." : code == 2 ? "Concluído com falhas." : "Não foi possível concluir.";
            }
        } catch (Exception error) {
            AppendLine(error.Message);
            status.Text = "Não foi possível concluir.";
        } finally {
            running = false;
            key.Enabled = folder.Enabled = zip.Enabled = browse.Enabled = run.Enabled = forgetKey.Enabled = true;
            results.Enabled = Directory.Exists(resultPath);
        }
    }

    private static string CreateScriptCommand(bool zipMode)
    {
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Merlin.DownloadHubcapManifests"))
        using (var reader = new StreamReader(resource, Encoding.UTF8)) {
            var script = Convert.ToBase64String(Encoding.UTF8.GetBytes(reader.ReadToEnd()));
            return "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $ProgressPreference = 'SilentlyContinue'; "
                + "try { & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + script + "'))))"
                + (zipMode ? " -Zip" : "")
                + "; exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }";
        }
    }
}
