import React, { useEffect, useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import {
  createShare, formatShareCode, formatShareDate, shareUrl, type CreatedShare, type ShareDuration
} from '../services/shareApi';

interface ShareModalProps {
  /** Chemins relatifs au coffre des fichiers et dossiers à partager. */
  paths: string[];
  label: string;
  onClose: () => void;
}

const DURATIONS: Array<{ days: ShareDuration; label: string }> = [
  { days: 1, label: '24 heures' },
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' }
];

export const CopyButton: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setFailed(false);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      className="btn-secondary inline-flex items-center justify-center gap-2 shrink-0"
      title={failed ? 'Copie impossible : sélectionnez le texte et copiez-le' : label}
    >
      {copied ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
      <span className="hidden sm:inline">{copied ? 'Copié' : failed ? 'Échec' : 'Copier'}</span>
    </button>
  );
};

export const ShareModal: React.FC<ShareModalProps> = ({ paths, label, onClose }) => {
  const [days, setDays] = useState<ShareDuration>(7);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedShare | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [creating, onClose]);

  const submit = async () => {
    setCreating(true);
    setError(null);
    try {
      setCreated(await createShare(paths, days));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Le partage a échoué');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="share-title" className="card max-w-lg w-full">
        <div className="flex items-center gap-3 mb-2">
          <Link2 className="w-5 h-5 text-blue-400 shrink-0" />
          <h3 id="share-title" className="text-lg font-semibold text-white">
            {created ? 'Lien de partage créé' : 'Partager'}
          </h3>
        </div>
        <p className="text-sm text-gray-400 mb-4 break-words">{label}</p>

        {!created ? (
          <>
            <p className="text-sm text-gray-300 mb-2">Durée de validité du lien</p>
            <div className="grid grid-cols-3 gap-2 mb-4" role="radiogroup" aria-label="Durée de validité">
              {DURATIONS.map((option) => (
                <button
                  key={option.days}
                  type="button"
                  role="radio"
                  aria-checked={days === option.days}
                  onClick={() => setDays(option.days)}
                  className={`px-3 py-2 rounded-md border text-sm transition-colors ${days === option.days
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600'}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-400 mb-4">
              Le destinataire devra saisir un code d'accès. Il pourra télécharger les documents sans compte, jusqu'à
              l'expiration du lien ou jusqu'à ce que vous le révoquiez.
            </p>
            {error && <p className="text-sm text-red-400 mb-4">{error}</p>}
            <div className="flex gap-3 justify-end">
              <button type="button" className="btn-secondary" onClick={onClose} disabled={creating}>
                Annuler
              </button>
              <button type="button" className="btn-primary disabled:opacity-50" onClick={submit} disabled={creating}>
                {creating ? 'Création...' : 'Créer le lien'}
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="block text-sm text-gray-300 mb-1" htmlFor="share-link">Lien</label>
            <div className="flex gap-2 mb-4">
              <input
                id="share-link"
                readOnly
                value={shareUrl(created.id)}
                onFocus={(e) => e.currentTarget.select()}
                className="input-standard font-mono text-sm"
              />
              <CopyButton value={shareUrl(created.id)} label="Copier le lien" />
            </div>
            <label className="block text-sm text-gray-300 mb-1" htmlFor="share-code">Code d'accès</label>
            <div className="flex gap-2 mb-4">
              <input
                id="share-code"
                readOnly
                value={formatShareCode(created.code)}
                onFocus={(e) => e.currentTarget.select()}
                className="input-standard font-mono text-lg tracking-widest"
              />
              <CopyButton value={formatShareCode(created.code)} label="Copier le code" />
            </div>
            <p className="text-sm text-gray-300 mb-1">
              {created.fileCount} fichier(s) · valable jusqu'au {formatShareDate(created.expiresAt)}
            </p>
            <p className="text-xs text-yellow-400/90 mb-6">
              Envoyez le code par un autre moyen que le lien (par exemple le lien par e-mail et le code par SMS).
              Vous retrouverez ce partage dans « Partages », en haut de l'écran.
            </p>
            <div className="flex justify-end">
              <button type="button" className="btn-primary" onClick={onClose}>
                Terminé
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
