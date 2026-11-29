import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import initExtension from "./tui-status-beautifier";
import {
  applyConfig,
  loadConfig,
  rawStatuses,
  removeBeautifierSettings,
  resetRuntime,
  runtime,
  settingsPaths,
  writeBeautifierSettings,
} from "./lib/config";
import { renderBeautifiedFooter } from "./lib/footer";
import {
  createBeautifyAutocompleteProvider,
  getBeautifyCompletions,
  runBeautify,
  STYLE_MENU,
} from "./lib/command";
import { VALID_STYLES } from "./lib/presets";
import type { ThemeLike } from "./lib/badge";

const mockTheme: ThemeLike = {
  fg: (color: string, text: string) => `[${color}]${text}[/color]`,
  inverse: (text: string) => `[inv]${text}[/inv]`,
};

let home: string;
let project: string;
let previousHome: string | undefined;
let previousUserProfile: string | undefined;
let previousAgentDir: string | undefined;
let previousConfigDir: string | undefined;

const globalSettings = () => path.join(home, ".pi", "agent", "settings.json");
const localSettings = () => path.join(project, ".pi", "settings.json");

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf-8");
}

beforeEach(() => {
  previousHome = process.env.HOME;
  previousUserProfile = process.env.USERPROFILE;
  previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  previousConfigDir = process.env.PI_CONFIG_DIR;
  home = fs.mkdtempSync(path.join(os.tmpdir(), "beautifier-home-"));
  project = fs.mkdtempSync(path.join(os.tmpdir(), "beautifier-proj-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.PI_CODING_AGENT_DIR;
  delete process.env.PI_CONFIG_DIR;
  rawStatuses.clear();
  resetRuntime();
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousUserProfile;
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  if (previousConfigDir === undefined) delete process.env.PI_CONFIG_DIR;
  else process.env.PI_CONFIG_DIR = previousConfigDir;
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
  rawStatuses.clear();
});

describe("Config Resolution, Opt-in Defaults & Safe Settings Writes", () => {
  it("defaults to status-only (fullFooter=false) without polluting native Pi footer", () => {
    const cfg = loadConfig(project);
    expect(cfg.style).toBe("claude");
    expect(cfg.fullFooter).toBe(false);
    expect(cfg.hasLocalOverride).toBe(false);
  });

  it("writes to global settings even if local .pi/settings.json exists without beautifier", () => {
    writeJson(localSettings(), { model: "sonnet" });
    const cfg = loadConfig(project);
    expect(cfg.targetSettingsPath).toBe(globalSettings());

    writeJson(localSettings(), { model: "sonnet", beautifier: { style: "nord" } });
    expect(loadConfig(project).targetSettingsPath).toBe(localSettings());
  });

  it("does not mutate runtime state when read and migrates retired presets cleanly", () => {
    writeJson(localSettings(), { beautifier: { style: "tokyo" } });
    runtime.style = "stream";

    const cfg = loadConfig(project);
    expect(cfg.style).toBe("nord");
    expect(runtime.style).toBe("stream");
  });

  it("local style overrides global and inherits fullFooter without losing custom config on style change", () => {
    writeJson(globalSettings(), { beautifier: { style: "claude", fullFooter: true, custom: { separator: " | " } } });
    writeJson(localSettings(), { beautifier: { style: "nord" } });

    const cfg = loadConfig(project);
    expect(cfg.style).toBe("nord");
    expect(cfg.fullFooter).toBe(true);
    expect(cfg.custom?.separator).toBe(" | ");

    writeBeautifierSettings(globalSettings(), "stream", false);
    const reloadedGlobal = JSON.parse(fs.readFileSync(globalSettings(), "utf-8"));
    expect(reloadedGlobal.beautifier.custom).toEqual({ separator: " | " });
  });

  it("removeBeautifierSettings deletes beautifier from both local and global while keeping sibling keys", () => {
    writeJson(globalSettings(), { theme: "dark", beautifier: { style: "claude" } });
    writeJson(localSettings(), { customSetting: true, beautifier: { style: "nord" } });

    const res = removeBeautifierSettings(project);
    expect(res.removed).toHaveLength(2);
    expect(JSON.parse(fs.readFileSync(globalSettings(), "utf-8"))).toEqual({ theme: "dark" });
    expect(JSON.parse(fs.readFileSync(localSettings(), "utf-8"))).toEqual({ customSetting: true });
    expect(settingsPaths(project).globalPath).toBe(globalSettings());
  });
});

describe("/beautify Command Flow, Direct Custom JSON Editor & Completions", () => {
  it("supports status-only default, /beautify footer toggles, and explicit scope switches", async () => {
    applyConfig(loadConfig(project));
    const setFooter = vi.fn();
    const notify = vi.fn();
    const ctx = {
      cwd: project,
      hasUI: true,
      ui: {
        theme: mockTheme,
        setStatus: vi.fn(),
        setFooter,
        notify,
        select: vi.fn(),
      },
    } as never;

    await runBeautify(null, "nord", ctx);
    expect(runtime.style).toBe("nord");
    expect(runtime.fullFooter).toBe(false);
    expect(setFooter).toHaveBeenLastCalledWith(undefined);

    await runBeautify(null, "footer on", ctx);
    expect(runtime.fullFooter).toBe(true);
    expect(setFooter).toHaveBeenLastCalledWith(expect.any(Function));

    await runBeautify(null, "stream status", ctx);
    expect(runtime.style).toBe("stream");
    expect(runtime.fullFooter).toBe(false);
    expect(setFooter).toHaveBeenLastCalledWith(undefined);
  });

  it("opens ctx.ui.editor for custom JSON instead of hijacking conversation, and reactivates existing custom directly", async () => {
    applyConfig(loadConfig(project));
    const editorMock = vi.fn().mockResolvedValue(
      JSON.stringify({ separator: " | ", glyphs: { success: "+" } })
    );
    const sendUserMessage = vi.fn();
    const notify = vi.fn();

    const ctx = {
      cwd: project,
      hasUI: true,
      ui: {
        theme: mockTheme,
        editor: editorMock,
        setStatus: vi.fn(),
        setFooter: vi.fn(),
        notify,
      },
    } as never;

    // 1. First `/beautify custom` with none configured opens editor
    await runBeautify({ sendUserMessage }, "custom", ctx);
    expect(editorMock).toHaveBeenCalledTimes(1);
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(runtime.style).toBe("custom");
    expect(runtime.custom?.separator).toBe(" | ");

    // 2. Switch to claude, then `/beautify custom` again -> switches directly without reopening editor
    await runBeautify(null, "claude", ctx);
    expect(runtime.style).toBe("claude");
    await runBeautify(null, "custom", ctx);
    expect(runtime.style).toBe("custom");
    expect(editorMock).toHaveBeenCalledTimes(1);

    // 3. `/beautify custom edit` with bad JSON warns cleanly without overwriting custom config
    editorMock.mockResolvedValueOnce("{ invalid json");
    await runBeautify(null, "custom edit", ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("Invalid JSON"), "warning");
    expect(runtime.custom?.separator).toBe(" | ");
  });

  it("/beautify off removes settings cleanly and emits STYLE_MENU + argument completions", async () => {
    writeJson(globalSettings(), { beautifier: { style: "nord", fullFooter: true } });
    applyConfig(loadConfig(project));
    rawStatuses.set("anchor", "⌖ 3");

    const setStatus = vi.fn();
    const setFooter = vi.fn();
    const ctx = {
      cwd: project,
      hasUI: true,
      ui: { theme: mockTheme, setStatus, setFooter, notify: vi.fn() },
    } as never;

    await runBeautify(null, "off", ctx);
    expect(runtime.style).toBe("off");
    expect(setFooter).toHaveBeenLastCalledWith(undefined);
    expect(setStatus).toHaveBeenCalledWith("anchor", "⌖ 3");
    expect(JSON.parse(fs.readFileSync(globalSettings(), "utf-8"))).toEqual({});

    expect(STYLE_MENU.map((l) => l.split(" ")[0].trim())).toEqual([...VALID_STYLES]);
    expect(getBeautifyCompletions("no")?.map((i) => i.value)).toEqual(["nord"]);
    expect(getBeautifyCompletions("nord ")?.map((i) => i.label)).toEqual(["status", "full", "--local"]);
    expect(getBeautifyCompletions("custom ")?.map((i) => i.label)).toEqual(["edit"]);
    expect(getBeautifyCompletions("in")?.map((i) => i.value)).toEqual(["info"]);
  });

  it("supports Tab force completions via createBeautifyAutocompleteProvider and info command", async () => {
    const wrapped = createBeautifyAutocompleteProvider({
      getSuggestions: () => null,
      applyCompletion: (lines, cursorLine, cursorCol) => ({ lines, cursorLine, cursorCol }),
    });
    const forced = await wrapped.getSuggestions(["/beautify "], 0, 10, { signal: new AbortController().signal, force: true });
    expect(forced?.items.some((i) => i.value === "claude")).toBe(true);
    expect(forced?.items.some((i) => i.value === "info")).toBe(true);

    const notify = vi.fn();
    await runBeautify({}, "info", { cwd: project, hasUI: true, ui: { theme: mockTheme, notify, setStatus: vi.fn() } } as never);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("Status beautifier:"), "info");
  });
});

describe("Extension Lifecycle Integration", () => {
  it("keeps FooterDataProvider raw in fullFooter mode and passes raw values cleanly through setStatus", async () => {
    writeJson(globalSettings(), { beautifier: { style: "claude", fullFooter: true } });

    let sessionHandler: ((event: SessionStartEvent, ctx: ExtensionContext) => Promise<void>) | undefined;
    const pi = {
      on: (_ev: string, fn: typeof sessionHandler) => {
        sessionHandler = fn;
      },
      registerCommand: vi.fn(),
    } as unknown as ExtensionAPI;

    initExtension(pi);

    const hostStatuses = new Map<string, string>();
    let installedFactory: unknown;
    const ui = {
      theme: mockTheme,
      setStatus: (k: string, v: string | undefined) => {
        if (v === undefined) hostStatuses.delete(k);
        else hostStatuses.set(k, v);
      },
      setFooter: (factory: ((tui: never, theme: never, data: never) => unknown) | undefined) => {
        installedFactory = factory?.(
          { requestRender: vi.fn() } as never,
          mockTheme as never,
          {
            getGitBranch: () => "main",
            getExtensionStatuses: () => hostStatuses,
            getAvailableProviderCount: () => 1,
          } as never
        ) as never;
      },
      notify: vi.fn(),
    };
    const ctx = {
      cwd: project,
      hasUI: true,
      ui,
      model: { id: "claude-sonnet" },
      sessionManager: { getEntries: () => [] },
    } as unknown as ExtensionContext;

    await sessionHandler?.({ type: "session_start", reason: "startup" }, ctx);
    ui.setStatus("toolflow", "[1/3] Implementing · ~850 saved");

    // Host map stays raw in fullFooter mode (never double-wrapped with ANSI/tags!)
    expect(hostStatuses.get("toolflow")).toBe("[1/3] Implementing · ~850 saved");
    expect(installedFactory).toBeDefined();

    const lines = renderBeautifiedFooter(
      60,
      null,
      mockTheme,
      { getGitBranch: () => "main", getExtensionStatuses: () => hostStatuses },
      ctx as never,
      "claude"
    );
    expect(lines[1]).toContain("toolflow");
    expect(lines[1]).toContain("[1/3] Implementing");
  });

  it("isolates runtime state across separate extension factory instances", async () => {
    const projA = fs.mkdtempSync(path.join(os.tmpdir(), "beautifier-inst-a-"));
    const projB = fs.mkdtempSync(path.join(os.tmpdir(), "beautifier-inst-b-"));
    try {
      writeJson(path.join(projA, ".pi", "settings.json"), { beautifier: { style: "nord", fullFooter: false } });
      writeJson(path.join(projB, ".pi", "settings.json"), { beautifier: { style: "stream", fullFooter: false } });

      let startA: ((event: SessionStartEvent, ctx: ExtensionContext) => Promise<void>) | undefined;
      let startB: ((event: SessionStartEvent, ctx: ExtensionContext) => Promise<void>) | undefined;
      initExtension({
        on: (_e: string, fn: typeof startA) => { startA = fn; },
        registerCommand: vi.fn(),
      } as unknown as ExtensionAPI);
      initExtension({
        on: (_e: string, fn: typeof startB) => { startB = fn; },
        registerCommand: vi.fn(),
      } as unknown as ExtensionAPI);

      const outA = new Map<string, string | undefined>();
      const outB = new Map<string, string | undefined>();
      const ctxA = {
        cwd: projA,
        hasUI: true,
        ui: { theme: mockTheme, setStatus: (k: string, v: string | undefined) => outA.set(k, v), notify: vi.fn() },
      } as unknown as ExtensionContext;
      const ctxB = {
        cwd: projB,
        hasUI: true,
        ui: { theme: mockTheme, setStatus: (k: string, v: string | undefined) => outB.set(k, v), notify: vi.fn() },
      } as unknown as ExtensionContext;

      await startA?.({ type: "session_start", reason: "startup" }, ctxA);
      await startB?.({ type: "session_start", reason: "startup" }, ctxB);

      ctxA.ui.setStatus("anchor", "⌖ 2");
      ctxB.ui.setStatus("anchor", "⌖ 5");

      // Nord uses ‹...› while stream uses ❯ without overwriting A's formatting
      expect(outA.get("anchor")).toContain("‹");
      expect(outB.get("anchor")).toContain("❯");
    } finally {
      fs.rmSync(projA, { recursive: true, force: true });
      fs.rmSync(projB, { recursive: true, force: true });
    }
  });
});
