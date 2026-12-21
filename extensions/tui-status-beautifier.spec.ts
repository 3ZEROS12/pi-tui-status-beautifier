import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
  BUILTIN_PRESETS,
  VALID_STYLES,
  getPreset,
  normalizeExtensionName,
  resolveSeparator,
  resolveStyleKey,
  styleSeparator,
} from "./lib/presets";
import { sanitizeCustomConfig } from "./lib/config";
import {
  beautifyStatus,
  classifyStatus,
  formatBadge,
  formatFoldedBadges,
  isSpinningStatus,
  type Badge,
  type ThemeLike,
} from "./lib/badge";
import {
  createFooterFactory,
  formatCwdForFooter,
  renderBeautifiedFooter,
  type FooterRenderContext,
} from "./lib/footer";

const mockTheme: ThemeLike = {
  fg: (color: string, text: string) => `[${color}]${text}[/color]`,
  inverse: (text: string) => `[inv]${text}[/inv]`,
};

const stripTags = (s: string) => s.replace(/\[\/?[\w-]+\]/g, "");

describe("Presets & Extension Name Normalization", () => {
  it("normalizes known names and strips pi- / package suffixes from unknown extensions", () => {
    expect(normalizeExtensionName("plannotator")).toBe("plan");
    expect(normalizeExtensionName("pi-control-chrome")).toBe("chrome");
    expect(normalizeExtensionName("pi-anchor")).toBe("anchor");
    expect(normalizeExtensionName("@acme/pi-git-extension")).toBe("git");
    expect(normalizeExtensionName("pi-lsp-plugin")).toBe("lsp");
  });

  it("renders all 4 font-safe presets distinctly and migrates retired style keys", () => {
    const outClaude = stripTags(beautifyStatus("chrome", "ready", mockTheme, "claude") || "");
    const outStream = stripTags(beautifyStatus("chrome", "ready", mockTheme, "stream") || "");
    const outNord = stripTags(beautifyStatus("chrome", "ready", mockTheme, "nord") || "");
    const outGlow = beautifyStatus("chrome", "ready", mockTheme, "glow") || "";

    expect(outClaude).toBe("chrome · ● (ready)");
    expect(outStream).toBe("chrome ❯ ✓ (ready)");
    expect(outNord).toBe("chrome ‹◆ ready›");
    expect(outGlow).toContain("[inv]");
    expect(outGlow).toContain("● ready");

    expect(resolveStyleKey("powerline")).toBe("nord");
    expect(resolveStyleKey("linear")).toBe("stream");
    expect(resolveStyleKey("default")).toBe("off");
    expect(new Set([outClaude, outStream, outNord, stripTags(outGlow)]).size).toBe(4);
  });

  it("dims both dot and chevron separators cleanly when theme provides fg", () => {
    const fg = vi.fn((_color: string, text: string) => `<${text}>`);
    for (const style of VALID_STYLES) {
      if (style === "custom" || style === "off") continue;
      const sep = resolveSeparator(getPreset(style));
      const styled = styleSeparator(sep, { fg });
      const expectDimmed = /[·│⁝❯»]/.test(sep);
      expect(styled).toBe(expectDimmed ? `<${sep}>` : sep);
    }
    expect(styleSeparator(" · ", { fg })).toBe("< · >");
    expect(styleSeparator(" ", { fg })).toBe(" ");
  });
});

