import { useCallback, useRef, useState } from 'react';
import { CheckCircle2, FileWarning, X } from 'lucide-react';
import type { Client } from '../connection';
import { useI18n } from '../i18n';
import { Button } from './ui/button';

type Report = {
  total: number;
  done: number;
  current?: string;
  failures: { name: string; reason: string }[];
};

export function useImports(client: Client, onImported: (id: string) => Promise<void>) {
  const [report, setReport] = useState<Report>();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const importFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return queue.current;
      // A second drop can arrive before the first one finishes. Serialize writes and
      // selection changes, and retain any unacknowledged errors across batches.
      const run = async () => {
        setReport((prev) => {
          const kept = prev?.failures.length ? prev : undefined;
          return {
            total: (kept?.total ?? 0) + files.length,
            done: kept?.done ?? 0,
            failures: kept?.failures ?? [],
            current: files[0]!.name,
          };
        });
        let latest: string | undefined;
        for (const [i, file] of files.entries()) {
          let failure: Report['failures'][number] | undefined;
          try {
            latest = (await client.importFile(file)).id;
          } catch (error) {
            failure = {
              name: file.name,
              reason: error instanceof Error ? error.message : String(error),
            };
          }
          const current = files[i + 1]?.name;
          setReport(
            (prev) =>
              prev && {
                ...prev,
                done: prev.done + 1,
                current,
                failures: failure ? [...prev.failures, failure] : prev.failures,
              },
          );
        }
        if (latest) await onImported(latest);
      };
      queue.current = queue.current.then(run, run);
      return queue.current;
    },
    [client, onImported],
  );
  return { importFiles, report, dismiss: () => setReport(undefined) };
}

export function ImportReport({
  report,
  dismiss,
}: Pick<ReturnType<typeof useImports>, 'report' | 'dismiss'>) {
  const { t } = useI18n();
  if (!report) return null;
  const { total, done, failures, current } = report;
  const busy = done < total;
  if (!busy && total === 1 && !failures.length) return null;
  return (
    <section className="importReport" data-testid="import-report" aria-label={t.imports.title}>
      <div className="importSummary">
        <div role="status">
          {busy ? (
            <>
              <progress max={total} value={done} aria-label={t.imports.title} />
              {t.imports.progress(done + 1, total)}
              <bdi>{current}</bdi>
            </>
          ) : (
            <>
              {failures.length ? (
                <FileWarning size={17} aria-hidden />
              ) : (
                <CheckCircle2 size={17} aria-hidden />
              )}
              {t.imports.summary(done - failures.length, total)}
            </>
          )}
        </div>
        {!busy && (
          <Button size="icon" variant="ghost" onClick={dismiss} aria-label={t.empty.close}>
            <X />
          </Button>
        )}
      </div>
      {!!failures.length && (
        <ul>
          {failures.map(({ name, reason }, i) => (
            <li key={i}>
              <bdi>{name}</bdi> — {reason}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
