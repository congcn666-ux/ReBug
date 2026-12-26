import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import { Clipboard, Download } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Button } from '../ui/button';
import type { Client } from '../../connection';
import { useI18n } from '../../i18n';
import './code.css';

function render(value: Prism.TokenStream): ReactNode {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((item, i) => <span key={i}>{render(item)}</span>);
  return <span className={'syntax ' + value.type}>{render(value.content)}</span>;
}

async function saveSpec(code: string, fileName: string) {
  if (isTauri()) return invoke<boolean>('save_spec', { fileName, code });
  const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.download = fileName;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function CodePanel({
  id,
  client,
  target,
  fail,
}: {
  id: string;
  client: Client;
  target: string;
  fail: (e: unknown) => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'mock' | 'live'>('mock');
  const [file, setFile] = useState<{ code: string; fileName: string }>();
  const [statusKey, setStatusKey] = useState<
    '' | 'generating' | 'failed' | 'copied' | 'saved' | 'downloadStarted' | 'cancelled'
  >('');
  useEffect(() => {
    let stale = false;
    setFile(undefined);
    setStatusKey('generating');
    void client
      .generate({ bundleId: id, target: target.trim() || undefined, mode })
      .then((result) => {
        if (!stale) {
          setFile(result);
          setStatusKey('');
        }
      })
      .catch((error) => {
        if (!stale) {
          setStatusKey('failed');
          fail(error);
        }
      });
    return () => {
      stale = true;
    };
  }, [client, id, target, mode, fail]);
  const preview = useMemo(
    () => file && render(Prism.tokenize(file.code, Prism.languages.typescript!)),
    [file],
  );
  const statusText = statusKey ? t.codegen[statusKey] : '';
  return (
    <section className="surface codePanel">
      <div className="sectionTitle">
        <h2>{file?.fileName ?? 'Playwright'}</h2>
        <div className="tools">
          <span role="status" data-testid="code-status" data-status={statusKey}>
            {statusText}
          </span>
          <select
            aria-label={t.codegen.modeAria}
            data-testid="code-mode"
            value={mode}
            onChange={(e) => setMode(e.target.value === 'live' ? 'live' : 'mock')}
          >
            <option value="mock">Mock</option>
            <option value="live">Live</option>
          </select>
          <Button
            variant="outline"
            data-testid="code-copy"
            disabled={!file}
            onClick={() =>
              file &&
              void navigator.clipboard
                .writeText(file.code)
                .then(() => setStatusKey('copied'))
                .catch(fail)
            }
          >
            <Clipboard />
            {t.codegen.copy}
          </Button>
          <Button
            data-testid="code-save"
            disabled={!file}
            onClick={() =>
              file &&
              void saveSpec(file.code, file.fileName)
                .then((ok) =>
                  setStatusKey(ok ? (isTauri() ? 'saved' : 'downloadStarted') : 'cancelled'),
                )
                .catch(fail)
            }
          >
            <Download />
            {t.codegen.saveTest}
          </Button>
        </div>
      </div>
      <pre>
        <code>{preview}</code>
      </pre>
    </section>
  );
}
