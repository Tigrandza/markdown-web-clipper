// entrypoints/options/sections/Advanced.tsx
// D-21 Advanced — FULL: debug log viewer + manifest readout + Reset to
// defaults Dialog with typed-confirmation guard.
//
// T-OPT-RESET mitigation: the Reset action requires the user to type
// "RESET" (uppercase, exact match) into an Input before the destructive
// button enables. The Dialog button stays disabled until exact match,
// AND the click handler re-checks at execute time (defense in depth
// against keyboard activation races).

import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { getLogs, type LogEntry } from '@/lib/debug/ringBuffer';
import { clearVault } from '@/lib/vault/store';
import { deleteDB } from 'idb';
import { DB_NAME } from '@/lib/vault/schema';
import { toast } from 'sonner';

interface Props {
  subroute: string;
}

const RESET_KEYWORD = 'RESET';

export function AdvancedSection(_props: Props) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [confirm, setConfirm] = useState('');
  const [open, setOpen] = useState(false);
  const manifest = chrome.runtime.getManifest();

  useEffect(() => {
    void getLogs().then(setLogs);
  }, []);

  async function refreshLogs() {
    setLogs(await getLogs());
  }

  async function resetAll() {
    if (confirm !== RESET_KEYWORD) {
      // Defense in depth — UI button is also disabled, but a stray Enter
      // press shouldn't bypass the guard.
      toast.error(chrome.i18n.getMessage('ui_reset_token_helper'));
      return;
    }
    try {
      // 1. chrome.storage.local — every clipper:* key plus the fallback
      //    aliases written by setOption when payloads exceed sync quotas.
      const allLocal = await chrome.storage.local.get(null);
      const localKeys = Object.keys(allLocal).filter(
        (k) =>
          k.startsWith('clipper:') ||
          k.startsWith('fallback:clipper:'),
      );
      if (localKeys.length > 0) await chrome.storage.local.remove(localKeys);

      // 2. chrome.storage.sync — General settings live here for ≤8KB
      //    payloads; remove anything in the clipper: namespace.
      const allSync = await chrome.storage.sync.get(null);
      const syncKeys = Object.keys(allSync).filter((k) => k.startsWith('clipper:'));
      if (syncKeys.length > 0) await chrome.storage.sync.remove(syncKeys);

      // 3. IDB vault row — try the helper first; fall back to deleteDB
      //    in case the schema can't be opened (shouldn't happen, but the
      //    Reset path is the user's escape hatch when something is broken).
      try {
        await clearVault();
      } catch {
        try {
          await deleteDB(DB_NAME);
        } catch {
          // best-effort
        }
      }

      toast.success(chrome.i18n.getMessage('toast_settings_reset'));
      setConfirm('');
      setOpen(false);
      // The Advanced page itself doesn't auto-refresh from storage on
      // mutation; the user can navigate away/back, but at minimum we
      // re-pull logs so the count drops to 0.
      void refreshLogs();
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_reset_failed', [(e as Error).message]),
      );
    }
  }

  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold">
        {chrome.i18n.getMessage('ui_advanced')}
      </h2>

      {/* Debug log viewer — ring-buffered (200 entries cap) */}
      <div className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h3 className="text-base font-semibold">
            {chrome.i18n.getMessage('ui_debug_logs_count', [
              String(logs.length),
            ])}
          </h3>
          <Button variant="ghost" size="sm" onClick={refreshLogs}>
            {chrome.i18n.getMessage('ui_action_refresh')}
          </Button>
        </div>
        <ScrollArea className="h-64 border border-zinc-200 dark:border-zinc-800 rounded p-3 font-mono text-xs">
          {logs.length === 0 ? (
            <div className="text-zinc-500">
              {chrome.i18n.getMessage('ui_no_log_entries_yet')}
            </div>
          ) : (
            <div className="space-y-1">
              {logs.map((e, i) => (
                <div
                  key={i}
                  className={
                    e.level === 'error'
                      ? 'text-red-600 dark:text-red-400'
                      : e.level === 'warn'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-zinc-700 dark:text-zinc-300'
                  }
                >
                  [{new Date(e.ts).toISOString()}] {e.level}: {e.message}
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_debug_logs_helper')}
        </p>
      </div>

      <Separator />

      {/* Live manifest readout */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold">
          {chrome.i18n.getMessage('ui_manifest_and_permissions')}
        </h3>
        <ScrollArea className="h-48 border border-zinc-200 dark:border-zinc-800 rounded p-3 font-mono text-xs">
          <pre className="whitespace-pre-wrap break-words">
            {JSON.stringify(manifest, null, 2)}
          </pre>
        </ScrollArea>
      </div>

      <Separator />

      {/* Reset to defaults — typed-confirmation Dialog */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold text-red-700 dark:text-red-400">
          {chrome.i18n.getMessage('ui_reset_to_defaults')}
        </h3>
        <p className="text-sm text-zinc-500">
          {chrome.i18n.getMessage('ui_advanced_reset_helper')}
        </p>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button variant="destructive">
              {chrome.i18n.getMessage('ui_reset_to_defaults_pending')}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {chrome.i18n.getMessage('ui_reset_to_defaults_confirm_title')}
              </DialogTitle>
              <DialogDescription>
                {/* JSX-composition: catalog has `ui_reset_token_label` ("Type RESET")
                    and `ui_reset_confirm_helper` (trailing copy). The leading
                    "Type" + inline <code>RESET</code> is split below. */}
                {chrome.i18n.getMessage('ui_reset_token_label')}{' '}
                {chrome.i18n.getMessage('ui_reset_confirm_helper')}
              </DialogDescription>
            </DialogHeader>
            <Input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder={chrome.i18n.getMessage('ui_reset_token_label')}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>
                {chrome.i18n.getMessage('ui_action_cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={resetAll}
                disabled={confirm !== RESET_KEYWORD}
              >
                {chrome.i18n.getMessage('ui_action_reset_everything')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
}
