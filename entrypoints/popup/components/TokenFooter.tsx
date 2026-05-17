// D-06: '— tokens' before first clip; '~{N} tokens' after a successful clip.
// The tokenCount value is computed once in the store via estimateTokens()
// (single source of truth — see store.ts setResult). This component only
// reads it and formats the footer copy per UI-SPEC.
import { useClipperStore } from '../store';

export function TokenFooter() {
  const tokenCount = useClipperStore((s) => s.tokenCount);
  const label =
    tokenCount === null
      ? chrome.i18n.getMessage('ui_token_count_empty')
      : chrome.i18n.getMessage('ui_token_count_estimate', [
          tokenCount.toLocaleString(),
        ]);
  return (
    <p className="text-xs text-zinc-500 text-center py-1 border-t border-zinc-200 dark:border-zinc-800">
      {label}
    </p>
  );
}
