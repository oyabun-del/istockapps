import { useEffect, useRef, useState } from 'react';
import { Button } from './Button';
import { copyText } from '../../lib/clipboard';
import { hapticNotify } from '../../lib/telegram';
import { Icon } from './Icon';

const COPIED_RESET_MS = 1800;

type Props = {
  label: string;
  value: string;
  isSecret?: boolean;
  isCardCode?: boolean;
};

export function CopyField({ label, value, isSecret = false, isCardCode = false }: Props) {
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle');
  const isCopied = result === 'copied';
  const timer = useRef<number | undefined>(undefined);
  const attempt = useRef(0);
  const [isRevealed, setIsRevealed] = useState(!isSecret);

  useEffect(() => {
    setResult('idle');
    return () => {
      attempt.current++;
      window.clearTimeout(timer.current);
    };
  }, [value]);

  const handleCopy = async () => {
    const current = ++attempt.current;
    window.clearTimeout(timer.current);
    const isOk = await copyText(value);
    if (attempt.current !== current) return;
    setResult(isOk ? 'copied' : 'failed');
    if (isOk) timer.current = window.setTimeout(() => setResult('idle'), COPIED_RESET_MS);
    hapticNotify(isOk ? 'success' : 'error');
  };

  if (isCardCode) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className="text-headline-sm">{label === 'Код' ? 'Код активации' : label}</h2>
        <code className="select-all break-all rounded-[14px] border border-dashed border-outline-variant bg-surface-container-lowest px-3 py-5 text-center font-mono text-lg font-semibold tracking-wide">
          {value}
        </code>
        <Button size="lg" isFullWidth onClick={handleCopy} icon={isCopied ? 'check' : 'content_copy'}
          aria-label={`Скопировать ${label.toLowerCase()}`}>
          {isCopied ? 'Скопировано' : 'Скопировать код'}
        </Button>
        <p role="status" className={result === 'failed' ? 'text-body-sm text-error' : 'sr-only'}>
          {isCopied ? 'Код скопирован' : result === 'failed'
            ? 'Не удалось скопировать. Удерживайте код и выберите «Скопировать».' : ''}
        </p>
      </div>
    );
  }

  const shown = isRevealed ? value : '•'.repeat(Math.min(value.length, 12));

  return (
    <div className="flex items-center gap-2 rounded-lg bg-surface-container-lowest px-3 py-2.5 ring-1 ring-white/5">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-label-sm uppercase text-outline">{label}</span>
        <span className="tabular font-mono text-[14px] leading-5 text-on-surface [overflow-wrap:anywhere]" data-testid={`copy-${label}`}>
          {shown}
        </span>
      </div>
      {isSecret && (
        <button
          type="button"
          onClick={() => setIsRevealed((value) => !value)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high"
          aria-label={isRevealed ? 'Скрыть' : 'Показать'}
        >
          <Icon name={isRevealed ? 'visibility_off' : 'visibility'} className="text-[20px]" />
        </button>
      )}
      <button
        type="button"
        onClick={handleCopy}
        className={`flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-surface-container-high px-3 text-label-lg transition-[color,transform] active:scale-95 ${
          isCopied ? 'text-success' : 'text-on-surface'
        }`}
        aria-label={isCopied ? `${label} скопирован` : `Скопировать: ${label}`}
      >
        <Icon name={isCopied ? 'check' : 'content_copy'} className="text-[18px]" />
        <span aria-hidden="true">{isCopied ? 'Готово' : 'Копировать'}</span>
      </button>
    </div>
  );
}
