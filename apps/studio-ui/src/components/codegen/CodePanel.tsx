import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import { Clipboard, Download } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Button } from '../ui/button';
import type { Client } from '../../connection';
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
  const [mode, setMode] = useState<'mock' | 'live'>('mock');
  const [file, setFile] = useState<{ code: string; fileName: string }>();
  const [status, setStatus] = useState('');
  useEffect(() => {
    let stale = false;
    setFile(undefined);
    setStatus('正在生成…');
    void client
      .generate({ bundleId: id, target: target.trim() || undefined, mode })
      .then((result) => {
        if (!stale) {
          setFile(result);
          setStatus('');
        }
      })
      .catch((error) => {
        if (!stale) {
          setStatus('生成失败');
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
  return (
    <section className="surface codePanel">
      <div className="sectionTitle">
        <h2>{file?.fileName ?? 'Playwright'}</h2>
        <div className="tools">
          <span role="status">{status}</span>
          <select
            aria-label="生成模式"
            value={mode}
            onChange={(e) => setMode(e.target.value === 'live' ? 'live' : 'mock')}
          >
            <option value="mock">Mock</option>
            <option value="live">Live</option>
          </select>
          <Button
            variant="outline"
            disabled={!file}
            onClick={() =>
              file &&
              void navigator.clipboard
                .writeText(file.code)
                .then(() => setStatus('已复制'))
                .catch(fail)
            }
          >
            <Clipboard />
            复制
          </Button>
          <Button
            disabled={!file}
            onClick={() =>
              file &&
              void saveSpec(file.code, file.fileName)
                .then((ok) => setStatus(ok ? (isTauri() ? '已保存' : '已启动下载') : '已取消'))
                .catch(fail)
            }
          >
            <Download />
            保存测试
          </Button>
        </div>
      </div>
      <pre>
        <code>{preview}</code>
      </pre>
    </section>
  );
}
