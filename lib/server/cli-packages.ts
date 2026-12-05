import type { CodeCliId } from "../code-clis";

type Artifact = { name: string; url: string; sha256: string };
const npm = "https://registry.npmjs.org";
const grok = (name: string, sha256: string): Artifact => ({
  name: `${name}.exe`,
  url: `https://x.ai/cli/${name}-1.0.100-windows-x86_64.exe`,
  sha256,
});
const codexRoot = "package/vendor/x86_64-pc-windows-msvc";

export const CLI_PACKAGES: Record<CodeCliId, {
  entry: string;
  extract?: string;
  artifacts: Artifact[];
}> = {
  claude: {
    entry: "package/claude.exe",
    extract: "package/claude.exe",
    artifacts: [{
      name: "claude.tgz",
      url: `${npm}/@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.336.tgz`,
      sha256: "4e4704504e16b9f06164201323913445a4085c2e497296300b13f226f1b45929",
    }],
  },
  codex: {
    entry: `${codexRoot}/bin/codex.exe`,
    extract: codexRoot,
    artifacts: [{
      name: "codex.tgz",
      url: `${npm}/@openai/codex/-/codex-0.174.0-win32-x64.tgz`,
      sha256: "75476ea16558f31a44873c515d70b0fdd8296b524f9ab9fbe417677da7969ffa",
    }],
  },
  grok: {
    entry: "grok.exe",
    artifacts: [
      grok("grok", "c80574bea568901229ebb7f4a48e9b9f2e0cf1ac20b4b1d0175a63fa8e8a5692"),
      grok("grove", "5928d9310b87543ca4069722442b06d9f67c73b8f737084d9e2641892e37213f"),
      grok("grove-fsmonitor", "eb544ab70dab82d930c20991776ef3f72ab9069435f5af63fb0fb81660eb260c"),
      grok("grove-credential", "cf7f7688500abc9d2da89027cb8ef20d3f1973a9a70c0f9376098c6d0c1fdc8a"),
    ],
  },
  opencode: {
    entry: "package/bin/opencode.exe",
    extract: "package/bin/opencode.exe",
    artifacts: [{
      name: "opencode.tgz",
      url: `${npm}/@opencode/cli-windows-x64/-/cli-windows-x64-2.4.4.tgz`,
      sha256: "1d6f07267a615b0327d23b12b54a544342b530defff5c59cf447bbe7f132c2cd",
    }],
  },
};
