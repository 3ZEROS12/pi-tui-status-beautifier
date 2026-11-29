import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { VALID_STYLES } from "./lib/presets";
import { BeautifierState, applyConfig, createBeautifierState, loadConfig } from "./lib/config";
import { formatBadge } from "./lib/badge";
import { createFooterFactory } from "./lib/footer";
import {
  type BeautifyAutocompleteProviderLike,
  createBeautifyAutocompleteProvider,
  getBeautifyCompletions,
  runBeautify,
} from "./lib/command";

type StatusSetter = ((key: string, value: string | undefined) => void) & {
  __beautifierHooked?: boolean;
};

function installStatusWrapper(ctx: ExtensionContext, state: BeautifierState): void {
  const ui = ctx.ui;
  const original = ui.setStatus as StatusSetter | undefined;
  if (!original || original.__beautifierHooked) return;

  const wrapped: StatusSetter = function (key: string, value: string | undefined): void {
    state.rawStatuses.set(key, value);

    // When custom fullFooter is active, leave FooterDataProvider raw so its render()
    // formats every badge in a single pass with zero double-parsing or ANSI pollution.
    if (state.runtime.style === "off" || state.runtime.fullFooter || value === undefined) {
      state.lastRenderedStatus.delete(`${key}:${state.runtime.style}`);
      original.call(ui, key, value);
      return;
    }

    const badge = formatBadge(key, value, ui.theme, state.runtime.style, state.runtime.custom);
    const out = badge ? badge.rendered : "";
    const cacheKey = `${key}:${state.runtime.style}`;
    const fingerprint = badge?.isSpinning ? `${Math.floor(Date.now() / 300)}|${out}` : out;
    if (state.lastRenderedStatus.get(cacheKey) === fingerprint) return;
    state.lastRenderedStatus.set(cacheKey, fingerprint);

    original.call(ui, key, out);
  };

  wrapped.__beautifierHooked = true;
  ui.setStatus = wrapped;
}

export default function (pi: ExtensionAPI): void {
  const state = createBeautifierState();
  let autocompleteRegistered = false;

  pi.on("session_start", async (_event, ctx) => {
    if (!ctx.hasUI || !ctx.ui) return;

    applyConfig(loadConfig(ctx.cwd || process.cwd()), undefined, state.runtime);
    state.rawStatuses.clear();
    state.lastRenderedStatus.clear();

    installStatusWrapper(ctx, state);
    if (!autocompleteRegistered && typeof ctx.ui.addAutocompleteProvider === "function") {
      autocompleteRegistered = true;
      ctx.ui.addAutocompleteProvider(
        (current) => createBeautifyAutocompleteProvider(current as BeautifyAutocompleteProviderLike) as never
      );
    }

    if (typeof ctx.ui.setFooter === "function") {
      ctx.ui.setFooter(
        state.runtime.fullFooter && state.runtime.style !== "off"
          ? createFooterFactory(ctx, state)
          : undefined
      );
    }
  });

  pi.registerCommand("beautify", {
    description: `Format Pi status badges & footer (/beautify [${VALID_STYLES.join("|")}|footer|info|help])`,
    getArgumentCompletions: getBeautifyCompletions,
    handler: async (args, ctx) => {
      await runBeautify(pi, args, ctx, state);
    },
  });
}
