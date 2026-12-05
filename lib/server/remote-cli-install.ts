/** Included in the broker running as the existing SSH user on a Unix server. */
export const REMOTE_CLI_PY = String.raw`
import subprocess, tempfile

cli_setup_lock = threading.Lock()
cli_installers = {
    "claude": ("https://claude.ai/install.sh", ["stable"], {"DISABLE_AUTOUPDATER": "1"}),
    "codex": ("https://chatgpt.com/codex/install.sh", ["--no-modify-path"], {}),
    "grok": ("https://x.ai/cli/install.sh", [], {"GROK_CHANNEL": "stable"}),
    "opencode": ("https://opencode.ai/v2/install", ["--no-modify-path"], {}),
}

def cli_paths():
    home = os.path.expanduser("~")
    try:
        login_path = subprocess.check_output(
            ["bash", "-lc", 'printf "%s" "$PATH"'], stderr=subprocess.DEVNULL, timeout=5
        ).decode().strip().splitlines()[-1]
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        login_path = os.environ.get("PATH", os.defpath)
    user_bins = (".local/bin", ".grok/bin", ".opencode/bin", ".bun/bin", ".npm-global/bin", ".cargo/bin")
    search = os.pathsep.join([login_path] + [os.path.join(home, item) for item in user_bins])
    found = {name: shutil.which(name, path=search) for name in cli_installers}
    return {name: os.path.abspath(item) for name, item in found.items() if item}

def install_cli(name):
    with cli_setup_lock:
        found = cli_paths()
        if name in found:
            return {"paths": found}
        url, args, overrides = cli_installers[name]
        try:
            with tempfile.TemporaryDirectory(prefix="jarvis-cli-") as work:
                script = os.path.join(work, "install.sh")
                subprocess.run([
                    "curl", "--fail", "--silent", "--show-error", "--location",
                    "--proto", "=https", "--proto-redir", "=https",
                    "--max-time", "45", "--output", script, url,
                ], check=True, timeout=50, capture_output=True)
                env = dict(os.environ, **overrides)
                process = subprocess.Popen(
                    ["bash", script] + args, cwd=os.path.expanduser("~"), env=env,
                    start_new_session=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
                )
                try:
                    output, _ = process.communicate(timeout=300)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.communicate()
                    raise
                if process.returncode:
                    message = output.decode("utf-8", "replace").strip().splitlines()
                    raise RuntimeError(message[-1][:250] if message else "Installer failed.")
            found = cli_paths()
            binary = found.pop(name, None)
            if not binary:
                raise RuntimeError("The installer finished but the CLI was not found.")
            subprocess.run([binary, "--version"], check=True, timeout=30, capture_output=True)
            found[name] = binary
            return {"paths": found}
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            return {"paths": found, "error": str(exc)}
`;