describe("Non-Destructive Badge Parsing & Unified Priority", () => {
  it("strips ANSI color escapes cleanly without leaking parameter numbers", () => {
    const rgb = beautifyStatus("ext", "\x1b[38;2;255;0;255mactive\x1b[0m (45)", mockTheme, "claude") || "";
    const c256 = beautifyStatus("ext", "\x1b[38;5;108mactive\x1b[0m (12)", mockTheme, "stream") || "";
    expect(rgb).toContain("active (45)");
    expect(rgb).not.toContain("255");
    expect(c256).toContain("active (12)");
    expect(c256).not.toContain("108");
  });

  it("preserves meaningful text around numbers, symbols, and errors instead of stripping words", () => {
    const portErr = stripTags(beautifyStatus("server", "error: port 3000 in use", mockTheme, "claude") || "");
    expect(portErr).toBe("server · ▲ (error: port 3000 in use)");

    const lsp = stripTags(beautifyStatus("lsp", "lsp: tsserver ready", mockTheme, "claude") || "");
    expect(lsp).toBe("lsp · ● (tsserver ready)");

    const pr = stripTags(beautifyStatus("git", "PR #124 checks ok (3/3)", mockTheme, "claude") || "");
    expect(pr).toBe("git · ● (PR #124 checks ok (3/3))");

    const question = formatBadge("hint", "why?", mockTheme, "claude");
    expect(question?.severity).toBe("success");
  });

  it("preserves ecosystem glyphs without duplicating leading glyphs", () => {
    const anchor = stripTags(beautifyStatus("anchor", "⌖ 3", mockTheme, "claude") || "");
    expect(anchor).toBe("anchor · ⌖ (3)");

    const toolflow = stripTags(beautifyStatus("toolflow", "⌬ ~1.2k saved", mockTheme, "claude") || "");
    expect(toolflow).toBe("toolflow · ⌬ (~1.2k saved)");

    const lingual = stripTags(beautifyStatus("lingual", "[zh ⇄ en · Companion]", mockTheme, "nord") || "");
    expect(lingual).toBe("lingual ‹⇄ zh ⇄ en · Companion›");
  });

  it("unifies severity and high-priority classification across paused/offline/stopped/running", () => {
    expect(classifyStatus("worker", "paused")).toMatchObject({ severity: "warning", isHighPriority: true });
    expect(classifyStatus("worker", "offline")).toMatchObject({ severity: "error", isHighPriority: true });
    expect(classifyStatus("worker", "stopped")).toMatchObject({ severity: "error", isHighPriority: true });
    expect(classifyStatus("subagent", "working")).toMatchObject({ isHighPriority: true, isSpinning: true });
    expect(classifyStatus("toolflow", "[1/3] Implementing · ~850 saved")).toMatchObject({
      isHighPriority: true,
      isSpinning: true,
    });
    expect(isSpinningStatus("loading...")).toBe(true);
  });

  it("clamps overlong CJK details by visual columns and keeps custom inverse width parity", () => {
    const wide = "\u8A9E".repeat(40);
    const badge = formatBadge("myplugin", wide, mockTheme, "claude")!;
    expect(visibleWidth(stripTags(badge.rendered))).toBeLessThanOrEqual(48);

    const cfg = { inverse: true, separator: " · " };
    const plain = formatBadge("chrome", "ready", null, "custom", cfg)!;
    const themed = formatBadge("chrome", "ready", mockTheme, "custom", cfg)!;
    expect(visibleWidth(stripTags(themed.rendered))).toBe(plain.width);

    const sanitized = sanitizeCustomConfig({
      prefix: "\u{1F468}".repeat(20),
      separator: "\u8A9E".repeat(20),
      brackets: ["‹", "›"],
    });
    expect(sanitized?.prefix).not.toContain("\uFFFD");
    expect([...(sanitized?.prefix || "")].length).toBe(16);
    expect([...(sanitized?.separator || "")].length).toBe(12);
    expect(Object.keys(BUILTIN_PRESETS)).toEqual(["claude", "stream", "nord", "glow"]);
  });
});

describe("Incremental Priority Folding", () => {
  it("packs compact idle badges greedily alongside high-priority badges before folding", () => {
    const badges: Badge[] = [
      formatBadge("chrome", "ready", null, "claude")!,
      formatBadge("database", "ready", null, "claude")!,
      formatBadge("toolflow", "[1/3] building", null, "claude")!,
    ];

    // All compact = 55 cols; high(29) + chrome(10) + sep(4) + (+1 idle)(9) = 52 <= 53 -> keeps chrome!
    const greedy = formatFoldedBadges(badges, 53, null);
    expect(greedy).toContain("toolflow");
    expect(greedy).toContain("chrome · ●");
    expect(greedy).toContain("(+1 idle)");
    expect(greedy).not.toContain("database");

    // width 42 -> only high fits with (+2 idle)
    const foldedAll = formatFoldedBadges(badges, 42, null);
    expect(foldedAll).toContain("toolflow");
    expect(foldedAll).toContain("(+2 idle)");

    // Ultra-narrow: never exceeds budget
    const ultra = formatFoldedBadges(badges, 12, null);
    expect(visibleWidth(ultra)).toBeLessThanOrEqual(12);
  });
});

