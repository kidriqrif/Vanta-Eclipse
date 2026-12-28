import React from 'react';
import { BACKUP_KEY, SAVE_KEY, localStorageAdapter } from '../game/save';
import { Button } from './ui';

interface State {
  failed: boolean;
  /** Shown to copy by hand when the clipboard refuses. */
  manual: string | null;
  message: string;
}

/**
 * Stands in for the whole game when a screen throws; without it React leaves a blank page. It must
 * not need the store or a provider, since either may be what broke, so the save comes from storage.
 */
export class ErrorScreen extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { failed: false, manual: null, message: '' };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  private copySave = async () => {
    const save = localStorageAdapter.get(SAVE_KEY) ?? localStorageAdapter.get(BACKUP_KEY);
    if (!save) return this.setState({ message: 'There is no save on this device yet.' });
    try {
      await navigator.clipboard.writeText(save);
      this.setState({ manual: null, message: 'Save copied to the clipboard. Paste it somewhere safe.' });
    } catch {
      this.setState({ manual: save, message: 'Could not copy automatically. Select the text and copy it.' });
    }
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { manual, message } = this.state;
    return (
      <main role="alert" className="absolute inset-0 overflow-y-auto bg-void text-ink safe-top safe-bottom safe-x">
        <div className="min-h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
          <h1 className="font-display font-bold text-sm text-gold">SOMETHING WENT WRONG</h1>
          <p className="font-tech text-xs text-dim max-w-[280px]">
            The game hit an error and stopped. Your progress up to the last save is kept. Restart to go on, and copy your save first if this keeps happening.
          </p>
          <div className="w-full max-w-[280px] flex flex-col gap-2">
            <Button size="md" variant="primary" block onClick={() => window.location.reload()}>
              RESTART
            </Button>
            <Button size="md" block onClick={() => void this.copySave()}>
              COPY SAVE
            </Button>
            {manual !== null && (
              <textarea
                readOnly
                aria-label="Your save"
                rows={4}
                value={manual}
                onFocus={(e) => e.target.select()}
                className="w-full bg-abyss border border-line p-2 text-[10px] font-mono-code text-ink select-text"
              />
            )}
          </div>
          <p className="font-tech text-xs text-ink max-w-[280px]" aria-live="polite">
            {message}
          </p>
        </div>
      </main>
    );
  }
}
