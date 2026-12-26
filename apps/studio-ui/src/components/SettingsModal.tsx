import { useEffect, useRef } from 'react';
import { Globe, Moon, Sun, X } from 'lucide-react';
import { Button } from './ui/button';
import { getMessages, useI18n, type LanguagePreference } from '../i18n';
import type { Theme } from '../theme';
import { version } from '../../package.json';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  light: boolean;
  theme: Theme;
  setTheme: (next: Theme) => void;
  port: number;
}

function Choices<T extends string>({
  name,
  options,
  value,
  select,
  label,
}: {
  name: string;
  options: { value: T; label: string }[];
  value: T;
  select: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((opt) => (
        <label key={opt.value}>
          <input
            type="radio"
            name={name}
            value={opt.value}
            checked={opt.value === value}
            data-testid={`${name}-${opt.value}`}
            onChange={() => select(opt.value)}
          />
          <span>{opt.label}</span>
        </label>
      ))}
    </div>
  );
}

export function SettingsModal({ open, onClose, light, theme, setTheme, port }: SettingsModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { pref, systemLocale, setPref, t } = useI18n();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  if (!open) return null;

  const detectedName = getMessages(systemLocale).languageName;
  const languageOptions: { value: LanguagePreference; label: string }[] = [
    { value: 'system', label: t.settings.followSystem },
    { value: 'en', label: t.settings.english },
    { value: 'zh-CN', label: t.settings.chinese },
  ];

  return (
    <dialog
      ref={dialog}
      className="settingsDialog"
      data-testid="settings-dialog"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current?.close();
      }}
      aria-label={t.settings.title}
    >
      <div className="settingsHeader">
        <h2>{t.settings.title}</h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t.settings.close}
          data-testid="settings-close"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </Button>
      </div>
      <div className="settingsBody">
        <section className="settingsGroup">
          <div className="settingsLabel">
            <Globe size={15} />
            <span>{t.settings.languageLabel}</span>
          </div>
          <Choices
            name="lang"
            label={t.settings.languageLabel}
            options={languageOptions}
            value={pref}
            select={setPref}
          />
          <p className="settingsHint">{t.settings.languageHint(detectedName)}</p>
        </section>

        <section className="settingsGroup">
          <div className="settingsLabel">
            {light ? <Sun size={15} /> : <Moon size={15} />}
            <span>{t.settings.themeLabel}</span>
          </div>
          <Choices<Theme>
            name="theme"
            label={t.settings.themeLabel}
            options={[
              { value: 'system', label: t.settings.followSystem },
              { value: 'dark', label: t.settings.dark },
              { value: 'light', label: t.settings.light },
            ]}
            value={theme}
            select={setTheme}
          />
        </section>

        <section className="settingsGroup settingsAbout">
          <div className="settingsLabel">
            <span>{t.settings.aboutLabel}</span>
          </div>
          <dl>
            <div>
              <dt>{t.settings.version}</dt>
              <dd>
                <code>v{version}</code>
              </dd>
            </div>
            <div>
              <dt>{t.settings.license}</dt>
              <dd>
                <code>MITNC-1.0</code>
              </dd>
            </div>
            <div>
              <dt>{t.settings.enginePort}</dt>
              <dd>
                <code>127.0.0.1:{port}</code>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </dialog>
  );
}