describe("Pi 1.7–1.10 Telemetry Footer & Live Spinner Timer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches Pi 1.7–1.10 usage accumulation, latest CH%, ~/path shortening, (sub), ?/<win>, and provider", () => {
    const prevHome = process.env.HOME;
    process.env.HOME = "/home/jason";
    try {
      const ctx: FooterRenderContext = {
        cwd: "/home/jason/projects/app",
        model: {
          id: "claude-sonnet-4",
          provider: "anthropic",
          reasoning: true,
          contextWindow: 200_000,
        },
        thinkingLevel: "high",
        routedModel: { model: { id: "claude-haiku" }, thinkingLevel: "low" },
        sessionManager: {
          getCwd: () => "/home/jason/projects/app",
          getSessionName: () => "auth-refactor",
          getEntries: () => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: { input: 1000, output: 200, cacheRead: 1000, cacheWrite: 500, cost: { total: 0.012 } },
              },
            },
            {
              type: "message",
              message: {
                role: "toolResult",
                usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, cost: { total: 0.002 } },
              },
            },
            {
              type: "compaction",
              usage: { input: 300, output: 100, cacheRead: 200, cacheWrite: 0, cost: { total: 0.001 } },
            },
          ],
        },
        getContextUsage: () => ({ tokens: null, contextWindow: 200_000, percent: null }),
        modelRegistry: { isUsingSubscription: () => true },
      };

      const footerData = {
        getGitBranch: () => "feat/rewrite",
        getExtensionStatuses: () => new Map([["anchor", "⌖ 2"]]),
        getAvailableProviderCount: () => 2,
      };

      const lines = renderBeautifiedFooter(160, null, mockTheme, footerData, ctx, "claude");
      const clean1 = stripTags(lines[0]);
      const clean2 = stripTags(lines[1]);

      expect(clean1).toContain(formatCwdForFooter("/home/jason/projects/app", "/home/jason"));
      expect(clean1).toContain("(feat/rewrite)");
      expect(clean1).toContain("auth-refactor");
      expect(clean1).toContain("↑1.4k");
      expect(clean1).toContain("↓350");
      expect(clean1).toContain("R1.2k");
      expect(clean1).toContain("W500");
      // Latest assistant turn CH% = 1000 / (1000 + 1000 + 500) = 40.0%
      expect(clean1).toContain("CH40.0%");
      expect(clean1).toContain("$0.015 (sub)");
      expect(clean1).toContain("?/200k");
      expect(clean1).toContain("(anthropic)");
      expect(clean1).toContain("claude-sonnet-4 • high → claude-haiku • low");
      expect(clean2).toBe("anchor · ⌖ (2)");
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
    }
  });

  it("drops raw token counters before cost/context% on medium-narrow Line 1", () => {
    const ctx: FooterRenderContext = {
      cwd: "/repo",
      model: { id: "gpt-4o", contextWindow: 128_000, reasoning: false },
      sessionManager: {
        getEntries: () => [
          {
            type: "message",
            message: {
              role: "assistant",
              usage: { input: 5000, output: 1200, cacheRead: 3000, cacheWrite: 400, cost: { total: 0.05 } },
            },
          },
        ],
      },
      getContextUsage: () => ({ tokens: 32_000, contextWindow: 128_000, percent: 25 }),
    };
    const footerData = { getGitBranch: () => "main", getExtensionStatuses: () => new Map() };

    const narrowLines = renderBeautifiedFooter(56, null, mockTheme, footerData, ctx, "claude");
    const clean1 = stripTags(narrowLines[0]);
    expect(clean1).toContain("$0.050");
    expect(clean1).toContain("25.0%/128k");
    expect(clean1).not.toContain("↑5.0k");
    expect(visibleWidth(clean1)).toBeLessThanOrEqual(56);

    const tinyLines = renderBeautifiedFooter(8, null, mockTheme, footerData, ctx, "claude");
    expect(visibleWidth(stripTags(tinyLines[0]))).toBeLessThanOrEqual(8);
  });

  it("drives a real 300ms interval spinner only while a badge is running and cleans up on dispose", async () => {
    const { applyConfig, loadConfig } = await import("./lib/config");
    applyConfig(loadConfig(), { style: "claude", fullFooter: true });

    const requestRender = vi.fn();
    let branchCallback: (() => void) | undefined;
    const statuses = new Map([["subagent", "working"]]);
    const ctx = {
      cwd: "/tmp/app",
      model: { id: "claude" },
      sessionManager: { getEntries: () => [] },
      getContextUsage: () => undefined,
    } as never;
    const footerData = {
      getGitBranch: () => "main",
      getExtensionStatuses: () => statuses,
      getAvailableProviderCount: () => 1,
      onBranchChange: (cb: () => void) => {
        branchCallback = cb;
        return () => {
          branchCallback = undefined;
        };
      },
    };

    const component = createFooterFactory(ctx)({ requestRender } as never, mockTheme as never, footerData);
    component.render(80);
    vi.advanceTimersByTime(650);
    expect(requestRender).toHaveBeenCalledTimes(2);

    // Turning badge idle stops spinner interval automatically.
    statuses.set("subagent", "ready");
    component.render(80);
    vi.advanceTimersByTime(650);
    expect(requestRender).toHaveBeenCalledTimes(2);

    // Branch change listener works and dispose cleans everything up.
    branchCallback?.();
    expect(requestRender).toHaveBeenCalledTimes(3);
    component.dispose();
    expect(branchCallback).toBeUndefined();
  });
});
