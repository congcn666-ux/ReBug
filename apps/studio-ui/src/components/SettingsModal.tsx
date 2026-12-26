import { useEffect, useRef } from 'react';
import { Globe, Moon, Sun, X } from 'lucide-react';
import { Button } from './ui/button';
import { getMessages, useI18n, type LanguagePreference } from '../i18n';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  light: boolean;
  setLight: (next: boolean) => void;
  port: number;
}

export function SettingsModal({ open, onClose, light, setLight, port }: SettingsModalProps) {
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
    { value: 'system', label: t.settings.followSystem(detectedName) },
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
          <p className="settingsHint">{t.settings.languageHint}</p>
          <div className="segmented" role="radiogroup" aria-label={t.settings.languageLabel}>
            {languageOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={pref === opt.value}
                data-testid={`lang-${opt.value}`}
                className={pref === opt.value ? 'active' : ''}
                onClick={() => setPref(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="settingsGroup">
          <div className="settingsLabel">
            {light ? <Sun size={15} /> : <Moon size={15} />}
            <span>{t.settings.themeLabel}</span>
          </div>
          <div className="segmented" role="radiogroup" aria-label={t.settings.themeLabel}>
            <button
              type="button"
              role="radio"
              aria-checked={!light}
              data-testid="theme-dark"
              className={!light ? 'active' : ''}
              onClick={() => {
                localStorage.setItem('theme', 'dark');
                setLight(false);
              }}
            >
              {t.settings.dark}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={light}
              data-testid="theme-light"
              className={light ? 'active' : ''}
              onClick={() => {
                localStorage.setItem('theme', 'light');
                setLight(true);
              }}
            >
              {t.settings.light}
            </button>
          </div>
        </section>

        <section className="settingsGroup settingsAbout">
          <div className="settingsLabel">
            <span>{t.settings.aboutLabel}</span>
          </div>
          <dl>
            <div>
              <dt>{t.settings.version}</dt>
              <dd>
                <code>v1.1.0</code>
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
